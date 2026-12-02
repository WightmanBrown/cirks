'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * The writes the app never makes are refused to its database role (H-16
 * remainder, owner 2026-11-28; db/grant-app-role.sql, the "unused writes" block).
 *
 * Applies the REAL db/grant-app-role.sql to riskapp_test for a role of this
 * test's own (never cirks_app: a role is cluster-wide, and the script resets
 * its password), then checks, table by table, that:
 *   - every kind of write the block names is refused, and
 *   - every other kind of write on the same table is still allowed,
 * so the block takes back exactly what it says and nothing the app uses.
 * Then it tries a few of the withheld writes for real, as that role, to show
 * the database refuses them (SQLSTATE 42501), and one allowed write of each
 * kind to show they still work. No row is changed: each statement matches
 * nothing, or runs in a transaction that is rolled back.
 *
 * The unit test appRoleUnusedWrites.test.js is the other half: it fails when
 * the app's code starts making a write this block withholds.
 */

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { pool } = require('./helpers');

const ROLE = 'riskapp_test_unused_writes_app';
const PASSWORD = crypto.randomBytes(18).toString('hex');
const SCRIPT = path.join(__dirname, '..', '..', '..', 'db', 'grant-app-role.sql');
const KINDS = ['INSERT', 'UPDATE', 'DELETE'];

let app;                 // a client connected as the restricted role
let canCreateRole = false;

/** table → Set of withheld kinds, read from the marked block of the script. */
function withheld() {
  const sql = fs.readFileSync(SCRIPT, 'utf8');
  const body = sql.slice(sql.indexOf('-- >>> unused writes'), sql.indexOf('-- <<< unused writes'))
    .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  const map = new Map();
  for (const m of body.matchAll(/REVOKE\s+([A-Z, ]+?)\s+ON\s+([\s\S]+?)\s+FROM\s+:"approle"\s*;/g)) {
    for (const t of m[2].split(',').map((s) => s.trim()).filter(Boolean)) {
      if (!map.has(t)) map.set(t, new Set());
      m[1].split(',').forEach((k) => map.get(t).add(k.trim()));
    }
  }
  return map;
}

beforeAll(async () => {
  // Creating a role needs CREATEROLE (CI's database user has it; a developer's
  // may not). Without it the suite says so and skips.
  ({ rows: [{ ok: canCreateRole }] } = await pool.query(
    'SELECT rolsuper OR rolcreaterole AS ok FROM pg_roles WHERE rolname = current_user'));
  if (!canCreateRole && process.env.CI) throw new Error('CI must be able to run this suite: its database user cannot create roles');
  if (!canCreateRole) {
    console.warn(`[unused writes] skipped: ${new URL(process.env.DATABASE_URL).username} cannot create roles`);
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
  await pool.query(`REASSIGN OWNED BY ${ROLE} TO CURRENT_USER`);
  await pool.query(`DROP OWNED BY ${ROLE}`);
  await pool.query(`DROP ROLE IF EXISTS ${ROLE}`);
});

// Each test returns early, passing, when the role could not be created.
const it_ = (name, fn) => test(name, async (...a) => { if (canCreateRole) await fn(...a); });
const refused = (p) => expect(p).rejects.toMatchObject({ code: '42501' });   // insufficient_privilege

describe('the "unused writes" block, as the app role', () => {
  it_('takes back exactly the writes it names, and leaves the others on those tables', async () => {
    const map = withheld();
    expect(map.size).toBeGreaterThan(50);
    const wrong = [];
    for (const [table, kinds] of map) {
      for (const kind of KINDS) {
        // has_any_column_privilege also counts an UPDATE granted on some columns only.
        const fn = kind === 'UPDATE' ? 'has_any_column_privilege' : 'has_table_privilege';
        const { rows: [{ ok }] } = await pool.query(`SELECT ${fn}($1, $2::regclass, $3) AS ok`, [ROLE, table, kind]);
        if (ok === kinds.has(kind)) wrong.push(`${kind} on ${table}: ${ok ? 'still allowed' : 'refused but used'}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  // A database function that is not SECURITY DEFINER runs with the rights of
  // whoever calls it, and a trigger function with the rights of whoever made
  // the write that fired it: both write as the app. The code scan in
  // appRoleUnusedWrites.test.js cannot see inside them, so this reads every such
  // function from the database and fails if one writes what the block withholds
  // (found the hard way: record_sign_in_failure() writes sign_in_failures and
  // sign_in_holds, and a wrong password would have been a 500).
  //
  // NOT_CALLED: old functions from before the baseline that nothing in the app
  // calls and no trigger fires. If one is ever brought back, take it off this
  // list and give its tables back their writes.
  const NOT_CALLED = new Set(['accept_asset_register', 'ciso_approve_asset_register', 'ciso_adjust_impact_level',
    'lock_calibration_cycle', 'ciso_accept_handover', 'mark_area_reviewed', 'siro_accept_handover', 'finalise_review_item']);

  it_('no function that runs with the app\'s rights writes what the block withholds', async () => {
    const map = withheld();
    const { rows } = await pool.query(`
      SELECT p.proname AS name, p.prosrc AS src
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND NOT p.prosecdef
         AND p.prolang IN (SELECT oid FROM pg_language WHERE lanname IN ('sql', 'plpgsql'))`);
    const clashes = [];
    for (const { name, src } of rows) {
      if (NOT_CALLED.has(name)) continue;
      const body = src.replace(/--[^\n]*/g, '');          // comments end at the line's end
      for (const m of body.matchAll(/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi)) {
        const kind = m[1].split(/\s+/)[0].toUpperCase();
        const table = m[2].toLowerCase();
        if (kind === 'UPDATE' && !/^\s*(?:public\.)?"?[a-z_][a-z0-9_]*"?\s+(?:AS\s+)?(?:\w+\s+)?SET\b/i
          .test(body.slice(m.index + 6, m.index + 200))) continue;
        if (map.get(table) && map.get(table).has(kind)) clashes.push(`${name}() makes ${kind} on ${table}`);
      }
    }
    expect(clashes).toEqual([]);
  });

  it_('the functions on the NOT_CALLED list are still not called by the app', async () => {
    // Guards the list above from quietly going stale.
    const { execFileSync: run } = require('child_process');
    const src = path.join(__dirname, '..', '..');
    for (const name of NOT_CALLED) {
      let hits = '';
      try { hits = run('grep', ['-rl', '--include=*.js', '--exclude-dir=__tests__', name, src], { encoding: 'utf8' }); } catch { /* grep: no match */ }
      expect({ name, hits: hits.trim() }).toEqual({ name, hits: '' });
    }
    const { rows } = await pool.query(
      `SELECT p.proname FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE p.proname = ANY($1)`, [[...NOT_CALLED]]);
    expect(rows).toEqual([]);
  });

  it_('refuses a record being deleted rather than retired', async () => {
    for (const t of ['risks', 'systems', 'users', 'threats', 'controls', 'information_assets']) {
      await refused(app.query(`DELETE FROM ${t} WHERE false`));
    }
  });

  it_('refuses history being rewritten, and the permission catalogue being changed', async () => {
    await refused(app.query('UPDATE risk_residual_history SET changed_at = changed_at WHERE false'));
    await refused(app.query('DELETE FROM security_action_notes WHERE false'));
    await refused(app.query(`INSERT INTO capabilities (key, description) VALUES ('h16.test', 'x')`));
    await refused(app.query('DELETE FROM org_config WHERE false'));
  });

  it_('still allows the writes the app makes', async () => {
    await app.query('BEGIN');
    try {
      await app.query('UPDATE risks SET updated_at = updated_at WHERE false');
      await app.query('UPDATE org_config SET updated_at = updated_at WHERE false');
      await app.query('INSERT INTO risk_residual_history SELECT * FROM risk_residual_history WHERE false');
      await app.query('DELETE FROM system_threats WHERE false');
    } finally {
      await app.query('ROLLBACK');
    }
  });
});
