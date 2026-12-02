#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// CIRKS database migration runner — builds a new database and upgrades an
// existing one to the current schema.
//
//   node db/migrate.js up              bootstrap → (baseline if fresh) → apply pending
//   node db/migrate.js status          report baseline + applied + pending (read-only)
//   node db/migrate.js baseline-stamp  mark an existing DB as baselined, apply nothing
//
// `npm run migrate` = `up`; `npm run migrate:status` = `status` (riskapp/package.json).
//
// WHO RUNS IT
//   * In Docker: the one-off `migrate` service of docker-compose.yml runs
//     docker/entrypoint.sh, which calls `node riskapp/db/migrate.js up` on every
//     start, before the app starts. A failure here stops the app from starting.
//   * In CI: .github/workflows/ci.yml (backend-integration, migration-upgrade-path,
//     story check) runs `npm run migrate` against a throwaway Postgres.
//   * Locally: `npm run migrate`, and test/e2e/db/reset.mjs (which rebuilds
//     riskapp_test from empty).
//
// WHAT IT READS AND WRITES
//   Reads  db/baseline.sql and db/migrations/*.sql.
//   Writes the whole schema, and the ledger table `schema_migrations`
//   (one row per applied file: version, name, sha256 checksum, applied_at).
//
// NEEDS
//   * A database login allowed to create and change schema (the schema owner,
//     NOT the app's restricted role).
//   * The `psql` command on PATH — only for a fresh database (baseline load).
//   * Connection settings, read exactly as src/db/pool.js reads them:
//       DATABASE_URL  full connection string; wins if set
//       otherwise DB_HOST (default localhost), DB_PORT (5432),
//                 DB_NAME (riskapp_dev), DB_USER (postgres), DB_PASSWORD ('')
//     A .env file in the current directory is loaded first (dotenv), so values
//     there apply unless already set in the environment.
//
// EXIT CODES
//   0 success · 1 any error (message printed as "[migrate] ERROR: …")
//   2 unknown command · 3 `status` found drift (checksum changed / file missing)
//
// Design (see db/README.md):
//   * The frozen `baseline.sql` (a pg_dump --schema-only through v88) is loaded
//     via the `psql` CLI. It was written for psql (it is a pg_dump file, and
//     originally carried `\restrict` psql meta-commands, since stripped), which
//     the pg driver cannot run. It is applied ONCE, only to a truly empty database.
//   * Forward migrations live in db/migrations/NNNN_slug.sql, are plain SQL with
//     NO transaction control and NO self-stamping, and run through the pg driver,
//     each in its own transaction (unless they carry `-- migrate:no-transaction`).
//   * The runner records every applied migration in `schema_migrations`
//     (version, name, checksum, applied_at) and refuses to proceed if an
//     already-applied file's sha256 has changed (edit-an-applied-migration guard).
//   * A session-level Postgres advisory lock serialises concurrent runners.
//
// Connection uses the same resolution as src/db/pool.js (DATABASE_URL or DB_*).

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { pool } = require('../src/db/pool');

const BASELINE_FILE = path.join(__dirname, 'baseline.sql');
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
// The ledger row that says "the baseline is in place". Its version is this word,
// not a number, so it never collides with a forward migration's version.
const BASELINE_VERSION = 'baseline';
const FIRST_FORWARD_VERSION = 89;            // forward migrations are 0089+
// Any number works as long as every runner uses the same one: whoever holds the
// lock runs; a second runner (e.g. two containers starting at once) waits.
const ADVISORY_LOCK_KEY = '7480010132';      // frozen; do not change
// File name rule: 4+ digits, underscore, a lower-case slug, ".sql".
// e.g. 0193_security_record_changes.sql. Anything else in migrations/ ending in
// .sql makes the runner refuse to start (see listMigrationFiles).
const NAME_RE = /^(\d{4,})_[a-z0-9][a-z0-9_-]*\.sql$/;
// The opt-out directive. The `m` flag means it may be on ANY line, not only the
// first, although the README asks for it on the first line.
const NO_TX_RE = /^\s*--\s*migrate:no-transaction\b/m;
const { splitStatements } = require('./splitStatements');

// Hex sha256 of a file's raw bytes. Any change at all — even whitespace or a
// comment — changes it, which is why an applied migration can never be edited.
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ── connection resolution (mirrors src/db/pool.js) ──────────────────────────────
// Works out how to point `psql` at the same database the pg pool uses.
// Returns { args, env, dbLabel }:
//   args    — psql arguments naming the database
//   env     — environment for psql (DB_PASSWORD is passed as PGPASSWORD, so it
//             never appears on a command line)
//   dbLabel — a readable name for the log line "[migrate] target: …"
// Note DB_SSL is not passed to psql; psql uses its own default (sslmode=prefer)
// or whatever `sslmode=` is written inside DATABASE_URL.
function resolvePsql() {
  // Returns { args, env, dbLabel } for invoking psql against the target DB.
  if (process.env.DATABASE_URL) {
    const url = process.env.DATABASE_URL;
    // Log only the database name (the URL's path), not the whole URL, which
    // would include the password. Falls back to the raw URL if it cannot be parsed.
    let dbLabel = url;
    try { dbLabel = new URL(url).pathname.replace(/^\//, '') || url; } catch { /* keep raw */ }
    return { args: [url], env: process.env, dbLabel };
  }
  const host = process.env.DB_HOST || 'localhost';
  const port = process.env.DB_PORT || '5432';
  const db   = process.env.DB_NAME || 'riskapp_dev';
  const user = process.env.DB_USER || 'postgres';
  return {
    args: ['-h', host, '-p', port, '-U', user, '-d', db],
    env: { ...process.env, PGPASSWORD: process.env.DB_PASSWORD || '' },
    dbLabel: `${db} @ ${host}:${port}`,
  };
}

// Loads baseline.sql into the target database with psql.
//   ON_ERROR_STOP=1 — stop at the first error and exit non-zero (psql's default
//                     is to carry on past errors, which would leave half a schema).
//   -q              — quiet: no "CREATE TABLE" line per statement.
//   stdio           — psql's output is captured and discarded; its errors go
//                     straight to this process's stderr so they are seen.
// Fails (throws) if psql is not installed ("spawnSync psql ENOENT"), cannot
// connect, or any statement fails. The caller does not catch it, so the run
// stops with "[migrate] ERROR: Command failed: psql …" and the psql message above it.
function loadBaselineViaPsql() {
  const { args, env } = resolvePsql();
  execFileSync('psql', [...args, '-v', 'ON_ERROR_STOP=1', '-q', '-f', BASELINE_FILE],
    { env, stdio: ['ignore', 'pipe', 'inherit'] });
}

// ── migration file discovery ────────────────────────────────────────────────────
// Reads every .sql file in db/migrations/, sorted by name (the zero-padding makes
// name order = number order). Returns, per file:
//   { file, version, checksum, text }
// where version is the number without leading zeros ("0089" → "89"), as stored
// in schema_migrations.version.
// Throws "Bad migration filename" for a .sql file that breaks the naming rule —
// usually a typo, or an editor's backup copy left in the folder.
function listMigrationFiles() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((file) => {
      const nameMatch = file.match(NAME_RE);
      if (!nameMatch) throw new Error(`Bad migration filename: "${file}". Expected NNNN_slug.sql (4+ digits).`);
      const version = String(parseInt(nameMatch[1], 10)); // canonical int string, e.g. 0089 → "89"
      const buf = fs.readFileSync(path.join(MIGRATIONS_DIR, file));
      return { file, version, checksum: sha256(buf), text: buf.toString('utf8') };
    });
}

// ── state detection ─────────────────────────────────────────────────────────────
// True if a table (or view, index, sequence) with this schema-qualified name
// exists. to_regclass returns NULL instead of raising an error when it does not.
async function regclass(client, qualified) {
  const { rows } = await client.query('SELECT to_regclass($1) AS oid', [qualified]);
  return rows[0].oid != null;
}

// Decides what kind of database we are looking at, from three facts:
//   core tables  — `users` AND `org_config` exist (stand-ins for "the CIRKS schema is here")
//   ledger       — `schema_migrations` exists
//   marker       — the ledger has the 'baseline' row
// Returns one of:
//   'FRESH'              nothing there → load the baseline
//   'NORMAL'             schema + marker → just apply pending migrations
//   'EXISTING_UNSTAMPED' schema but no marker → a database built before the
//                        runner existed; it is assumed to be at the baseline
//   'CORRUPT'            ledger but no schema → refuse (see cmdUp)
// Note: a database with only SOME tables (say, a half-finished baseline load that
// left `users` but not `org_config`, and no ledger) counts as FRESH, so the
// baseline is loaded again and fails on "relation … already exists". Drop and
// recreate such a database.
async function detectState(client) {
  const coreExist =
    (await regclass(client, 'public.users')) && (await regclass(client, 'public.org_config'));
  const ledgerExist = await regclass(client, 'public.schema_migrations');
  let markerExist = false;
  if (ledgerExist) {
    const { rows } = await client.query(
      'SELECT 1 FROM schema_migrations WHERE version = $1', [BASELINE_VERSION]);
    markerExist = rows.length > 0;
  }
  if (!coreExist && ledgerExist) return 'CORRUPT';      // ledger but no schema
  if (!coreExist && !ledgerExist) return 'FRESH';       // truly empty
  if (markerExist) return 'NORMAL';                     // core + marker
  return 'EXISTING_UNSTAMPED';                           // core, pre-runner
}

// Add name/checksum columns + ensure the table exists (idempotent).
// The baseline itself already contains an older, three-column schema_migrations
// table (from the pre-runner era); the two ADD COLUMN IF NOT EXISTS lines
// upgrade it in place. Safe to run any number of times.
async function ensureLedger(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version varchar(50) NOT NULL PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now(),
    description text
  )`);
  await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS name text');
  await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text');
}

// Writes the 'baseline' marker row with the checksum of baseline.sql as it is
// now. ON CONFLICT DO NOTHING: if the marker is already there it is left alone
// (its old checksum is kept), so this is safe to repeat.
// `description` records how the marker got there (fresh install / reconciled / manual).
async function stampBaseline(client, description) {
  const checksum = sha256(fs.readFileSync(BASELINE_FILE));
  await client.query(
    `INSERT INTO schema_migrations (version, name, checksum, description)
     VALUES ($1, 'baseline.sql', $2, $3)
     ON CONFLICT (version) DO NOTHING`,
    [BASELINE_VERSION, checksum, description]);
}

// The forward migrations already applied, as a Map of version → { version, name, checksum }.
// The SQL keeps only all-digit versions (the regex `~ '^[0-9]+$'`) of 89 or more,
// which skips the 'baseline' marker and any old pre-runner rows (versions below 89
// written by the historical schema/v*.sql files). The regex test must come first:
// `version::int` on 'baseline' would fail. (Postgres does not promise to evaluate
// AND left to right, but in practice the planner keeps this order for a simple filter.)
async function appliedForward(client) {
  const { rows } = await client.query(
    `SELECT version, name, checksum FROM schema_migrations
     WHERE version ~ '^[0-9]+$' AND version::int >= $1`, [FIRST_FORWARD_VERSION]);
  return new Map(rows.map((r) => [r.version, r]));
}

// ── commands ────────────────────────────────────────────────────────────────────
// `up`: bring the database to the current schema.
//   1. take the advisory lock (waits if another runner holds it — a hang here
//      means another migrate is running, or crashed holding a connection);
//   2. detect the state; load + stamp the baseline if FRESH;
//   3. verify every applied migration's checksum against the file on disk;
//   4. refuse a pending migration numbered below the highest applied one;
//   5. apply each pending migration in order, stamping the ledger as it goes.
// Any failure throws; the top-level handler prints "[migrate] ERROR: …" and exits 1.
// Migrations applied before the failure stay applied (each committed on its own),
// so the next run starts from the failed one.
async function cmdUp() {
  const { dbLabel } = resolvePsql();
  console.log(`[migrate] target: ${dbLabel}`);
  const client = await pool.connect();
  let locked = false;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
    locked = true;

    const state = await detectState(client);
    if (state === 'CORRUPT') {
      // The ledger says migrations were applied, but the tables are gone —
      // typically someone dropped the tables by hand. Loading the baseline on top
      // could hide that, so the runner stops. Fix: restore from backup, or drop
      // and recreate the database and start fresh.
      throw new Error('schema_migrations exists but core tables are missing — refusing to run on a partial/corrupt DB.');
    }

    if (state === 'FRESH') {
      console.log('[migrate] empty database → loading baseline.sql (psql)…');
      loadBaselineViaPsql();
      await ensureLedger(client);
      await stampBaseline(client, 'fresh install — baseline applied');
      console.log('[migrate] baseline applied + stamped.');
    } else {
      await ensureLedger(client);
      if (state === 'EXISTING_UNSTAMPED') {
        await stampBaseline(client, 'reconciled — pre-existing schema assumed at baseline');
        console.log('[migrate] existing schema reconciled → baseline marker inserted (baseline NOT re-applied).');
      }
    }

    const files = listMigrationFiles();
    const applied = await appliedForward(client);

    // Verify checksums of already-applied migrations (tamper guard).
    // A mismatch means the file on disk is not the one that was applied: someone
    // edited it (even a comment counts), or a git checkout changed its line
    // endings. Do NOT "fix" it by updating the stored checksum: put the file back
    // as it was (`git checkout origin/main -- riskapp/db/migrations/<file>`) and
    // make the change in a new migration.
    for (const f of files) {
      const row = applied.get(f.version);
      if (!row) continue;
      if (row.checksum && row.checksum !== f.checksum) {
        throw new Error(
          `Checksum mismatch for an already-applied migration "${f.file}".\n` +
          `  stored:   ${row.checksum}\n  computed: ${f.checksum}\n` +
          'Never edit an applied migration — fix forward with a new file.');
      }
      if (!row.checksum) {
        // A row with no checksum was written before checksums existed: record
        // the file's current checksum now, so it is guarded from here on.
        await client.query('UPDATE schema_migrations SET checksum = $1, name = COALESCE(name,$2) WHERE version = $3',
          [f.checksum, f.file, f.version]); // backfill legacy/null checksum
      }
    }

    const pending = files.filter((f) => !applied.has(f.version));
    // Out-of-order guard: every pending version must exceed the max applied.
    // This catches two branches that both added, say, 0194: the second to be
    // merged must be renumbered. It also fires if an applied migration's file
    // was deleted and a lower-numbered new one added.
    const maxApplied = [...applied.keys()].reduce((m, v) => Math.max(m, parseInt(v, 10)), 0);
    for (const f of pending) {
      if (parseInt(f.version, 10) <= maxApplied) {
        throw new Error(`Out-of-order migration "${f.file}" (v${f.version}) ≤ already-applied v${maxApplied}.`);
      }
    }

    if (pending.length === 0) {
      console.log('[migrate] up to date — 0 pending.');
      return;
    }

    for (const f of pending) {
      const noTx = NO_TX_RE.test(f.text);
      process.stdout.write(`[migrate] applying ${f.file}${noTx ? ' (no-transaction)' : ''}… `);
      if (noTx) {
        // One statement at a time: see splitStatements above. Sending the whole
        // file would put them all in one implicit transaction, which is the very
        // thing the directive exists to avoid.
        // If a statement fails here, the statements before it STAY applied and
        // the ledger row is not written, so the next run repeats the whole file
        // from the top — which is why such files must be written idempotently
        // (IF NOT EXISTS …). There is no "FAILED" marker on this path: the line
        // "[migrate] applying … (no-transaction)…" is left unfinished, followed
        // by the ERROR line.
        for (const stmt of splitStatements(f.text)) {
          await client.query(stmt);
        }
        await client.query(
          'INSERT INTO schema_migrations (version, name, checksum, description) VALUES ($1,$2,$3,$4)',
          [f.version, f.file, f.checksum, null]);
      } else {
        // The whole file and its ledger row commit together, or neither does:
        // a failed migration leaves the database exactly as it was before it.
        try {
          await client.query('BEGIN');
          await client.query(f.text);
          await client.query(
            'INSERT INTO schema_migrations (version, name, checksum, description) VALUES ($1,$2,$3,$4)',
            [f.version, f.file, f.checksum, null]);
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          process.stdout.write('FAILED\n');
          throw err;
        }
      }
      process.stdout.write('ok\n');
    }
    console.log(`[migrate] applied ${pending.length} migration(s).`);
  } finally {
    // Release the lock even on error (it would also go when the connection
    // closes, since it is a session lock).
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => {});
    client.release();
  }
}

// `status`: read-only report. Prints the baseline marker (and whether
// baseline.sql still matches its stored checksum), the number of applied
// forward migrations, the pending ones by name, and any applied version whose
// file is missing from disk. Sets exit code 3 on "drift": a changed checksum
// (baseline or migration) or a missing file. Takes no lock and writes nothing.
// Note `up` does NOT check the baseline checksum — only `status` reports it.
async function cmdStatus() {
  const { dbLabel } = resolvePsql();
  console.log(`[migrate] target: ${dbLabel}`);
  const client = await pool.connect();
  let drift = false;
  try {
    if (!(await regclass(client, 'public.schema_migrations'))) {
      console.log('  baseline: ABSENT (no schema_migrations table) — DB looks empty.');
      return;
    }
    const { rows: baselineRows } = await client.query(
      'SELECT applied_at, checksum FROM schema_migrations WHERE version = $1', [BASELINE_VERSION]);
    if (baselineRows.length === 0) {
      console.log('  baseline: not stamped (run `migrate up` to reconcile).');
    } else {
      let match = 'n/a';
      if (baselineRows[0].checksum) {
        match = baselineRows[0].checksum === sha256(fs.readFileSync(BASELINE_FILE)) ? 'match' : 'MISMATCH';
        if (match === 'MISMATCH') drift = true;
      }
      console.log(`  baseline: present (${baselineRows[0].applied_at.toISOString()}) checksum:${match}`);
    }

    const files = listMigrationFiles();
    const applied = await appliedForward(client);
    const appliedList = [...applied.values()];
    console.log(`  applied forward migrations: ${appliedList.length}`);
    for (const f of files) {
      const row = applied.get(f.version);
      if (row && row.checksum && row.checksum !== f.checksum) drift = true;
    }
    const pending = files.filter((f) => !applied.has(f.version));
    console.log(`  pending: ${pending.length}${pending.length ? ' → ' + pending.map((f) => f.file).join(', ') : ''}`);
    // applied files missing on disk — e.g. this checkout is older than the
    // database (code rolled back after a newer version migrated it).
    const onDisk = new Set(files.map((f) => f.version));
    for (const v of applied.keys()) if (!onDisk.has(v)) { console.log(`  ⚠ applied v${v} has no file on disk`); drift = true; }
    console.log(`  summary: baseline ${baselineRows.length ? 'present' : 'absent'} | applied ${appliedList.length} | pending ${pending.length}${drift ? ' | DRIFT' : ''}`);
  } finally {
    client.release();
  }
  if (drift) process.exitCode = 3;
}

// `baseline-stamp`: write the baseline marker and nothing else. For a database
// whose schema is known to be at v88 but was built some other way. `up` does
// the same automatically for an EXISTING_UNSTAMPED database, so this is rarely needed.
async function cmdBaselineStamp() {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
    try {
      await ensureLedger(client);
      await stampBaseline(client, 'manual baseline-stamp');
      console.log('[migrate] baseline marker ensured (no migrations applied).');
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => {});
    }
  } finally {
    client.release();
  }
}

// Entry point: the first argument picks the command (default `up`). Every error
// from a command ends up here as one "[migrate] ERROR: <message>" line and exit
// code 1 (Postgres errors keep their own message, e.g. 'column "x" does not exist').
// The pool is always closed so the process can exit.
(async () => {
  const cmd = process.argv[2] || 'up';
  try {
    if (cmd === 'up') await cmdUp();
    else if (cmd === 'status') await cmdStatus();
    else if (cmd === 'baseline-stamp') await cmdBaselineStamp();
    else { console.error(`Usage: migrate.js <up|status|baseline-stamp>`); process.exitCode = 2; }
  } catch (err) {
    console.error(`[migrate] ERROR: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
  }
})();
