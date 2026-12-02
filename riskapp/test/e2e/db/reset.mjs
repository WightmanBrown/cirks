#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// Reset riskapp_test to the deterministic E2E baseline.
//
//   node test/e2e/db/reset.mjs           # migrate (apply pending) + reseed
//   node test/e2e/db/reset.mjs --clone   # drop + recreate EMPTY, migrate from scratch, seed
//
// (The flag is still called --clone from when the schema was copied out of
// riskapp_dev with pg_dump; it now means "rebuild from empty".)
//
// On a fresh machine where riskapp_test does not yet exist, it is created
// automatically. Connection is derived from DATABASE_URL in riskapp/.env
// (the db name is swapped to riskapp_test) or overridden via TEST_DATABASE_URL.
//
// WHO RUNS IT: `npm run test:integration:reset` (riskapp/package.json), the
// Playwright global setup and fixtures (riskapp-frontend/e2e/), and developers
// by hand after an integration run leaves rows behind (duplicate-key errors).
// CI does NOT use it: ci.yml runs migrate + psql seed.sql itself.
//
// Steps: (1) recreate the DB empty if asked or missing (clone-schema.sh);
// (2) `node db/migrate.js up`; (3) load seed.sql with psql; (4) count key rows
// and compare with the numbers the specs rely on — exit 1 if any differ.
//
// NEEDS: psql and node on PATH; a login that may create databases.
//
// ⚠ seed.sql TRUNCATEs users, risks, audit_log and more. There is no check that
// the target is really a test database: a TEST_DATABASE_URL naming any other
// database would be wiped. (The integration harness has such a latch; this
// script does not.)
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE        = dirname(fileURLToPath(import.meta.url));
const RISKAPP_DIR = join(HERE, '..', '..', '..');
const ENV_FILE    = join(RISKAPP_DIR, '.env');
const SEED_FILE   = join(HERE, 'seed.sql');
const CLONE_SH    = join(HERE, 'clone-schema.sh');
const MIGRATE_JS  = join(RISKAPP_DIR, 'db', 'migrate.js');

// Splits postgres://user:password@host:port/database into its parts.
// The URL must contain ALL five (no default port, no password-less form), and
// percent-encoded characters in the password are NOT decoded. Throws
// "Unrecognised DATABASE_URL" otherwise (note the message prints the URL,
// password included).
function parseDbUrl(url) {
  const urlMatch = url.match(/^postgres(?:ql)?:\/\/([^:]+):([^@]+)@([^:/]+):(\d+)\/(.+)$/);
  if (!urlMatch) throw new Error(`Unrecognised DATABASE_URL: ${url}`);
  return { user: urlMatch[1], password: urlMatch[2], host: urlMatch[3], port: urlMatch[4], database: urlMatch[5] };
}

// The test database's URL: TEST_DATABASE_URL if set, else riskapp/.env's
// DATABASE_URL with the last path part (the database name) replaced by
// riskapp_test. Only the .env FILE is read for DATABASE_URL — a DATABASE_URL
// in the environment is ignored.
function readEnvDbUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  if (!existsSync(ENV_FILE)) throw new Error(`No .env at ${ENV_FILE} and TEST_DATABASE_URL unset`);
  const line = readFileSync(ENV_FILE, 'utf8').split('\n').find(l => l.startsWith('DATABASE_URL='));
  if (!line) throw new Error('DATABASE_URL not found in .env');
  const devUrl = line.slice('DATABASE_URL='.length).trim();
  // Swap the db name to the test database.
  return devUrl.replace(/\/[^/]+$/, '/riskapp_test');
}

const testUrl = readEnvDbUrl();
const cfg = parseDbUrl(testUrl);
const env = { ...process.env, PGPASSWORD: cfg.password };
const psqlBase = ['-U', cfg.user, '-h', cfg.host, '-p', cfg.port];

// Runs psql against database `db` and returns its stdout.
//   -X               ignore the user's ~/.psqlrc, so output is predictable
//   ON_ERROR_STOP=1  stop and exit non-zero at the first SQL error
// A failure throws (execFileSync), ending the script with psql's error.
function psql(db, args) {
  return execFileSync('psql', [...psqlBase, '-d', db, '-X', '-v', 'ON_ERROR_STOP=1', ...args],
    { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// True if the test database exists. Asks the always-present `postgres`
// maintenance database. -tA = bare values, no headers or alignment.
function testDbExists() {
  const out = execFileSync('psql', [...psqlBase, '-d', 'postgres', '-X', '-tAc',
    `SELECT 1 FROM pg_database WHERE datname = '${cfg.database}'`],
    { env, encoding: 'utf8' });
  return out.trim() === '1';
}

const wantClone = process.argv.includes('--clone');

// clone-schema.sh works out its OWN target: PGHOST/PGPORT/PGUSER from the
// environment, else from riskapp/.env's DATABASE_URL — and the database name
// from TEST_DB (default riskapp_test), not from TEST_DATABASE_URL. Only
// PGPASSWORD is passed on from here. So with a TEST_DATABASE_URL that names a
// different host, port or database, this step recreates a different database
// from the one migrated and seeded below (see the commenting PR's bug list).
if (wantClone || !testDbExists()) {
  console.log(`→ Recreating empty ${cfg.database}…`);
  // Tell the script which server and database, not only the password: with
  // PGPASSWORD set it skips .env and would fall back to localhost:5432, a
  // different cluster from the one TEST_DATABASE_URL names.
  execFileSync('bash', [CLONE_SH], {
    env: { ...env, PGHOST: cfg.host, PGPORT: cfg.port, PGUSER: cfg.user, TEST_DB: cfg.database },
    stdio: 'inherit',
  });
}

// Build/upgrade the schema via the migration runner (baseline on a fresh DB,
// pending migrations on an existing one). Same path as CI and production.
console.log(`→ Running migrations on ${cfg.database}…`);
execFileSync('node', [MIGRATE_JS, 'up'], { env: { ...env, DATABASE_URL: testUrl }, stdio: 'inherit' });

console.log(`→ Seeding ${cfg.database}…`);
psql(cfg.database, ['-q', '-f', SEED_FILE]);

// Verify the baseline the specs depend on.
// -tAF '|' prints rows as "name|count", one per line, no header.
const checks = psql(cfg.database, ['-tAF', '|', '-c', `
  SELECT 'users',              count(*) FROM users
  UNION ALL SELECT 'pending_risks',      count(*) FROM risks WHERE validation_status='pending'
  UNION ALL SELECT 'proposed_actions',   count(*) FROM security_actions WHERE status='proposed'
  UNION ALL SELECT 'completed_actions',  count(*) FROM security_actions WHERE status='completed'
  UNION ALL SELECT 'draft_cycles',       count(*) FROM review_cycles WHERE status='draft'
  UNION ALL SELECT 'open_meetings',      count(*) FROM working_group_meetings WHERE closed_at IS NULL
  UNION ALL SELECT 'closed_unissued',    count(*) FROM working_group_meetings WHERE closed_at IS NOT NULL AND minutes_issued_at IS NULL
  UNION ALL SELECT 'issued_meetings',    count(*) FROM working_group_meetings WHERE minutes_issued_at IS NOT NULL
  UNION ALL SELECT 'active_exceptions',  count(*) FROM exceptions WHERE status='active'
  UNION ALL SELECT 'recorded_decisions', count(*) FROM meeting_agenda_items WHERE decision_recorded_at IS NOT NULL
`]);

const expected = {
  users: 9, pending_risks: 1, proposed_actions: 1, completed_actions: 1,
  draft_cycles: 1, open_meetings: 1, closed_unissued: 1, issued_meetings: 1,
  active_exceptions: 1, recorded_decisions: 3,
};
let ok = true;
console.log('\n  baseline checks:');
for (const row of checks.trim().split('\n')) {
  const [checkName, actual] = row.split('|');
  const pass = Number(actual) === expected[checkName];
  ok = ok && pass;
  console.log(`    ${pass ? '✓' : '✗'} ${checkName} = ${actual}${pass ? '' : ` (expected ${expected[checkName]})`}`);
}
// A ✗ here means seed.sql and this table disagree — someone changed one
// without the other — or a trigger changed what the seed produces.
if (!ok) { console.error('\n✗ Baseline verification failed.'); process.exit(1); }
console.log(`\n✓ ${cfg.database} reset to E2E baseline`);
