'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Two-factor sign-in, set up by the person themselves (H-05, v166; owner
// 2026-11-02). Every route acts on the signed-in account only.
//
//   GET  /auth/totp          { enabled, enabled_at, pending }
//   POST /auth/totp/setup    a new secret to scan: { secret, otpauth_url, qr }
//   POST /auth/totp/confirm  { code } — switches it on once the code is right
//   POST /auth/totp/disable  { password, code } — both, so a session left open
//                            on someone's desk cannot switch it off; refused
//                            while two-factor sign-in is required (v187)
//   POST /auth/totp/recovery-codes  { code } — ten new recovery codes (v187)
//
// GET, setup and confirm also accept the gatekeeper token (v187): while
// two-factor sign-in is required, a password alone opens only these three.
// Confirming through the gatekeeper answers with a full session, so the person
// goes straight on into CIRKS.
//
// The secret is generated here, shown once to be scanned, and written to the
// database; it is never read back. Codes are checked inside the database
// (verify_user_totp / confirm_user_totp), because the app role holds no SELECT
// on the secret columns (H-17). An administrator clears a lost authenticator
// with POST /admin/users/:id/reset-totp.

//
// Exports status, setup, confirm, disable and recoveryCodes (the five route
// handlers). Tables: users (the totp_* columns), refresh_tokens (confirm ends
// other sessions), audit_log; recovery codes live in user_recovery_codes,
// reached only through the database functions issue_recovery_codes,
// count_recovery_codes and clear_recovery_codes.
//
// "TOTP" is the six-digit code an authenticator app shows, which changes every
// 30 seconds (RFC 6238). The app and the server share a secret; the code is a
// hash of the secret and the current 30-second step.

const { authenticator } = require('otplib');
const QRCode = require('qrcode');
const { query } = require('../db/pool');
const { issueSession, totpRequired } = require('./authController');

// Shown by the authenticator app beside the account.
const ISSUER = 'CIRKS';

// One audit_log row about the person's own account, recording the role they
// are acting as (unlike authController's audit, which records the primary role).
async function audit(user, narrative) {
  await query(
    `INSERT INTO audit_log (user_id, user_role, user_name, entity_type, entity_id, entity_label, action, human_narrative)
     SELECT u.id, $2, u.full_name, 'users', u.id, u.email, 'update', $3 FROM users u WHERE u.id = $1`,
    [user.id, user.role, narrative]);
}

/**
 * GET /auth/totp. Answers { enabled, enabled_at, pending, required,
 * recovery_codes_left }; pending is true when a set-up was started but not
 * confirmed. 404 "Account not found." if the user row has gone.
 */
async function status(req, res, next) {
  try {
    const { rows: [u] } = await query(
      `SELECT totp_enabled, totp_enabled_at, totp_pending_at FROM users WHERE id = $1`, [req.user.id]);
    if (!u) return res.status(404).json({ error: 'Account not found.' });
    const { rows: [c] } = await query('SELECT count_recovery_codes($1) AS left', [req.user.id]);
    res.json({
      enabled: u.totp_enabled, enabled_at: u.totp_enabled_at, pending: !!u.totp_pending_at && !u.totp_enabled,
      required: await totpRequired(),
      recovery_codes_left: u.totp_enabled ? c.left : 0,
    });
  } catch (err) { next(err); }
}

/**
 * POST /auth/totp/setup. Makes a new secret, stores it as PENDING (it does
 * nothing until confirmed), and answers { secret, otpauth_url, qr } where qr is
 * a PNG image as a data: URL to scan. Calling it again replaces the pending
 * secret. 409 if two-factor is already on.
 */
async function setup(req, res, next) {
  try {
    const { rows: [u] } = await query('SELECT email, totp_enabled FROM users WHERE id = $1', [req.user.id]);
    if (!u) return res.status(404).json({ error: 'Account not found.' });
    if (u.totp_enabled) {
      return res.status(409).json({ error: 'Two-factor sign-in is already on. Turn it off first to set up a new authenticator.' });
    }
    // 20 bytes (160 bits), the size RFC 4226 recommends; base32 for the apps.
    const secret = authenticator.generateSecret(20);
    await query(
      // A new secret starts with no step used: the last step belonged to the old one.
      `UPDATE users SET totp_pending_secret = $1, totp_pending_at = now(), totp_last_step = NULL, updated_at = now()
        WHERE id = $2`,
      [secret, req.user.id]);
    // otpauth://totp/CIRKS:<email>?secret=...&issuer=CIRKS — the standard
    // link every authenticator app understands; the QR code encodes it.
    const otpauthUrl = authenticator.keyuri(u.email, ISSUER, secret);
    const qr = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
    res.json({ secret, otpauth_url: otpauthUrl, qr });
  } catch (err) { next(err); }
}

/**
 * POST /auth/totp/confirm  body { code }. If the code matches the pending
 * secret, two-factor is switched on, other sessions are ended and ten recovery
 * codes are issued. Answers { enabled: true, recovery_codes: [...] } (shown
 * once), plus `session` (a full sign-in) when called with a gatekeeper token.
 * 400 "That code is not right. Check the time on your phone..." otherwise:
 * a phone clock more than about 30 seconds out gives wrong codes.
 */
async function confirm(req, res, next) {
  try {
    const { rows: [r] } = await query('SELECT confirm_user_totp($1, $2) AS ok', [req.user.id, String(req.body?.code ?? '')]);
    if (!r.ok) {
      return res.status(400).json({
        error: 'That code is not right. Check the time on your phone is set automatically, and use the newest code.',
      });
    }
    // Other sessions were signed in with the password alone: end them. This one
    // stays — the person has just proved they hold the authenticator.
    await query(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE user_id = $1 AND revoked_at IS NULL AND family_id IS DISTINCT FROM $2`,
      [req.user.id, req.user.family]);
    const { rows: codes } = await query('SELECT issue_recovery_codes($1) AS code', [req.user.id]);
    await audit(req.user, `Two-factor sign-in switched on${req.user.gate ? ' at the gatekeeper' : ''}; ${codes.length} recovery codes issued.`);
    const body = { enabled: true, recovery_codes: codes.map((r) => r.code) };
    if (req.user.gate) {
      // Through the gatekeeper: the person has now proved both factors, so they
      // get the session a full sign-in would give.
      const { rows: [u] } = await query(
        `SELECT u.id, u.email, u.full_name, u.role, u.department_id, d.name AS department_name
           FROM users u LEFT JOIN departments d ON d.id = u.department_id
          WHERE u.id = $1 AND u.is_active`, [req.user.id]);
      if (u) body.session = await issueSession(req, res, u);
    }
    res.json(body);
  } catch (err) { next(err); }
}

/**
 * POST /auth/totp/disable  body { password, code }. Switches two-factor off
 * and deletes the recovery codes. Answers { enabled: false }, or
 *   409 "Two-factor sign-in is not on." / "...required for everyone..."
 *   400 "The password or the code is not right." (deliberately not saying which)
 * Wrong attempts here are NOT counted towards the sign-in hold; only the
 * per-address throttle limits them.
 */
async function disable(req, res, next) {
  try {
    const { password, code } = req.body || {};
    const { rows: [u] } = await query('SELECT email, totp_enabled FROM users WHERE id = $1', [req.user.id]);
    if (!u) return res.status(404).json({ error: 'Account not found.' });
    if (!u.totp_enabled) return res.status(409).json({ error: 'Two-factor sign-in is not on.' });
    if (await totpRequired()) {
      return res.status(409).json({
        error: 'Two-factor sign-in is required for everyone on this system, so it cannot be switched off. If you lose your authenticator, use a recovery code, or ask an administrator to reset it.',
      });
    }
    // Both are checked before either result is looked at. verify_user_totp
    // marks the code's step used even when the password is wrong.
    const { rows: [cred] } = await query('SELECT password_ok FROM verify_user_credentials($1, $2)', [u.email, String(password ?? '')]);
    const { rows: [t] } = await query('SELECT verify_user_totp($1, $2) AS ok', [req.user.id, String(code ?? '')]);
    if (!cred?.password_ok || !t.ok) {
      return res.status(400).json({ error: 'The password or the code is not right.' });
    }
    await query(
      `UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_enabled_at = NULL,
                        totp_pending_secret = NULL, totp_pending_at = NULL, totp_last_step = NULL, updated_at = now()
        WHERE id = $1`, [req.user.id]);
    await query('SELECT clear_recovery_codes($1)', [req.user.id]);
    await audit(req.user, 'Two-factor sign-in switched off by the account holder.');
    res.json({ enabled: false });
  } catch (err) { next(err); }
}

// Ten new recovery codes, replacing the old ones; needs a code from the app, so
// a session left open cannot be used to collect them.
// POST /auth/totp/recovery-codes  body { code }. Answers { recovery_codes: [...] },
// 409 when two-factor is off, 400 when the code is wrong.
async function recoveryCodes(req, res, next) {
  try {
    const { rows: [u] } = await query('SELECT totp_enabled FROM users WHERE id = $1', [req.user.id]);
    if (!u?.totp_enabled) return res.status(409).json({ error: 'Two-factor sign-in is not on.' });
    const { rows: [t] } = await query('SELECT verify_user_totp($1, $2) AS ok', [req.user.id, String(req.body?.code ?? '')]);
    if (!t.ok) return res.status(400).json({ error: 'That code is not right. Use the newest code from your authenticator app.' });
    const { rows: codes } = await query('SELECT issue_recovery_codes($1) AS code', [req.user.id]);
    await audit(req.user, `New recovery codes made (${codes.length}); the old ones no longer work.`);
    res.json({ recovery_codes: codes.map((r) => r.code) });
  } catch (err) { next(err); }
}

module.exports = { status, setup, confirm, disable, recoveryCodes };
