#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// CIRKS first-admin bootstrap. Creates an `admin` user — there is NO default
// account and NO default password.
//
//   node db/create-admin.js --email you@org --name "Your Name"
//
// Password resolution (in order):
//   1. ADMIN_PASSWORD env var (for automation / non-interactive installs)
//   2. an interactive hidden prompt (entered twice) when stdin is a TTY
// Email/name may also come from ADMIN_EMAIL / ADMIN_NAME env vars.
//
// bcrypt cost 12 (matches the app's admin user-create path). department_id is
// left NULL — admin is a global role. Connection resolves like src/db/pool.js.
//
// Who runs it, and when: the person installing CIRKS, once, after the database
// is migrated and seeded (deploy/install.sh and docs/INSTALL.md run
// `docker compose run --rm tools node riskapp/db/create-admin.js ...`; npm script
// `create-admin`). It can be run again to add a second admin.
//
// Reads: users (duplicate check), org_config (two-factor setting), the starter
// library files in db/seed/starter/. Writes: one users row; on a new install
// also the starter policies and documents (see below).
// Env: ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD (all optional, see above), and
// the database connection (DATABASE_URL or DB_HOST/DB_PORT/...).
// Exit status 1 with "[create-admin] ERROR: ..." on any failure; nothing is
// written when it fails before the INSERT.

require('dotenv').config();
const readline = require('readline');
const bcrypt = require('bcrypt');
const { pool } = require('../src/db/pool');
const { assertPassword } = require('../src/auth/passwordPolicy');

const SALT_ROUNDS = 12;
// A deliberately loose shape check (something@something.something): enough to
// catch a typo or an empty value, not a full RFC 5322 validator.
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Read --email, --name and --help from the command line (argv[0] is node,
// argv[1] the script). Unknown arguments are ignored without a warning.
function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--email') out.email = argv[++i];
    else if (a === '--name') out.name = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

// Ask a visible question at the terminal and return the trimmed answer.
function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(question, (ans) => { rl.close(); res(ans.trim()); }));
}

const { resolvePassword } = require('./promptPassword');
const { loadStarterDocuments } = require('./seed/starterLibrary');

// The whole bootstrap: work out email, name and password, check them, refuse
// a duplicate, insert the admin, load the starter documents, warn about
// two-factor sign-in. Every failure is thrown and reported by the .catch below.
async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log('Usage: node db/create-admin.js --email <email> --name "<full name>"\n' +
                '  Password via ADMIN_PASSWORD env or interactive hidden prompt.');
    return;
  }

  // Each value: the flag first, then the environment, then (only at a
  // terminal) a prompt. Email is lower-cased because sign-in compares it
  // lower-cased.
  const email = (args.email || process.env.ADMIN_EMAIL ||
    (process.stdin.isTTY ? await prompt('Admin email: ') : '')).trim().toLowerCase();
  const name = (args.name || process.env.ADMIN_NAME ||
    (process.stdin.isTTY ? await prompt('Full name: ') : '')).trim();

  if (!EMAIL_RE.test(email)) throw new Error(`Invalid email: "${email}". Pass --email or set ADMIN_EMAIL.`);
  if (!name) throw new Error('A full name is required (--name or ADMIN_NAME).');

  const password = await resolvePassword();
  assertPassword(password);   // the app's password policy; throws with the reason

  // Not atomic with the INSERT below; two simultaneous runs could both pass,
  // but this is a one-person install step.
  const dup = await pool.query('SELECT 1 FROM users WHERE lower(email) = $1', [email]);
  if (dup.rowCount) throw new Error(`A user with email "${email}" already exists.`);

  const hash = await bcrypt.hash(password, SALT_ROUNDS);
  // password_set_at = now() marks the account as having a real password; a
  // NULL there means "sign-in locked" (v164). Active immediately.
  const { rows } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role, department_id, is_active, password_set_at)
     VALUES ($1, $2, $3, 'admin', NULL, TRUE, now()) RETURNING id`,
    [email, name, hash]);

  console.log(`[create-admin] Created admin "${name}" <${email}> (id ${rows[0].id}).`);

  // The starter policies, standards and procedures (db/seed/starterLibrary.js):
  // they need a creating user, which a new installation has only now. Loaded
  // only while there are no policies or documents at all.
  const client = await pool.connect();
  try {
    const docs = await loadStarterDocuments(client, rows[0].id);
    if (docs) {
      console.log(`[create-admin] Starter documents loaded: ${docs.documents} policies, standards and procedures,`
        + ` NOT PUBLISHED, linked to ${docs.links} control objectives. Replace each with your own on Policies & documents.`);
    }
  } finally { client.release(); }
  console.log('[create-admin] Log in at the app URL with this email and the password you set.');

  // H-05 (v187): two-factor sign-in ships switched off. One warning here; the
  // admin dashboard keeps saying so until it is on.
  const { rows: [cfg] } = await pool.query('SELECT totp_required FROM org_config LIMIT 1');
  if (!cfg?.totp_required) {
    console.log('[create-admin] WARNING: two-factor sign-in is not required on this system. Turn it on:'
      + ' set it up on your own account (My account), then Admin → Access control → Two-factor sign-in.'
      + ' Until then a stolen password is enough to sign in.');
  }
}

// process.exitCode (not process.exit) so pool.end() in finally can finish.
main()
  .catch((err) => { console.error(`[create-admin] ERROR: ${err.message}`); process.exitCode = 1; })
  .finally(() => pool.end().catch(() => {}));
