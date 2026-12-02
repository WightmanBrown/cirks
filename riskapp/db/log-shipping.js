#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Log shipping (H-21, v189), run on the host:
//
//   docker compose run --rm tools node riskapp/db/log-shipping.js status
//   docker compose run --rm tools node riskapp/db/log-shipping.js off [--discard]
//
// The log shipper switches shipping ON when it starts with a destination. This
// switches it OFF, after you have stopped the shipper (docs/INSTALL.md): from
// then on nothing is queued. Rows still waiting are never dropped quietly: if
// any are, `off` refuses until you either let them go out or say --discard.
// Audited. The app's own role cannot do this — it has no privilege on the
// shipping state — so this runs as the database owner, as `exec` does.
//
// Reads: log_shipping_status() (a summary function), log_shipping (the one
// row holding on/off and the destination), log_outbox (rows waiting to be
// sent). Writes (off only): log_shipping.enabled, deletes log_outbox rows
// with --discard, and one audit_log row; all in one transaction.
// Output is printed to stdout; any error is printed to stderr with exit 1.
// main() and describe() are exported for logShipping.integration.test.js.

require('dotenv').config();
const { pool } = require('../src/db/pool');

const USAGE = 'Usage: node db/log-shipping.js status | off [--discard]';

// Return the one-row summary from log_shipping_status(): enabled,
// destination, ship_requests, queued, oldest_queued_at, delivered_total,
// last_delivered_at, shipper_seen_at, last_error(_at), and more.
async function status(db) {
  const { rows: [s] } = await db.query('SELECT * FROM log_shipping_status()');
  return s;
}

// Turn that summary into the lines printed by `status`. Pure (no database).
// Times are shown in UTC as "YYYY-MM-DD HH:MM:SS UTC", or "never".
function describe(s) {
  const when = (t) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'never');
  if (!s.enabled) {
    return `Log shipping is OFF.${Number(s.queued) ? ` ${s.queued} rows are still queued from when it was on.` : ''}`;
  }
  return [
    `Log shipping is ON: ${s.ship_requests ? 'audit trail and request log' : 'audit trail only'} to ${s.destination}.`,
    `  shipper last seen   ${when(s.shipper_seen_at)}`,
    `  last delivered      ${when(s.last_delivered_at)} (${s.delivered_total} rows in all)`,
    `  waiting             ${s.queued}${s.oldest_queued_at ? `, oldest since ${when(s.oldest_queued_at)}` : ''}`,
    s.last_error ? `  last error          ${when(s.last_error_at)}: ${s.last_error}` : null,
  ].filter(Boolean).join('\n');
}

// Switch shipping off. Returns the sentence that was written to the audit
// log (or "already off"). Throws, changing nothing, when rows are still
// queued and discard is false. The copy in audit_log / api_request_log is
// never touched: only the outbox of rows waiting to be sent.
async function off(db, { discard }) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // FOR UPDATE locks the settings row so a shipper starting at this moment
    // cannot switch it back on half-way through. log_shipping holds one row;
    // if it held none, s would be undefined and s.enabled below would throw.
    const { rows: [s] } = await client.query('SELECT enabled, destination FROM log_shipping FOR UPDATE');
    const { rows: [{ n }] } = await client.query('SELECT count(*)::int AS n FROM log_outbox');
    if (!s.enabled && !n) { await client.query('ROLLBACK'); return 'Log shipping is already off.'; }
    if (n && !discard) {
      await client.query('ROLLBACK');
      throw new Error(`${n} rows have not been delivered yet. Let the shipper send them first, `
        + 'or run again with --discard to drop them (the database copy is kept either way).');
    }
    await client.query('UPDATE log_shipping SET enabled = FALSE, changed_at = now()');
    if (n) await client.query('DELETE FROM log_outbox');
    const narrative = `Log shipping switched off: the audit trail is no longer copied to ${s.destination || 'a log server'}`
      + `${n ? `; ${n} rows that had not been delivered were discarded` : ''} (hardening H-21).`;
    await client.query(
      `INSERT INTO audit_log (entity_type, entity_label, action, field_name, old_value, new_value, human_narrative)
       VALUES ('log_shipping', 'Log shipping', 'update', 'destination', $1, 'off', $2)`,
      [s.destination || 'on', narrative]);
    await client.query('COMMIT');
    return narrative;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// Dispatch: no command or `status` → describe; `off [--discard]`; --help.
// Anything else is an error carrying the usage line. argv and db are
// overridable for tests.
async function main(argv = process.argv, db = pool) {
  const [cmd, ...rest] = argv.slice(2);
  const unknown = rest.filter((a) => a !== '--discard');
  if (unknown.length) throw new Error(`Unknown argument ${unknown[0]}. ${USAGE}`);
  if (!cmd || cmd === 'status') return describe(await status(db));
  if (cmd === 'off') return off(db, { discard: rest.includes('--discard') });
  if (cmd === '--help' || cmd === '-h') return USAGE;
  throw new Error(USAGE);
}

// Run only when invoked as a script, not when a test require()s the file.
if (require.main === module) {
  main()
    .then((out) => { console.log(out); return pool.end(); })
    .catch(async (e) => { console.error(e.message); await pool.end().catch(() => {}); process.exit(1); });
}

module.exports = { main, describe };
