'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Changing your own password (2026-12-09). Until now only an administrator
// could set a password (POST /admin/users/:id/reset-password), so nobody could
// change one they suspected was known, and people imported together kept the
// starting password they were given.
//
// POST /auth/password  body { current_password, new_password }
//   Any signed-in person, for their own account only (the gatekeeper token of
//   an account that must still set up two-factor sign-in is refused by
//   authenticate). Behind the auth throttle, like the other routes that take
//   a password.
//   200 { ok: true, other_sessions_ended }  — the password is changed and every
//       other session of the account is ended; this one stays.
//   400 the new password breaks the one rule (auth/passwordPolicy.js), is the
//       same as the current one, or the current password is not right.
//
// The current password is checked by verify_user_credentials() in the
// database, because the app's role cannot read password hashes (H-17). The
// write runs inside withActor, so the access-control trigger (v190) records
// that the password changed, naming the person (never the hash).

const bcrypt = require('bcrypt');
const { query, withActor } = require('../db/pool');
const { passwordProblem } = require('./passwordPolicy');

// bcrypt cost factor, as everywhere a password is set.
const SALT_ROUNDS = 12;

async function changeOwnPassword(req, res, next) {
  try {
    const current = String(req.body?.current_password ?? '');
    const fresh = req.body?.new_password;
    if (!current) return res.status(400).json({ error: 'Type your current password.' });
    const problem = passwordProblem(fresh);
    if (problem) return res.status(400).json({ error: problem });
    if (fresh === current) return res.status(400).json({ error: 'The new password must be different from the current one.' });

    const { rows: [u] } = await query('SELECT email FROM users WHERE id = $1 AND is_active', [req.user.id]);
    if (!u) return res.status(404).json({ error: 'Account not found.' });
    const { rows: [cred] } = await query('SELECT password_ok FROM verify_user_credentials($1, $2)', [u.email, current]);
    if (!cred?.password_ok) return res.status(400).json({ error: 'Your current password is not right.' });

    const hash = await bcrypt.hash(fresh, SALT_ROUNDS);
    const ended = await withActor(req.user.id, async (db) => {
      await db.query('UPDATE users SET password_hash = $1, password_set_at = now(), updated_at = now() WHERE id = $2',
        [hash, req.user.id]);
      // Anyone else who knew the old password may be signed in somewhere: end
      // every other session. This one stays, so the person is not signed out.
      const { rowCount } = await db.query(
        `UPDATE refresh_tokens SET revoked_at = now()
          WHERE user_id = $1 AND revoked_at IS NULL AND family_id IS DISTINCT FROM $2`,
        [req.user.id, req.user.family ?? null]);
      return rowCount;
    });
    res.json({ ok: true, other_sessions_ended: ended });
  } catch (err) { next(err); }
}

module.exports = { changeOwnPassword };
