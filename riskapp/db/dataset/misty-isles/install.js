#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Misty Isles — build a complete training instance in one command.
//
//   docker compose run --rm tools node riskapp/db/dataset/misty-isles/install.js
//   node db/dataset/misty-isles/install.js [--base <api>]   # outside a container
//
// It ASKS for the administrator's password (hidden, twice, at least 12
// characters; ADMIN_PASSWORD in the environment for an unattended run). There
// is no default: an instance anyone builds must not open with a password that
// is published here.
//
// Runs the pipeline in README.md, in order, against the database and API this
// process is configured for (DATABASE_URL, JWT_ACCESS_SECRET, CIRKS_API_URL —
// the tools container has all three):
//
//   1. build.js            the architecture tier from the story, into a temporary
//                          directory (the container's root filesystem is read-only)
//   2. import.js           loads it — every account gets the demo password
//   3. architecture.js     the security architecture and each system's answers
//  3b. solution-library.js --components-only   its documents, records and components,
//                          which step 4's solutions use as parts
//   4. objective-solutions.js   a security solution for every objective that needs one
//   5. solution-library.js the policy library and the solutions built on it (P1–P8)
//   6. isms-cycle.js       a first risk portfolio, actions, exceptions, a meeting
//   7. isms-cycle.js --assess-backlog
//   8. story-cycle.js      the story's problems bite; a year of history
//
// The estate is settled (3–5) BEFORE any risk is assessed (6–8): each control
// is judged from its status at the time, so judging first and settling after
// left risks scored against statuses that later changed (24 of them, 2026-10-28).
//   9. lock every account except the administrator
//
// The steps sign in as Misty Isles people (the CISO, the analyst, …), so while
// they run every account has the password typed. Step 9 then gives each
// account except the primary administrator (A.James@mig.local) its own random
// password that nobody knows, and ends its sessions. The accounts stay ACTIVE —
// a department's risk owner and the Owner/Manager columns are read from active
// accounts, so deactivating them would leave every risk without an owner (owner,
// 2026-10-16: "no usable password", not deactivation). The administrator
// enables a persona by setting its password: Admin → Account Management →
// Set password.
//
// It refuses a database that already holds an organisation: Misty Isles is for
// a fresh, throwaway instance, never one with real data in it. Stops at the
// first step that fails, and says which.
//
// Who runs it: a person setting up a training instance (docs/INSTALL.md), the
// CI job "Misty Isles story check" before story-check.js, and the install
// workflow. The CIRKS API must already be running and answering on --base:
// steps 3–8 work through it. Steps 1, 2 and 9 and the empty-database check use
// the database directly.
//
// Environment:
//   ADMIN_PASSWORD     the administrator's password for an unattended run; when
//                      unset it is asked for on the terminal (promptPassword.js).
//                      Must pass the password policy (src/auth/passwordPolicy.js).
//   PORT               the API's port for the default --base (default 3000).
//   DATABASE_URL / DB_*  the database, as src/db/pool.js resolves them.
//   JWT_ACCESS_SECRET  needed by story-cycle.js (step 8), which signs its own
//                      tokens; inherited by every step from this process.
// riskapp/.env is read too, without overriding what is already set.
//
// Each step is a separate Node process (spawnSync) with the console passed
// through, so its own messages appear as it runs. The steps are given the
// password as DEMO_PASSWORD (import.js) and CIRKS_PASSWORD (the API steps).
//
// If it stops part-way the database is half-built: there is no undo. Start
// again from an empty database (in Docker: remove the volume, or drop and
// re-create the database), because this script refuses one with departments.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// The riskapp/ directory: every step is run from here, by a path relative to it.
const RISKAPP = path.resolve(__dirname, '../../..');
const args = process.argv.slice(2);
// The value after a flag, e.g. opt('--base', dflt); dflt when absent or last.
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : dflt; };
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node db/dataset/misty-isles/install.js [--base <api>]\n'
    + '  Asks for the administrator\'s password (or reads ADMIN_PASSWORD). Every other account is\n'
    + '  left with no usable password until the administrator sets one.\n'
    + '  --base      the CIRKS API (default $CIRKS_API_URL, else http://127.0.0.1:$PORT/api/v1)');
  process.exit(0);
}
// The one account left usable at the end (the Misty Isles administrator).
const ADMIN_EMAIL = 'A.James@mig.local';
// CIRKS_API_URL: set by the tools container (docker-compose.yml), where the app is
// another container; inside the app's own machine the API is on 127.0.0.1.
const BASE = opt('--base', process.env.CIRKS_API_URL || `http://127.0.0.1:${process.env.PORT || 3000}/api/v1`);

require('dotenv').config({ path: path.join(RISKAPP, '.env') });
const { pool, query } = require(path.join(RISKAPP, 'src/db/pool'));
const { lockedPasswordHash } = require(path.join(RISKAPP, 'src/auth/lockedPassword'));
const { resolvePassword } = require(path.join(RISKAPP, 'db/promptPassword'));
const { assertPassword } = require(path.join(RISKAPP, 'src/auth/passwordPolicy'));

// Run one step: `node --require waitWhenLimited.js <script> <scriptArgs>` from
// riskapp/, with this process's environment plus `env`. Returns only when the
// step succeeded; on any non-zero exit (or a crash, where status is null) it
// prints which step failed and exits this process with 1. The step's own
// output, printed above that line, says why.
function step(n, label, script, scriptArgs, env = {}) {
  console.log(`\n[misty-isles] ── step ${n} of 9: ${label}`);
  // Every step waits out the per-person request limit rather than failing on it (v193).
  const r = spawnSync(process.execPath, ['--require', path.join(RISKAPP, 'db/dataset/waitWhenLimited.js'),
    path.join(RISKAPP, script), ...scriptArgs], {
    cwd: RISKAPP, stdio: 'inherit', env: { ...process.env, ...env },
  });
  if (r.status !== 0) {
    console.error(`\n[misty-isles] step ${n} (${label}) failed — stopped. Nothing after it ran.`);
    process.exit(1);
  }
}

// Wait up to a minute (30 tries, 2 s apart) for the API's /health to answer
// 200. Throws "the CIRKS API is not answering at …" otherwise: the app is not
// running, or --base / PORT points at the wrong place.
async function waitForApi() {
  const health = BASE.replace(/\/api\/v1\/?$/, '') + '/health';
  for (let i = 0; i < 30; i++) {
    try { if ((await fetch(health)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`the CIRKS API is not answering at ${health} — is the app running?`);
}

// Step 9. Each account but the administrator gets a random password nobody is
// told — a valid hash, so a sign-in attempt is simply refused — and its
// sessions end. Active, so it still owns what it owns. password_set_at is
// cleared, so Account Management shows the account as locked (v164).
async function lockPersonas() {
  console.log('\n[misty-isles] ── step 9 of 9: lock every account except the administrator');
  const { rows } = await query(
    `SELECT id, email FROM users WHERE lower(email) <> lower($1) ORDER BY email`, [ADMIN_EMAIL]);
  for (const u of rows) {
    const hash = await lockedPasswordHash();
    await query('UPDATE users SET password_hash = $1, password_set_at = NULL, updated_at = now() WHERE id = $2',
      [hash, u.id]);
  }
  await query(`DELETE FROM refresh_tokens WHERE user_id IN
                 (SELECT id FROM users WHERE lower(email) <> lower($1))`, [ADMIN_EMAIL]);
  console.log(`[misty-isles] ${rows.length} accounts locked: active, but nobody can sign in to them until the`
    + ' administrator sets a password (Admin → Account Management → Set password).');
}

(async () => {
  // Safety latch: any department at all means this is not an empty database.
  const { rows: [{ n }] } = await query('SELECT count(*)::int AS n FROM departments');
  if (n > 0) {
    console.error(`[misty-isles] This database already has ${n} department(s). Misty Isles goes only into a`
      + ' fresh, empty CIRKS database — never one with real data in it. Nothing was changed.');
    process.exit(1);
  }
  const PASSWORD = await resolvePassword(`Password for the administrator, ${ADMIN_EMAIL}: `);
  assertPassword(PASSWORD);
  await waitForApi();

  // build.js writes its CSVs into a fresh temporary directory (under /tmp, which
  // is writable in the container), removed once import.js has loaded it. If a
  // step before the removal fails, the directory is left behind.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'misty-isles-'));
  const pw = { DEMO_PASSWORD: PASSWORD, CIRKS_PASSWORD: PASSWORD };
  step(1, 'build the organisation from the story', 'db/dataset/misty-isles/build.js', ['--out', dir]);
  step(2, 'import it', 'db/import.js', [dir, '--password', PASSWORD], pw);
  fs.rmSync(dir, { recursive: true, force: true });
  step(3, 'security architecture', 'db/dataset/misty-isles/architecture.js', ['--base', BASE], pw);
  // The library's components first: step 4's solutions use some of them as parts.
  step('3b', 'the policy library\'s components', 'db/dataset/misty-isles/solution-library.js', ['--base', BASE, '--components-only'], pw);
  step(4, 'security solutions for objectives', 'db/dataset/misty-isles/objective-solutions.js', ['--base', BASE], pw);
  step(5, 'the policy library and its security solutions', 'db/dataset/misty-isles/solution-library.js', ['--base', BASE], pw);
  step(6, 'first risk portfolio', 'db/isms-cycle.js', ['--base', BASE], pw);
  step(7, 'assess the backlog', 'db/isms-cycle.js', ['--base', BASE, '--assess-backlog'], pw);
  step(8, 'a year of history', 'db/dataset/misty-isles/story-cycle.js', ['--base', BASE], pw);
  await lockPersonas();
  await pool.end();

  console.log(`\n[misty-isles] Done. Sign in as ${ADMIN_EMAIL}, the administrator, with the password you chose.`
    + ' To use another Misty Isles account, set its password first on Admin → Account Management.');
})().catch(async (e) => { console.error(`[misty-isles] ${e.message}`); await pool.end().catch(() => {}); process.exit(1); });
