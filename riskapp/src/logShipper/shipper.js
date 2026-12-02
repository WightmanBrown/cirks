'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * The log shipper's work (H-21, v189), separate from its process so tests can
 * drive it a turn at a time against a real database.
 *
 *   start(db, cfg)           switch shipping on for this destination (audited when it changes)
 *   turn(db, transport, cfg) send one batch of queued rows; remove them only once delivered
 *   beat(db, transport)      send a heartbeat, so the receiver can alert on silence
 *
 * A failure is recorded in log_shipping (shown on the admin pages) and the rows
 * stay queued: nothing is dropped because the destination is down.
 */

//
// Tables (all through the shipper's own database role):
//   log_shipping  one row: enabled, destination, ship_requests, delivered_total,
//                 last_error(_at), last_attempt_at, last_delivered_at, shipper_seen_at.
//                 The admin page's state (delivering / not delivering / shipper
//                 silent) is worked out from these by log_shipping_status().
//   log_outbox    the queue, filled by a trigger on audit_log and api_request_log.
//   audit_log     start() records a change of destination.
// Note: nothing here ever sets log_shipping.enabled to false. Stopping the
// container does not stop rows being queued; `node db/log-shipping.js off` on
// the host does.

const { toRecord, heartbeat } = require('./format');

// The shipper's "I am alive" is written at most this often, not every turn.
const SEEN_EVERY_MS = 30_000;

/**
 * Switch shipping on for cfg's destination, auditing it if anything changed.
 * Returns { changed }. Throws on any database error (index.js retries).
 */
async function start(db, cfg) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: [s] } = await client.query(
      'SELECT enabled, destination, ship_requests FROM log_shipping FOR UPDATE');
    // `s` is the one log_shipping row (the migration creates it). If it were
    // missing, s.enabled would throw a TypeError, reported as "cannot start yet".
    const same = s.enabled && s.destination === cfg.describe && s.ship_requests === cfg.shipRequests;
    if (!same) {
      await client.query(
        `UPDATE log_shipping SET enabled = TRUE, destination = $1, ship_requests = $2, changed_at = now(),
                                 shipper_seen_at = now()`,
        [cfg.describe, cfg.shipRequests]);
      const what = cfg.shipRequests ? 'the audit trail and the request log' : 'the audit trail (not the request log)';
      const narrative = s.enabled
        ? `Log shipping changed: a copy of ${what} now goes to ${cfg.describe} instead of ${s.destination} (hardening H-21).`
        : `Log shipping switched on: a copy of ${what} now goes to ${cfg.describe} as it is written (hardening H-21).`;
      await client.query(
        `INSERT INTO audit_log (entity_type, entity_label, action, field_name, old_value, new_value, human_narrative)
         VALUES ('log_shipping', 'Log shipping', 'update', 'destination', $1, $2, $3)`,
        [s.enabled ? s.destination : 'off', cfg.describe, narrative]);
    }
    if (!cfg.dbLog) await client.query("UPDATE log_shipping SET db_log_status = 'off'");
    await client.query('COMMIT');
    return { changed: !same };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// Stamp shipper_seen_at ("the shipper is alive"), at most every 30 s unless forced.
let lastSeen = 0;
async function seen(db, force = false) {
  if (!force && Date.now() - lastSeen < SEEN_EVERY_MS) return;
  await db.query('UPDATE log_shipping SET shipper_seen_at = now()');
  lastSeen = Date.now();
}

// Record a failed send on log_shipping (the message, cut to 500 characters).
async function failed(db, err) {
  await db.query(
    'UPDATE log_shipping SET last_error = $1, last_error_at = now(), last_attempt_at = now()',
    [String(err && err.message || err).slice(0, 500)]);
}

// Record n rows delivered (0 for a heartbeat, which still counts as contact).
async function delivered(db, n) {
  await db.query(
    `UPDATE log_shipping SET delivered_total = delivered_total + $1, last_delivered_at = now(),
                             last_attempt_at = now()`, [n]);
}

/** One batch. Resolves to the number delivered (0 when nothing waits); throws on failure. */
async function turn(db, transport, cfg) {
  await seen(db);
  const { rows } = await db.query(
    'SELECT seq, source, row_id, written_at, payload FROM log_outbox ORDER BY seq LIMIT $1', [cfg.batch]);
  if (!rows.length) return 0;
  // All or nothing: if the destination refuses any record, the whole batch
  // stays queued and is tried again, in the same order, next time.
  try {
    await transport.send(rows.map(toRecord));
  } catch (e) {
    await failed(db, e);
    throw e;
  }
  // Delivered: now, and only now, it may go. If this DELETE fails the rows are
  // sent again next turn, which `seq` lets the receiver recognise.
  await db.query('DELETE FROM log_outbox WHERE seq = ANY($1::bigint[])', [rows.map((r) => r.seq)]);
  await delivered(db, rows.length);
  return rows.length;
}

/** Send one heartbeat record; throws (after recording it) if that fails. */
async function beat(db, transport) {
  const { rows: [s] } = await db.query(
    `SELECT s.delivered_total, s.db_log_status, s.db_log_behind_bytes, s.db_log_delivered_total,
            (SELECT count(*) FROM log_outbox) AS queued FROM log_shipping s`);
  try {
    await transport.send([heartbeat(s)]);
  } catch (e) {
    await failed(db, e);
    throw e;
  }
  await delivered(db, 0);
  await seen(db, true);
}

module.exports = { start, turn, beat, SEEN_EVERY_MS };
