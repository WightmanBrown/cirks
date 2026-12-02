'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The one connection pool to PostgreSQL that the whole API shares. Exports
//   pool          the node-postgres Pool itself (pool.query, pool.connect)
//   query()       pool.query plus a timing line in development; what most code uses
//   withActor()   a transaction that tells the audit triggers who is acting
//   withRollback() a transaction that is always undone (for previews)
// Used by nearly every file under src/. The Jest unit suites replace this
// module with a mock (jest.mock('../db/pool')), so they never connect.
//
// A "pool" keeps a few open connections and lends one to each query, so a
// request does not pay to connect. node-postgres's default is at most 10
// connections; this file does not change it. When all 10 are busy, further
// queries wait in a queue (no timeout is set, so they wait indefinitely).
//
// CONNECTION SETTINGS, from the environment (riskapp/.env):
//   DATABASE_URL   a full postgres://user:password@host:port/dbname string.
//                  When set, the DB_* variables below are IGNORED.
//   DB_SSL         'true' to use TLS — only with DATABASE_URL. The server's
//                  certificate is NOT checked (rejectUnauthorized: false).
//   DB_HOST        default 'localhost'
//   DB_PORT        default 5432
//   DB_NAME        default 'riskapp_dev'
//   DB_USER        default 'postgres'
//   DB_PASSWORD    default '' (none)
//   PG_IDLE_TIMEOUT_MS  see below.
// A bad setting is found at start-up: server.js runs SELECT 1 and stops with
// "[startup] Cannot reach database: <reason>".

const { Pool } = require('pg');

// How long an idle client is kept before being closed. Unset = node-postgres's
// default (10 s), which is right for the app. The integration suite sets it short:
// Jest gives every test file its own pool, and with 41 files running back to back
// the idle clients of finished files were still open while later files ran, until
// PostgreSQL refused new connections (max_connections 100, 2026-09-22).
const idleTimeoutMillis = process.env.PG_IDLE_TIMEOUT_MS
  ? parseInt(process.env.PG_IDLE_TIMEOUT_MS, 10)
  : undefined;

// JIT compilation off for the app's sessions. CIRKS reads small tables through
// nested views (the security-architecture views, v148), whose cost ESTIMATES pass
// PostgreSQL's jit_above_cost although the work is a few milliseconds — so every
// such query paid ~2 s of LLVM compilation (the component-record finding: 2.2 s
// with JIT, 80 ms without). JIT pays off on long analytical scans, which the app
// does not run. Set per connection so it needs no superuser or role change.
const options = '-c jit=off';

// An admin command started in the app container (`docker compose exec app node
// riskapp/db/…`) would find no owner's connection there: since 2026-11-28 the
// app container holds only the app's own restricted one, which the entrypoint
// builds into DATABASE_URL before the app starts (H-01). Say where to run it
// instead of failing with a puzzling connection error.
if (process.env.CIRKS_APP_CONTAINER === '1' && !process.env.DATABASE_URL) {
  console.error('This command runs in the tools container, not the app container:\n'
    + `  docker compose run --rm tools node ${process.argv.slice(1).map((a) => a.replace(/^\/app\//, '')).join(' ')}\n`
    + 'The app container has no owner\'s database password, so nothing that takes the app over can read it (docs/INSTALL.md).');
  process.exit(2);
}

// Support either a full connection string or individual vars.
// DATABASE_URL takes precedence.
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      // Keep ssl off for local dev; override per environment as needed.
      ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
      idleTimeoutMillis,
      options,
    })
  : new Pool({
      host:     process.env.DB_HOST     || 'localhost',
      port:     parseInt(process.env.DB_PORT || '5432', 10),
      database: process.env.DB_NAME     || 'riskapp_dev',
      user:     process.env.DB_USER     || 'postgres',
      password: process.env.DB_PASSWORD || '',
      idleTimeoutMillis,
      options,
    });

// An 'error' on an IDLE connection, e.g. PostgreSQL restarted or the
// connection was killed. Without this handler Node would crash the process;
// with it the pool drops that connection and makes a new one when needed.
// Log line:  [db] Unexpected pool error: terminating connection due to administrator command
pool.on('error', (err) => {
  console.error('[db] Unexpected pool error:', err.message);
});

/**
 * Convenience wrapper: run a query with automatic client checkout/release.
 * For transactions, use pool.connect() directly.
 *
 * text: the SQL, with $1, $2 ... placeholders; params: their values in order
 * (node-postgres sends them separately, so they cannot inject SQL). Returns
 * node-postgres's result: { rows, rowCount, ... }. Throws the PostgreSQL error
 * unchanged; it has .code (e.g. 23505 duplicate key, 23503 foreign key,
 * 22P02 bad UUID text, 42P01 missing table) and .message.
 *
 * Under NODE_ENV=development every query is printed as
 *   [db] query 12ms | rows: 3 | SELECT ... (the first 80 characters of the SQL)
 */
async function query(text, params) {
  const start = Date.now();
  const res = await pool.query(text, params);
  const duration = Date.now() - start;
  if (process.env.NODE_ENV === 'development') {
    console.debug(`[db] query ${duration}ms | rows: ${res.rowCount} | ${text.slice(0, 80)}`);
  }
  return res;
}

/**
 * Run work as a named user, so database triggers can attribute the change.
 *
 * A trigger cannot see the application user, so `cirks.actor_id` is set for the
 * duration of one transaction and read by `cirks_audit_actor()` (v106). It is
 * SET LOCAL, which means:
 *
 *   - it is scoped to this transaction, so a pooled connection cannot leak one
 *     request's identity into the next — the failure mode that would make the
 *     audit trail actively misleading rather than merely incomplete;
 *   - it disappears on COMMIT or ROLLBACK without any cleanup to forget.
 *
 * Callers get a client and must use it for the writes they want attributed:
 *
 *   await withActor(req.user.id, (db) => db.query('UPDATE systems SET ...'));
 *
 * Work done outside this helper is still audited, with a NULL actor. That is
 * deliberate — recording an unattributed change is more useful than recording
 * nothing, and it makes an uninstrumented path visible instead of silent.
 *
 * userId: the users.id of the person acting (null records no actor).
 * fn: async (client) => result, doing the writes with `client`. Returns what
 * fn returns, after COMMIT. If fn throws, everything it did is rolled back
 * and the same error is thrown on.
 */
async function withActor(userId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Parameterised: the actor is a request-derived value and must not be
    // concatenated into SQL, even as a UUID.
    // set_config(name, value, is_local=true) is the function form of SET LOCAL.
    // An empty string means "no actor"; cirks_audit_actor() reads it as NULL.
    await client.query('SELECT set_config($1, $2, true)', ['cirks.actor_id', userId ?? '']);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Run `fn` in a transaction that is ALWAYS rolled back.
 *
 * For answering "what would happen if…": the work is done for real — triggers
 * fire, derived values recompute, audit rows are written — and then undone. A
 * preview computed any other way is a second implementation of the rules, and
 * the two drift (the whole argument for deriving rather than storing).
 *
 * Returns whatever `fn` returns, so read the answer out before it vanishes.
 */
// userId and fn as for withActor. If fn throws, the error is thrown on (and
// the work is still rolled back).
async function withRollback(userId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['cirks.actor_id', userId ?? '']);
    return await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

module.exports = { pool, query, withActor, withRollback };
