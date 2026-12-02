#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// CIRKS two-factor reset, run on the host: clears an account's authenticator
// and recovery codes and ends its sessions. The way back in when someone has
// lost both their authenticator and their recovery codes and no other
// administrator can use Reset 2FA, above all the only administrator (H-05,
// v187).
//
//   node db/reset-totp.js --email you@org
//   docker compose run --rm tools node riskapp/db/reset-totp.js --email you@org
//
// Whoever can run commands on the server already controls CIRKS, so this adds
// no way in that was not there. While two-factor sign-in is required, the
// person meets the gatekeeper at their next sign-in and sets it up again.
// Audited. Connection resolves like src/db/pool.js.
//
// Reads/writes, in one transaction: users (the TOTP columns), the recovery
// codes (through clear_recovery_codes(), a SECURITY DEFINER function, because
// user_recovery_codes is closed to direct access), refresh_tokens (revoked,
// which signs the person out everywhere within the 15-minute access-token
// life) and one audit_log row. If any step fails, nothing changes.
// Env: RESET_EMAIL (instead of --email), and the database connection; under
// `docker compose run --rm tools` that is the owner's connection from the compose
// file, which is what it needs.
// Exported main() is called by totpRequired.integration.test.js with its own
// argv and pool. Exit status 1 with "[reset-totp] ERROR: ..." on failure.

require('dotenv').config();
const { pool } = require('../src/db/pool');

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Read --email and --help; any other argument is an error (unlike
// create-admin.js and reset-password.js, which ignore extras).
function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--email') out.email = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`Unknown argument ${a}. Usage: node db/reset-totp.js --email <email>`);
  }
  return out;
}

// Inputs: argv (the command line) and db (a pg Pool), both overridable for
// tests. Throws on a bad email, an unknown account or any SQL failure, after
// rolling back.
async function main(argv = process.argv, db = pool) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log('Usage: node db/reset-totp.js --email <email>\n'
      + '  Clears the account\'s two-factor sign-in and recovery codes, and ends its sessions.');
    return;
  }
  const email = String(args.email || process.env.RESET_EMAIL || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error('Give the account with --email <email>.');

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Clear every two-factor column, including the half-finished setup
    // (totp_pending_*) and the replay guard (totp_last_step). Matching on
    // lower(email) means the account is found however its email was typed.
    const { rows: [u] } = await client.query(
      `UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_enabled_at = NULL,
                        totp_pending_secret = NULL, totp_pending_at = NULL, totp_last_step = NULL, updated_at = now()
        WHERE lower(email) = $1
        RETURNING id, email, full_name`, [email]);
    if (!u) throw new Error(`No account with email "${email}".`);
    // Returns how many recovery codes it removed (for the audit narrative).
    const { rows: [c] } = await client.query('SELECT clear_recovery_codes($1) AS n', [u.id]);
    const { rowCount: ended } = await client.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [u.id]);
    // No user_id: the actor is whoever is on the server, not a CIRKS account.
    await client.query(
      `INSERT INTO audit_log (entity_type, entity_id, entity_label, action, human_narrative)
       VALUES ('users', $1, $2, 'update', $3)`,
      [u.id, u.email, `Two-factor sign-in cleared on the host with db/reset-totp.js; ${c.n} recovery code(s) removed, ${ended} session(s) ended.`]);
    await client.query('COMMIT');
    console.log(`[reset-totp] Two-factor sign-in cleared for ${u.full_name} <${u.email}>. `
      + 'They sign in with their password and set it up again.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { main };

// Run only when invoked as a script, not when a test require()s the file.
if (require.main === module) {
  main()
    .catch((err) => { console.error(`[reset-totp] ERROR: ${err.message}`); process.exitCode = 1; })
    .finally(() => pool.end().catch(() => {}));
}
