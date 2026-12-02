'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * The audit trail is append-only for the app's database role (H-16 step 1, H-21).
 *
 * Applies the REAL db/grant-app-role.sql to riskapp_test, for a role of this
 * test's own (never cirks_app: a role is cluster-wide, and the script resets
 * its password), connects as it, and checks that it can add audit rows and read
 * them but cannot change, delete or truncate them, while ordinary tables keep
 * their DML. Also checks the ON DELETE SET NULL foreign keys still work for
 * that role, since the app deleting a referenced row must not start failing.
 * And (H-16 step 2, v190) that approved SoA versions, decision views and the
 * monthly snapshots can be added to but not rewritten or removed.
 */

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const { Client } = require('pg');
const { pool } = require('./helpers');

const ROLE = 'riskapp_test_append_only_app';
const PASSWORD = crypto.randomBytes(18).toString('hex');
const SCRIPT = path.join(__dirname, '..', '..', '..', 'db', 'grant-app-role.sql');

let app;            // a client connected as the restricted role
let userId;
let canCreateRole = false;

beforeAll(async () => {
  // The script creates a role, which needs CREATEROLE (CI's database user has
  // it; a developer's may not). Without it the suite says so and skips.
  ({ rows: [{ ok: canCreateRole }] } = await pool.query(
    'SELECT rolsuper OR rolcreaterole AS ok FROM pg_roles WHERE rolname = current_user'));
  if (!canCreateRole && process.env.CI) throw new Error('CI must be able to run this suite: its database user cannot create roles');
  if (!canCreateRole) {
    console.warn(`[append-only] skipped: ${new URL(process.env.DATABASE_URL).username} cannot create roles`);
    return;
  }
  execFileSync('psql', [process.env.DATABASE_URL, '-q', '-v', `approle=${ROLE}`, '-v', `apppw=${PASSWORD}`, '-f', SCRIPT],
    { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = new URL(process.env.DATABASE_URL);
  url.username = ROLE; url.password = PASSWORD;
  app = new Client({ connectionString: url.toString() });
  await app.connect();
});

afterAll(async () => {
  if (!canCreateRole) return;
  if (app) await app.end();
  if (userId) {
    await pool.query('DELETE FROM audit_log WHERE user_id = $1', [userId]);
    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  }
  await pool.query('DELETE FROM audit_log WHERE entity_type = $1', ['append_only_test']);
  await pool.query('DELETE FROM api_request_log WHERE endpoint = $1', ['/append-only-test']);
  await pool.query(`REASSIGN OWNED BY ${ROLE} TO CURRENT_USER`);
  await pool.query(`DROP OWNED BY ${ROLE}`);
  await pool.query(`DROP ROLE IF EXISTS ${ROLE}`);
});

// Each test returns early, passing, when the role could not be created.
const it_ = (name, fn) => test(name, async (...a) => { if (canCreateRole) await fn(...a); });
it_.each = (rows) => (name, fn) => test.each(rows)(name, async (...a) => { if (canCreateRole) await fn(...a); });

const refused = (p) => expect(p).rejects.toMatchObject({ code: '42501' });   // insufficient_privilege

describe('audit_log and api_request_log, as the app role', () => {
  it_('it can add a row to each and read them back', async () => {
    await app.query(`INSERT INTO audit_log (entity_type, action, human_narrative) VALUES ('append_only_test', 'create', 'added')`);
    await app.query(`INSERT INTO api_request_log (method, endpoint, status_code) VALUES ('GET', '/append-only-test', 200)`);
    const a = await app.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_type = 'append_only_test'`);
    const r = await app.query(`SELECT count(*)::int AS n FROM api_request_log WHERE endpoint = '/append-only-test'`);
    expect(a.rows[0].n).toBe(1);
    expect(r.rows[0].n).toBe(1);
  });

  it_.each(['audit_log', 'api_request_log'])('it cannot change, delete or truncate %s', async (table) => {
    await refused(app.query(`UPDATE ${table} SET user_agent = 'rewritten'`));
    await refused(app.query(`DELETE FROM ${table}`));
    await refused(app.query(`TRUNCATE ${table}`));
  });

  it_('the rows it added are still there, unchanged', async () => {
    const { rows } = await pool.query(`SELECT human_narrative, user_agent FROM audit_log WHERE entity_type = 'append_only_test'`);
    expect(rows).toEqual([{ human_narrative: 'added', user_agent: null }]);
  });
});

describe('everything else is unchanged', () => {
  // Since H-16 step 4 (2026-11-28) a risk can be changed but not deleted by the
  // app (CIRKS retires risks); a link table such as system_threats keeps both.
  it_('ordinary tables keep the DML the app uses', async () => {
    const { rows } = await pool.query(`SELECT has_table_privilege($1, 'risks', 'UPDATE') AS u,
                                              has_table_privilege($1, 'risks', 'DELETE') AS d,
                                              has_table_privilege($1, 'system_threats', 'DELETE') AS link_d`, [ROLE]);
    expect(rows[0]).toEqual({ u: true, d: false, link_d: true });
  });

  // The app never deletes a user (H-16 step 4 withholds it); the owner still
  // can, in a repair. Its audit rows then keep the record and lose the name:
  // the foreign key's SET NULL runs as the table's owner, past append-only.
  it_('deleting a user the audit trail names still works: the foreign key sets it to NULL', async () => {
    const email = `append-only-${crypto.randomUUID()}@test.local`;
    ({ rows: [{ id: userId }] } = await pool.query(
      `INSERT INTO users (email, full_name, password_hash) VALUES ($1, 'Append Only', 'x') RETURNING id`, [email]));
    const { rows: [{ id: auditId }] } = await app.query(
      `INSERT INTO audit_log (user_id, entity_type, action, human_narrative)
       VALUES ($1, 'append_only_test', 'create', 'names a user') RETURNING id`, [userId]);
    await refused(app.query('DELETE FROM users WHERE id = $1', [userId]));
    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    userId = null;
    const { rows } = await pool.query('SELECT user_id FROM audit_log WHERE id = $1', [auditId]);
    expect(rows).toEqual([{ user_id: null }]);
  });
});

// Recovery codes (H-05, v187): the app role has no privilege on the table at
// all and reaches it only through the definer functions.
describe('user_recovery_codes, as the app role', () => {
  let codeUser = null;
  afterAll(async () => {
    if (codeUser) await pool.query('DELETE FROM users WHERE id = $1', [codeUser]);
  });

  it_('it cannot read, add, change or delete a code', async () => {
    await refused(app.query('SELECT * FROM user_recovery_codes'));
    await refused(app.query(`INSERT INTO user_recovery_codes (user_id, code_hash) VALUES (gen_random_uuid(), '\\x00')`));
    await refused(app.query(`UPDATE user_recovery_codes SET used_at = NULL`));
    await refused(app.query('DELETE FROM user_recovery_codes'));
  });

  it_('it can issue, use, count and clear them through the functions; deleting the user takes them too', async () => {
    const email = `codes-${crypto.randomUUID()}@test.local`;
    ({ rows: [{ id: codeUser }] } = await pool.query(
      `INSERT INTO users (email, full_name, password_hash) VALUES ($1, 'Codes', 'x') RETURNING id`, [email]));
    const { rows: codes } = await app.query('SELECT issue_recovery_codes($1) AS c', [codeUser]);
    expect(codes).toHaveLength(10);
    expect((await app.query('SELECT use_recovery_code($1, $2) AS ok', [codeUser, codes[0].c])).rows[0].ok).toBe(true);
    expect((await app.query('SELECT use_recovery_code($1, $2) AS ok', [codeUser, codes[0].c])).rows[0].ok).toBe(false);
    expect((await app.query('SELECT count_recovery_codes($1) AS n', [codeUser])).rows[0].n).toBe(9);
    // Removing the account is the owner's (the app cannot delete a user since H-16 step 4).
    await pool.query('DELETE FROM users WHERE id = $1', [codeUser]);
    codeUser = null;
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM user_recovery_codes WHERE code_hash IS NOT NULL AND user_id NOT IN (SELECT id FROM users)');
    expect(rows[0].n).toBe(0);
  });
});

// H-16 step 2 (v190): records that never change once written.
describe('approved SoA versions, decision views and metric snapshots, as the app role', () => {
  it_.each(['soa_versions', 'risk_decision_views', 'metric_snapshots'])('%s cannot be rewritten or removed', async (t) => {
    const { rows: [{ c }] } = await pool.query(
      `SELECT column_name AS c FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position LIMIT 1`, [t]);
    await refused(app.query(`UPDATE ${t} SET ${c} = ${c} WHERE false`));
    await refused(app.query(`DELETE FROM ${t}`));
    await refused(app.query(`TRUNCATE ${t}`));
  });
});
