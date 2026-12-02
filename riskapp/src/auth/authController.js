'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Sign-in, token renewal and sign-out: the handlers for POST /auth/login,
// /auth/refresh and /auth/logout (wired in auth/authRouter.js). Also exports
// signAccessToken (used by switchRoleController.js), issueSession and
// totpRequired (used by totpController.js).
//
// TWO KINDS OF TOKEN. Both are JWTs (signed JSON, readable by anyone, unforgeable
// without the secret):
//   access token   { sub: user id, email, role: active role, fam: session id }
//                  signed with JWT_ACCESS_SECRET, lives JWT_ACCESS_EXPIRES_IN
//                  (default '15m'). Sent on every API call as
//                  "Authorization: Bearer <token>". Never stored server-side.
//   refresh token  { sub: user id, family: session id, jti: random }
//                  signed with JWT_REFRESH_SECRET, lives JWT_REFRESH_EXPIRES_DAYS
//                  (default 30). Its SHA-256 hash is stored in refresh_tokens;
//                  each use replaces it with a new one ("rotation").
// A "family" is one sign-in session: every refresh token descended from one
// login shares family_id. Presenting a token that was already replaced means
// a copy is in someone else's hands, so the whole family is revoked.
//
// Tables: refresh_tokens (insert, rotate, revoke), users (last_login_at; read),
// v_user_roles (read), org_config (totp_required), audit_log (recovery-code
// use), and via database functions verify_user_credentials, verify_user_totp,
// use_recovery_code, count_recovery_codes, and the sign-in hold functions.
//
// Answers a person may get from login, and what each means:
//   400 "email and password are required."
//   429 sign_in_held: true     too many failures on this email (auth/signInHold.js)
//   401 "Invalid credentials." wrong password, no such email, OR the account is
//                              deactivated, or its sign-in is locked (a new account
//                              whose password an admin has not set yet: the random
//                              password matches nothing). Deliberately the same words.
//   401 totp_required: true    "Enter the code from your authenticator app." (no code
//                              sent yet: the page then shows its code box), or "That
//                              code is not right..." / "That recovery code is not right..."
//   200 totp_setup_required    the password was right but two-factor sign-in is required
//                              for everyone and this account has none: a gatekeeper token
//   200 access_token ...       signed in.
// Database errors go to next(err): "[error] ..." on the console and a 500.

const jwt       = require('jsonwebtoken');
const { SIGN_OPTIONS, VERIFY_OPTIONS } = require('./jwtAlgorithm');
const crypto    = require('crypto');
const { pool, query } = require('../db/pool');
const hold = require('./signInHold');
const refreshCookie = require('./refreshCookie');

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Make an access token for `user` ({ id, email, role }; role is the role the
 * token will act as). familyId: the session it belongs to, or null.
 * Returns the token string.
 */
function signAccessToken(user, familyId = null) {
  return jwt.sign(
    // `fam` identifies the session (the refresh-token family), so a role switch
    // can be recorded against this session rather than the person (v105).
    { sub: user.id, email: user.email, role: user.role, fam: familyId },
    process.env.JWT_ACCESS_SECRET,
    { ...SIGN_OPTIONS, expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m' }
  );
}

/** Make a refresh token for user.id in session familyId. Returns the token string. */
function signRefreshToken(user, familyId) {
  // JWT_REFRESH_EXPIRES_DAYS: how many days a refresh token lasts (default 30).
  // Also read by refreshExpiresAt() below, so the JWT's own expiry and the
  // refresh_tokens.expires_at column agree.
  const expiresInDays = parseInt(process.env.JWT_REFRESH_EXPIRES_DAYS || '30', 10);
  return jwt.sign(
    // `jti` is a per-token nonce, and it is load-bearing rather than decorative.
    // The payload was { sub, family }, and JWT `iat` has ONE-SECOND resolution —
    // so two refresh tokens for the same session issued in the same second were
    // byte-identical, hashed identically, and the second insert died on
    // refresh_tokens_token_hash_key with a 500. Reachable by refreshing just
    // after logging in, or by two browser tabs refreshing together.
    { sub: user.id, family: familyId, jti: crypto.randomUUID() },
    process.env.JWT_REFRESH_SECRET,
    { ...SIGN_OPTIONS, expiresIn: `${expiresInDays}d` }
  );
}

// The gatekeeper token (H-05, v187): a password alone, while two-factor sign-in
// is required and the account has none. It opens only the set-up routes
// (middleware/authenticate.js). Half an hour, to find a phone and an app; no
// refresh token, so it never renews: signing in again gives another.
function signGateToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, gate: 'totp_setup' },
    process.env.JWT_ACCESS_SECRET,
    { ...SIGN_OPTIONS, expiresIn: '30m' }
  );
}

/**
 * Is two-factor sign-in required for everyone (org_config.totp_required)?
 * db: anything with .query, so refresh() can ask inside its transaction.
 * Returns true or false (false when org_config has no row).
 */
async function totpRequired(db = { query }) {
  const { rows } = await db.query('SELECT totp_required FROM org_config LIMIT 1');
  return rows[0]?.totp_required === true;
}

// Write one audit_log row about the user's own account, with `narrative` as
// the human-readable text. Note it records u.role, the PRIMARY role, not the
// role the person signed in as.
async function audit(userId, narrative) {
  await query(
    `INSERT INTO audit_log (user_id, user_role, user_name, entity_type, entity_id, entity_label, action, human_narrative)
     SELECT u.id, u.role, u.full_name, 'users', u.id, u.email, 'update', $2 FROM users u WHERE u.id = $1`,
    [userId, narrative]);
}

// SHA-256 hex of a refresh token: what refresh_tokens.token_hash holds, so a
// copy of that table cannot be used to renew anyone's session.
function hashToken(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

// When a refresh token issued now expires, as a Date: now + JWT_REFRESH_EXPIRES_DAYS.
function refreshExpiresAt() {
  const days = parseInt(process.env.JWT_REFRESH_EXPIRES_DAYS || '30', 10);
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}

// ── POST /api/v1/auth/login ───────────────────────────────────────────────────

/**
 * POST /auth/login  body { email, password, totp_code? }.
 * The answers are listed in the file header. Every failed attempt is counted
 * towards the sign-in hold.
 */
async function login(req, res, next) {
  try {
    const { email, password, totp_code } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'email and password are required.' });
    }

    // Held after repeated failures (H-13, v188)? Refused before the password is
    // even checked, with the same answer for an email nobody has.
    // The email as the hold counts it (trimmed, lower case).
    const key = hold.emailKey(email);
    const heldUntil = await hold.heldUntil(key);
    if (heldUntil) return hold.heldResponse(res, heldUntil);

    // The comparison happens INSIDE the database (v112, H-17). The app role no
    // longer holds SELECT on users.password_hash, so a compromised container
    // yields no bcrypt hashes — the outcome most worth removing, because those
    // hashes are what turn a CIRKS breach into a breach of whatever else the
    // passwords open. The function is SECURITY DEFINER and returns a yes/no
    // plus the fields below; it never returns a hash.
    //
    // Enumeration resistance is preserved inside the function: an unknown email
    // still costs a real bcrypt, so timing does not distinguish it from a known
    // one. Do not "optimise" that away.
    const { rows } = await query(
      'SELECT * FROM verify_user_credentials($1, $2)',
      [email, password]
    );

    // One row when the email exists (password_ok says whether the password
    // matched), none when it does not.
    const user = rows[0];

    if (!user || !user.password_ok || !user.is_active) {
      await hold.recordFailure(key, 'password', req.ip);
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    if (user.totp_enabled) {
      // The second factor (H-05, v166). The code is checked INSIDE the database,
      // like the password: the app role cannot read the secret (H-17). A code
      // already used is refused, so one seen over a shoulder cannot be replayed.
      // No code yet → ask for one; the login page then shows its code step.
      if (!totp_code) {
        return res.status(401).json({ error: 'Enter the code from your authenticator app.', totp_required: true });
      }
      // The code as typed, trimmed. Spaces inside ("123 456") are allowed: the
      // test below ignores them and so does verify_user_totp().
      const code = String(totp_code).trim();
      // Six digits is an authenticator code; anything else is tried as one of
      // the account's one-time recovery codes (v187), and using one is audited.
      if (/^\d{6}$/.test(code.replace(/\s/g, ''))) {
        const { rows: [t] } = await query('SELECT verify_user_totp($1, $2) AS ok', [user.id, code]);
        if (!t.ok) {
          await hold.recordFailure(key, 'code', req.ip);
          return res.status(401).json({
            error: 'That code is not right. Use the newest code from your authenticator app.',
            totp_required: true,
          });
        }
      } else {
        const { rows: [r] } = await query('SELECT use_recovery_code($1, $2) AS ok', [user.id, code]);
        if (!r.ok) {
          await hold.recordFailure(key, 'recovery_code', req.ip);
          return res.status(401).json({
            error: 'That recovery code is not right, or has been used. Each one works once.',
            totp_required: true,
          });
        }
        const { rows: [c] } = await query('SELECT count_recovery_codes($1) AS left', [user.id]);
        await audit(user.id, `Signed in with a recovery code instead of the authenticator app; ${c.left} left.`);
      }
    } else if (await totpRequired()) {
      // The gatekeeper (H-05, v187): the password is right, two-factor sign-in
      // is required and this account has none. The answer opens only its set-up.
      return res.status(200).json({
        totp_setup_required: true,
        setup_token: signGateToken(user),
        user: { email: user.email, full_name: user.full_name },
      });
    }

    return res.status(200).json(await issueSession(req, res, user));
  } catch (err) {
    next(err);
  }
}

/**
 * A full session: the access and refresh tokens and the user. Used by login
 * and by the gatekeeper once two-factor sign-in is set up (v187), so a person
 * goes straight on into CIRKS.
 *
 * The refresh token goes to the browser as an HttpOnly cookie (H-02,
 * refreshCookie.js), never in the answer's body, so no script on the page can
 * read it. The body carries the access token and the user.
 *
 * user: { id, email, full_name, role, department_id?, department_name? } with
 * role the PRIMARY role. Starts a new session (family), stores the refresh
 * token's hash, stamps users.last_login_at. Sets the cookie on `res` and returns
 * the JSON body to send: access_token, token_type, expires_in, user (with
 * roles: every role held, primary first) and failed_sign_ins_since_last.
 */
async function issueSession(req, res, user) {
    const { rows: roleRows } = await query(
      `SELECT role FROM v_user_roles
        WHERE user_id = $1
        ORDER BY CASE source WHEN 'primary' THEN 0 ELSE 1 END, role`,
      [user.id]
    );
    // Dedupe: a role held as both primary and additional must appear once.
    const roles = [...new Set(roleRows.map(r => r.role))];

    // A new session id; every refresh token renewed from this login shares it.
    const familyId     = crypto.randomUUID();
    const accessToken  = signAccessToken(user, familyId);
    const refreshToken = signRefreshToken(user, familyId);
    const tokenHash    = hashToken(refreshToken);

    await query(
      `INSERT INTO refresh_tokens
         (user_id, token_hash, family_id, expires_at, user_agent, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        user.id,
        tokenHash,
        familyId,
        refreshExpiresAt(),
        req.headers['user-agent'] || null,
        req.ip || null,
      ]
    );

    // Told at this sign-in (H-13, v188); counted before last_login_at moves on.
    const failedSince = await hold.failuresSinceLastSignIn(user.id);

    await query(
      `UPDATE users SET last_login_at = now() WHERE id = $1`,
      [user.id]
    );

    refreshCookie.set(req, res, refreshToken);

    return {
      access_token:  accessToken,
      token_type:    'Bearer',
      expires_in:    process.env.JWT_ACCESS_EXPIRES_IN || '15m',
      user: {
        id:              user.id,
        email:           user.email,
        full_name:       user.full_name,
        role:            user.role,
        roles,
        department_id:   user.department_id   || null,
        department_name: user.department_name || null,
      },
      failed_sign_ins_since_last: failedSince,
    };
}

// ── POST /api/v1/auth/refresh ─────────────────────────────────────────────────

/**
 * POST /auth/refresh, no body: the refresh token arrives in the cookie (H-02).
 * Swaps it for a new access token and a new cookie; the old one stops working.
 * Every answer that ends the session also clears the cookie, so the browser
 * stops sending a token that can no longer work.
 *
 * Answers:
 *   401 "Not signed in."                      no cookie
 *   401 "Invalid or expired refresh token."   the JWT check failed: wrong secret
 *        (JWT_REFRESH_SECRET changed since it was issued), garbled, or past its exp
 *   401 "Refresh token not found."            signature fine but no row: e.g. the
 *        database was rebuilt or the row removed
 *   409 refresh_raced: true                   another tab rotated it in the last ten
 *        seconds; nothing is revoked, and the page tries again
 *   401 "Refresh token reuse detected. Please log in again."   the token was already
 *        replaced or revoked (logout, a role change, two-factor turned on elsewhere...).
 *        The whole session is revoked.
 *   401 "Refresh token expired."              the row's expires_at has passed
 *   401 "User account inactive."              deactivated or deleted since sign-in
 *   401 totp_setup_required: true             two-factor became required and this
 *        account has none; the session is ended
 *   200 { access_token, token_type, expires_in }
 * The web page treats any 401 here as "signed out" and goes to the login page.
 */
async function refresh(req, res, next) {
  const refresh_token = refreshCookie.read(req);

  if (!refresh_token) {
    return res.status(401).json({ error: 'Not signed in.' });
  }

  try {
    jwt.verify(refresh_token, process.env.JWT_REFRESH_SECRET, VERIFY_OPTIONS);
  } catch {
    refreshCookie.clear(req, res);
    return res.status(401).json({ error: 'Invalid or expired refresh token.' });
  }

  const tokenHash = hashToken(refresh_token);

  // One transaction for the whole swap, so two requests with the same token
  // cannot both succeed: FOR UPDATE makes the second wait for the first, and
  // the second then finds the token revoked.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT id, user_id, family_id, revoked_at, expires_at, active_role,
              (replaced_by IS NOT NULL
               AND revoked_at > now() - interval '10 seconds') AS just_rotated
         FROM refresh_tokens
        WHERE token_hash = $1
        FOR UPDATE`,
      [tokenHash]
    );

    // The refresh_tokens row for this token, or undefined.
    const stored = rows[0];

    if (!stored) {
      await client.query('ROLLBACK');
      refreshCookie.clear(req, res);
      return res.status(401).json({ error: 'Refresh token not found.' });
    }

    // Two tabs refreshing at the same moment (H-02). Since the access token is
    // kept only in each page's memory, a page that is opened or reloaded
    // refreshes at once, and two tabs restored together send the same cookie
    // twice. The first rotates the token. The second finds it already replaced
    // a moment ago. Treating that as theft would sign the person out of every
    // tab. So within ten seconds of a normal rotation the answer is 409
    // `refresh_raced`: nothing is revoked or issued, and the page tries once
    // more, by which time its browser holds the new cookie (api/client.js).
    // A token replaced longer ago than that is still treated as reuse below.
    if (stored.revoked_at && stored.just_rotated) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A refresh for this session is already under way. Try again.', refresh_raced: true });
    }

    // Already used or revoked: treat as stolen and end every live token in
    // the session. COMMIT (not ROLLBACK) so the revocation sticks.
    if (stored.revoked_at) {
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now()
          WHERE family_id = $1 AND revoked_at IS NULL`,
        [stored.family_id]
      );
      await client.query('COMMIT');
      refreshCookie.clear(req, res);
      return res.status(401).json({ error: 'Refresh token reuse detected. Please log in again.' });
    }

    if (new Date(stored.expires_at) < new Date()) {
      await client.query('ROLLBACK');
      refreshCookie.clear(req, res);
      return res.status(401).json({ error: 'Refresh token expired.' });
    }

    const userRes = await client.query(
      `SELECT id, email, full_name, role, is_active, totp_enabled FROM users WHERE id = $1`,
      [stored.user_id]
    );
    const user = userRes.rows[0];

    if (!user || !user.is_active) {
      await client.query('ROLLBACK');
      refreshCookie.clear(req, res);
      return res.status(401).json({ error: 'User account inactive.' });
    }

    // Two-factor sign-in required and this account has none (H-05, v187): the
    // session ends, and signing in again leads to the gatekeeper. This is how
    // switching the setting on reaches people already signed in.
    if (!user.totp_enabled && await totpRequired(client)) {
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`,
        [stored.family_id]);
      await client.query('COMMIT');
      refreshCookie.clear(req, res);
      return res.status(401).json({
        error: 'Two-factor sign-in is now required. Sign in again to set it up.',
        totp_setup_required: true,
      });
    }

    // Restore the role this SESSION was operating as (v105). Refresh used to
    // sign with users.role — the primary role — so a user who had switched
    // was quietly demoted fifteen minutes later while the UI still showed the
    // switched role. It failed toward LOWER privilege, which is why it went
    // unnoticed until a delete refused with a message about departments.
    //
    // The stored value is a hint, never an authority: a role revoked while
    // this refresh token was outstanding must NOT come back to life here, so
    // it is re-verified against the roles the user holds right now.
    let activeRole = user.role;
    if (stored.active_role && stored.active_role !== user.role) {
      const { rows: held } = await client.query(
        `SELECT 1 FROM v_user_roles WHERE user_id = $1 AND role = $2`,
        [user.id, stored.active_role],
      );
      // If it is no longer held, fall back to the primary role. That is the
      // correct outcome, not an error worth failing the refresh over.
      if (held.length) activeRole = stored.active_role;
    }
    const sessionUser = { ...user, role: activeRole };

    // newRaw: the new refresh token (sent to the browser); newHash: what is
    // stored; newAccessTok: the new access token, carrying the session's role.
    const newRaw       = signRefreshToken(user, stored.family_id);
    const newHash      = hashToken(newRaw);
    const newAccessTok = signAccessToken(sessionUser, stored.family_id);

    const { rows: newRows } = await client.query(
      `INSERT INTO refresh_tokens
         (user_id, token_hash, family_id, expires_at, user_agent, ip_address, active_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        user.id,
        newHash,
        stored.family_id,
        refreshExpiresAt(),
        req.headers['user-agent'] || null,
        req.ip || null,
        activeRole,
      ]
    );

    // Retire the old token, pointing at its successor (replaced_by), which
    // is what makes a second use of it "reuse" above.
    await client.query(
      `UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $1 WHERE id = $2`,
      [newRows[0].id, stored.id]
    );

    await client.query('COMMIT');

    refreshCookie.set(req, res, newRaw);
    return res.status(200).json({
      access_token:  newAccessTok,
      token_type:    'Bearer',
      expires_in:    process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
}

// ── POST /api/v1/auth/logout ──────────────────────────────────────────────────

/**
 * POST /auth/logout, no body. Ends the session the cookie names (every token in
 * its family) and clears the cookie. Always 204 No Content, with or without a
 * cookie, so it can be called blindly. The access token keeps working until it
 * expires (it is not checked against the database).
 */
async function logout(req, res, next) {
  try {
    const refresh_token = refreshCookie.read(req);
    refreshCookie.clear(req, res);

    if (!refresh_token) {
      return res.status(204).send();
    }

    const tokenHash = hashToken(refresh_token);

    const { rows } = await query(
      `SELECT family_id FROM refresh_tokens WHERE token_hash = $1`,
      [tokenHash]
    );

    if (rows[0]) {
      await query(
        `UPDATE refresh_tokens SET revoked_at = now()
          WHERE family_id = $1 AND revoked_at IS NULL`,
        [rows[0].family_id]
      );
    }

    return res.status(204).send();
  } catch (err) {
    next(err);
  }
}

// signAccessToken is exported so switch-role signs tokens the same way login
// and refresh do. It previously kept its own copy, which is how a payload
// change (the `fam` session claim, v105) could reach two of the three paths
// and silently miss the third.
module.exports = { login, refresh, logout, signAccessToken, issueSession, totpRequired };