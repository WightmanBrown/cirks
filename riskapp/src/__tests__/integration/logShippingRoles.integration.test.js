'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Who can touch the copy of the audit trail waiting to leave the host (H-21,
 * v189). Applies the REAL db/grant-app-role.sql and db/grant-log-shipper.sql to
 * riskapp_test for roles of this test's own (never cirks_app or
 * cirks_log_shipper: a role is cluster-wide, and the scripts reset passwords),
 * connects as each, and checks:
 *
 *  - the app role cannot read the queue, empty it, add to it, renumber it, or
 *    switch shipping off — yet what it writes to audit_log is still queued, and
 *    it can read the state through log_shipping_status();
 *  - the shipper role can read and remove queued rows, update the state and add
 *    an audit row, and can read no record, person or credential.
 */

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const { Client } = require('pg');
const { pool } = require('./helpers');

const APP = 'riskapp_test_logship_app';
const SHIP = 'riskapp_test_logship_shipper';
const PW = crypto.randomBytes(18).toString('hex');
const DB_DIR = path.join(__dirname, '..', '..', '..', 'db');

let app;
let ship;
let canCreateRole = false;

function connectAs(role) {
  const url = new URL(process.env.DATABASE_URL);
  url.username = role; url.password = PW;
  const c = new Client({ connectionString: url.toString() });
  return c.connect().then(() => c);
}

beforeAll(async () => {
  ({ rows: [{ ok: canCreateRole }] } = await pool.query(
    'SELECT rolsuper OR rolcreaterole AS ok FROM pg_roles WHERE rolname = current_user'));
  if (!canCreateRole && process.env.CI) throw new Error('CI must be able to run this suite: its database user cannot create roles');
  if (!canCreateRole) {
    console.warn(`[log-shipping roles] skipped: ${new URL(process.env.DATABASE_URL).username} cannot create roles`);
    return;
  }
  execFileSync('psql', [process.env.DATABASE_URL, '-q', '-v', `approle=${APP}`, '-v', `apppw=${PW}`,
    '-f', path.join(DB_DIR, 'grant-app-role.sql')], { stdio: ['ignore', 'ignore', 'pipe'] });
  execFileSync('psql', [process.env.DATABASE_URL, '-q', '-v', `shiprole=${SHIP}`, '-v', `shippw=${PW}`,
    '-f', path.join(DB_DIR, 'grant-log-shipper.sql')], { stdio: ['ignore', 'ignore', 'pipe'] });
  app = await connectAs(APP);
  ship = await connectAs(SHIP);
  await pool.query('UPDATE log_shipping SET enabled = TRUE');
});

afterAll(async () => {
  if (!canCreateRole) return;
  if (app) await app.end();
  if (ship) await ship.end();
  await pool.query('UPDATE log_shipping SET enabled = FALSE');
  await pool.query('DELETE FROM log_outbox');
  await pool.query(`DELETE FROM audit_log WHERE entity_type = 'logship_role_test'`);
  for (const r of [APP, SHIP]) {
    await pool.query(`REASSIGN OWNED BY ${r} TO CURRENT_USER`);
    await pool.query(`DROP OWNED BY ${r}`);
    await pool.query(`DROP ROLE IF EXISTS ${r}`);
  }
});

const it_ = (name, fn) => test(name, async () => { if (canCreateRole) await fn(); });
const refused = (p) => expect(p).rejects.toMatchObject({ code: '42501' });   // insufficient_privilege

describe('the app role', () => {
  it_('what it writes to the audit trail is queued, though it has no privilege on the queue', async () => {
    await app.query(`INSERT INTO audit_log (entity_type, action, human_narrative) VALUES ('logship_role_test', 'create', 'by the app')`);
    const { rows } = await pool.query(`SELECT 1 FROM log_outbox WHERE payload->>'human_narrative' = 'by the app'`);
    expect(rows).toHaveLength(1);
  });

  it_('it cannot read, empty, add to or renumber the queue', async () => {
    await refused(app.query('SELECT * FROM log_outbox'));
    await refused(app.query('DELETE FROM log_outbox'));
    await refused(app.query('TRUNCATE log_outbox'));
    await refused(app.query(`INSERT INTO log_outbox (source, row_id, written_at, payload) VALUES ('audit_log', 'x', now(), '{}')`));
    await refused(app.query(`SELECT setval('log_outbox_seq_seq', 1)`));
  });

  it_('it cannot switch shipping off or change what it says', async () => {
    await refused(app.query('UPDATE log_shipping SET enabled = FALSE'));
    await refused(app.query('UPDATE log_shipping SET last_error = NULL'));
    await refused(app.query('SELECT * FROM log_shipping'));
    expect((await pool.query('SELECT enabled FROM log_shipping')).rows[0].enabled).toBe(true);
  });

  it_('it reads the state through log_shipping_status()', async () => {
    const { rows: [s] } = await app.query('SELECT enabled, queued FROM log_shipping_status()');
    expect(s.enabled).toBe(true);
    expect(Number(s.queued)).toBeGreaterThan(0);
  });
});

describe('the log shipper role', () => {
  it_('it reads and removes queued rows, updates the state and adds an audit row', async () => {
    const { rows } = await ship.query('SELECT seq FROM log_outbox ORDER BY seq LIMIT 5');
    expect(rows.length).toBeGreaterThan(0);
    await ship.query('UPDATE log_shipping SET shipper_seen_at = now()');
    await ship.query(`INSERT INTO audit_log (entity_type, action, human_narrative) VALUES ('logship_role_test', 'update', 'by the shipper')`);
    await ship.query('DELETE FROM log_outbox WHERE seq = ANY($1::bigint[])', [rows.map((r) => r.seq)]);
  });

  it_('it reads no record, person or credential, and cannot rewrite the audit trail', async () => {
    for (const t of ['audit_log', 'api_request_log', 'users', 'risks', 'systems', 'api_keys', 'refresh_tokens']) {
      await refused(ship.query(`SELECT 1 FROM ${t} LIMIT 1`));
    }
    await refused(ship.query(`UPDATE audit_log SET human_narrative = 'rewritten'`));
    await refused(ship.query('DELETE FROM audit_log'));
    await refused(ship.query(`INSERT INTO log_outbox (source, row_id, written_at, payload) VALUES ('audit_log', 'x', now(), '{}')`));
    await refused(ship.query('UPDATE risks SET is_active = FALSE'));
  });
});
