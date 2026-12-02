'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Two-factor sign-in required for everyone (H-05, v187; owner, 2026-11-24).
 * Mounted under the admin router, so admin.manage.
 *
 *   GET   /admin/two-factor   { required, changed_at, changed_by_name, reason,
 *                               people_without, you_have_it }
 *   PATCH /admin/two-factor   { required, reason }
 *
 * One setting for the whole system, off on a new install. A reason is
 * required and every change is audited. It cannot be switched on by an
 * administrator who has not set up two-factor sign-in themselves, or they
 * would be the first person stopped at the gatekeeper. Switching it on ends the
 * sessions of everyone without a second factor, so they meet the gatekeeper at
 * their next request instead of in up to 30 days.
  *
  * Tables: org_config (totp_required and who/when/why), users (counts and the
  * caller's own totp_enabled), refresh_tokens (revoked when switching on),
  * audit_log (one row per change, written here). The PATCH runs in one
  * transaction on its own client, so the check, the change, the sessions
  * ended and the audit row all happen or none do.
 */

const { Router } = require('express');
const { pool, query } = require('../../db/pool');
const validate = require('../../middleware/validate');
const { z } = require('zod');

const router = Router();

// What each request may carry (H-07, middleware/validate.js). Fields the
// route checks itself, in its own words, are optional here: these refuse only
// the wrong type or an absurd length, and drop fields nobody declared.
const patchBody = z.object({
  required: z.boolean().optional(),
  reason:   z.string().max(2000).nullish(),
});

// The state the page shows, for the signed-in admin userId.
async function current(userId) {
  const [{ rows: [cfg] }, { rows: [withoutCount] }, { rows: [me] }] = await Promise.all([
    query(`SELECT c.totp_required, c.totp_required_changed_at, c.totp_required_reason, u.full_name AS changed_by_name
             FROM org_config c LEFT JOIN users u ON u.id = c.totp_required_changed_by LIMIT 1`),
    // Active accounts with no second factor yet.
    query(`SELECT count(*)::int AS n FROM users WHERE is_active AND NOT totp_enabled`),
    query(`SELECT totp_enabled FROM users WHERE id = $1`, [userId]),
  ]);
  return {
    required:        cfg?.totp_required === true,
    changed_at:      cfg?.totp_required_changed_at ?? null,
    changed_by_name: cfg?.changed_by_name ?? null,
    reason:          cfg?.totp_required_reason ?? null,
    people_without:  withoutCount.n,
    you_have_it:     me?.totp_enabled === true,
  };
}

// Returns: 200 the object built by current().
router.get('/', async (req, res, next) => {
  try { res.json(await current(req.user.id)); } catch (err) { next(err); }
});

// Body: required (boolean), reason (required).
// Returns: 200 current() plus sessions_ended.
// Errors: 400 required not boolean or no reason; 409 already in that state,
//   or switching on while the caller has no two-factor sign-in.
router.patch('/', validate({ body: patchBody }), async (req, res, next) => {
  const { required, reason } = req.body || {};
  if (typeof required !== 'boolean') {
    return res.status(400).json({ error: '`required` must be true or false.' });
  }
  const why = typeof reason === 'string' ? reason.trim() : '';
  if (!why) {
    return res.status(400).json({ error: `Say why two-factor sign-in is being ${required ? 'required' : 'no longer required'}.` });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // FOR UPDATE locks the settings row so two admins cannot switch it at once.
    const { rows: [cfg] } = await client.query('SELECT totp_required FROM org_config LIMIT 1 FOR UPDATE');
    const before = cfg?.totp_required === true;
    if (before === required) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Two-factor sign-in is already ${required ? 'required' : 'not required'}.` });
    }
    if (required) {
      const { rows: [me] } = await client.query('SELECT totp_enabled FROM users WHERE id = $1', [req.user.id]);
      if (!me?.totp_enabled) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Set up two-factor sign-in on your own account first (My account), so you are not the first person it stops.',
        });
      }
    }

    await client.query(
      `UPDATE org_config SET totp_required = $1, totp_required_changed_by = $2,
                             totp_required_changed_at = now(), totp_required_reason = $3`,
      [required, req.user.id, why]);

    let ended = 0;
    if (required) {
      const { rowCount } = await client.query(
        // End every live session of an account with no second factor.
        `UPDATE refresh_tokens t SET revoked_at = now()
           FROM users u
          WHERE u.id = t.user_id AND NOT u.totp_enabled AND t.revoked_at IS NULL`);
      ended = rowCount;
    }

    await client.query(
      `INSERT INTO audit_log (user_id, user_role, user_name, entity_type, entity_label, action,
                              field_name, old_value, new_value, human_narrative)
       SELECT u.id, $2, u.full_name, 'org_config', 'Two-factor sign-in required', 'update',
              'totp_required', $3, $4, $5
         FROM users u WHERE u.id = $1`,
      [req.user.id, req.user.role, before ? 'on' : 'off', required ? 'on' : 'off',
       `Two-factor sign-in ${required ? 'required for everyone' : 'no longer required'}. Reason: ${why}`
       + (required ? ` ${ended} session(s) without a second factor ended.` : '')]);

    await client.query('COMMIT');
    res.json({ ...(await current(req.user.id)), sessions_ended: ended });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

module.exports = router;
