'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// routes/admin/index.js — the admin area (mounted at /api/v1/admin).
//
// Every route below and in the sub-routers needs admin.manage (by default only
// the admin role holds it): authenticate and requireCapability('admin.manage')
// are applied once, here, before anything else.
//
// Sub-routers: /rbac (./rbac.js), /audit (./audit.js), /api-keys
// (./apiKeys.js), /two-factor (./twoFactor.js), /log-shipping (./logShipping.js).
//
// Routes in this file:
//   GET  /setup-status                     first-run checklist for the admin dashboard
//   GET  /users                            every account, with extra roles and sign-in state
//   PATCH /users/:id                       role, active flag, name, department
//   GET  /users/:id/orphaned-records       records left behind after a department move
//   POST /users/:id/roles                  give an extra role
//   DELETE /users/:id/roles/:role          take an extra role away
//   POST /users                            create an account (sign-in locked)
//   POST /users/:id/reset-password         set a password (also unlocks a new account)
//   POST /users/:id/lift-sign-in-hold      end a failed-sign-in hold early
//   POST /users/:id/reset-totp             clear someone's two-factor sign-in
//
// Tables written: users, user_roles (inside withActor, so the v190
// access-control trigger writes an audit_log row naming the admin),
// sign_in_holds, audit_log (direct rows for the hold and the two-factor reset).
// reset-totp also calls clear_recovery_codes(), a SECURITY DEFINER function,
// because the app role cannot touch user_recovery_codes itself.
const { Router }   = require('express');
const bcrypt       = require('bcrypt');
const authenticate = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const { passwordProblem } = require('../../auth/passwordPolicy');
const { lockedPasswordHash } = require('../../auth/lockedPassword');
const { query, withActor } = require('../../db/pool');
const validate = require('../../middleware/validate');
const { z } = require('zod');

// bcrypt cost factor for password hashes.
const SALT_ROUNDS = 12;

// What each request may carry (H-07, middleware/validate.js). Fields the
// route checks itself, in its own words, are optional here: these refuse only
// the wrong type or an absurd length, and drop fields nobody declared.
// A department id, or none: the account form sends null, and '' is read as
// null as the create route always did.
const departmentId = z.union([z.guid(), z.literal('')]).nullish()
  .transform((v) => (v === '' ? null : v));
const role = z.string().max(64).nullish();
const schemas = {
  patchUser: z.object({
    role,
    is_active:     z.boolean().optional(),
    full_name:     z.string().max(200).optional(),
    department_id: departmentId,
  }),
  addRole:    z.object({ role }),
  createUser: z.object({
    email:         z.string().max(254).nullish(),
    full_name:     z.string().max(200).nullish(),
    role,
    department_id: departmentId,
    // Kept so the route can refuse it and say why (a new account starts locked).
    password:      z.unknown().optional(),
  }),
  password:   z.object({ password: z.string().max(1024).nullish() }),
};

const router = Router();
router.use(authenticate);
router.use(requireCapability('admin.manage'));

// RBAC configuration API (read/edit the capability matrix, SoD rules, isolation).
router.use('/rbac', require('./rbac'));

// There is no data export route: it is a command run on the host,
// db/export.js (hardening H-18).

// Read-only audit-log viewer (the append-only audit_log table).
router.use('/audit', require('./audit'));

// Machine API keys (SOC enrichment — Stage 3): mint / list / revoke.
router.use('/api-keys', require('./apiKeys'));

// Two-factor sign-in required for everyone (H-05, v187).
router.use('/two-factor', require('./twoFactor'));
router.use('/log-shipping', require('./logShipping'));

/**
 * GET /admin/setup-status
 *
 * Returns a checklist of system prerequisites so an admin can see at a glance
 * what needs to be configured before the platform is usable. Designed to
 * handle the "fresh install / empty database" state gracefully.
 *
 * Response:
 *   { items: Array<SetupItem> }
 *
 * SetupItem:
 *   { key, label, description, ok, count, action_path, action_label }
 */
// Errors: none of its own; a database failure goes to the error handler.
router.get('/setup-status', async (req, res, next) => {
  try {
    const [
      deptResult,
      impactResult,
      threatResult,
      userResult,
      cycleResult,
      controlsResult,
      totpResult,
    ] = await Promise.all([
      query(`SELECT COUNT(*)::int AS count FROM departments`),
      query(`SELECT COUNT(*)::int AS count FROM impact_tables WHERE published_at IS NOT NULL`),
      query(`SELECT COUNT(*)::int AS count FROM threats WHERE is_active = TRUE`),
      // Users other than admins: there should be someone to do the work.
      query(`SELECT COUNT(*)::int AS count FROM users WHERE is_active = TRUE AND role != 'admin'`),
      // review_cycles: the SWG cycle a meeting reviews. 'active' and
      // 'under_review' are the cycles still open.
      query(`SELECT COUNT(*)::int AS count FROM review_cycles WHERE status IN ('active', 'under_review')`),
      query(`SELECT COUNT(*)::int AS count FROM controls`),
      query(`SELECT totp_required FROM org_config LIMIT 1`),
    ]);

    const dept    = deptResult.rows[0].count;
    const impact  = impactResult.rows[0].count;
    const threats = threatResult.rows[0].count;
    const users   = userResult.rows[0].count;
    const cycles  = cycleResult.rows[0].count;
    const controls = controlsResult.rows[0].count;

    res.json({
      // The admin dashboard warns for as long as this is false (H-05, v187).
      totp_required: totpResult.rows[0]?.totp_required === true,
      items: [
        {
          key:          'departments',
          label:        'Departments',
          description:  'At least one department is required before users, services, and systems can be created.',
          ok:           dept > 0,
          count:        dept,
          action_path:  '/departments',
          action_label: 'Set up departments',
        },
        {
          key:          'impact_tables',
          label:        'Published impact table',
          description:  'A published impact table provides the CIA rating scale used across the platform.',
          ok:           impact > 0,
          count:        impact,
          action_path:  '/impact-tables',
          action_label: 'Create impact table',
        },
        {
          key:          'threats',
          label:        'Threat catalogue',
          description:  'Threats must exist before risks can be registered against systems.',
          ok:           threats > 0,
          count:        threats,
          action_path:  '/threats',
          action_label: 'Add threats',
        },
        {
          key:          'control_sets',
          label:        'Objectives & standards',
          description:  'Import the native control catalogue and the standard reference sets (ISO/CIS/NIST) you report against.',
          ok:           controls > 0,
          count:        controls,
          action_path:  '/setup/control-sets',
          action_label: 'Import control sets',
        },
        {
          key:          'users',
          label:        'Non-admin users',
          description:  'At least one analyst, CISO, or IAO user should be configured.',
          ok:           users > 0,
          count:        users,
          action_path:  null,
          action_label: null,
        },
        {
          key:          'review_cycle',
          label:        'Open review cycle',
          description:  'The period the Security Working Group reviews. Each meeting is linked to one, and the SIRO approves it once the minutes are issued.',
          ok:           cycles > 0,
          count:        cycles,
          action_path:  '/review-cycles',
          action_label: 'Open a cycle',
        },
      ],
    });
  } catch (err) {
    next(err);
  }
});

// ─── Valid roles ──────────────────────────────────────────────────────────────

// The values of the user_role enum a person can be given. Must be kept in
// step with the enum by hand (soc_integration is left out on purpose: it is
// only for machine API keys).
const VALID_ROLES = new Set([
  'admin',
  'ciso',
  'risk_analyst',
  'information_asset_manager',
  'information_asset_owner',
  'security_consultant',
  'siro',
  'meeting_secretary',
  'soc_analyst',
  'security_architect',
]);

/**
 * GET /admin/users
 *
 * Full user list for the admin management panel. Includes all users (active
 * and inactive), their department name, and any additional roles granted via
 * the user_roles table.
 *
 * Response: Array<UserRecord>
 * UserRecord: { id, email, full_name, role, is_active, password_set, totp_enabled,
 *               last_login_at, department_name, additional_roles }
 * password_set false = nobody can sign in until an administrator sets one (v164).
 */
router.get('/users', async (req, res, next) => {
  try {
    const { rows } = await query(`
      SELECT
        u.id,
        u.email,
        u.full_name,
        u.role,
        u.is_active,
        u.password_set_at IS NOT NULL AS password_set,
        u.totp_enabled,
        u.last_login_at,
        u.department_id,
        d.name AS department_name,
        -- Held after repeated failed sign-ins (H-13, v188).
        sign_in_held_until(lower(u.email)) AS sign_in_held_until,
        COALESCE(
          JSON_AGG(ur.role::text ORDER BY ur.granted_at) FILTER (WHERE ur.role IS NOT NULL),
          '[]'::json
        ) AS additional_roles
      FROM users u
      LEFT JOIN departments d ON d.id = u.department_id
      LEFT JOIN user_roles  ur ON ur.user_id = u.id
      GROUP BY u.id, d.name
      ORDER BY u.is_active DESC, u.full_name
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

/**
 * Records that still point at `userId` (owner / manager / assignee) but whose
 * department no longer matches the user's current department — i.e. left behind
 * when the user moved department. Surfaced so the new owning department can pick
 * them up; we never silently rewrite the pointers (see memory
 * project_access_scoping). Department for risks/actions is the owning system's.
 */
// Returns { total, counts: { asset: n, system: n, action: n }, records }.
async function findOrphanedRecords(userId) {
  const { rows } = await query(
    // me = the person's current department (one row).
    `WITH me AS (SELECT department_id FROM users WHERE id = $1)
     SELECT 'asset'  AS entity, ia.id::text AS id, ia.name AS label, d.name AS department_name
       FROM information_assets ia
       LEFT JOIN departments d ON d.id = ia.department_id
      WHERE ia.is_active
        AND (ia.owner_user_id = $1 OR ia.managed_by_user_id = $1)
        AND ia.department_id IS DISTINCT FROM (SELECT department_id FROM me)
     UNION ALL
     SELECT 'system', s.id::text, s.name, d.name
       FROM systems s
       LEFT JOIN departments d ON d.id = s.department_id
      WHERE s.is_active
        AND (s.owner_user_id = $1 OR s.managed_by_user_id = $1)
        AND s.department_id IS DISTINCT FROM (SELECT department_id FROM me)
     -- Risks are deliberately absent (v108). A risk belongs to the DEPARTMENT
     -- that owns its system, so a person changing department leaves no dangling
     -- risk behind: the department still owns it and its next IAO picks it up.
     -- Only rows that name a PERSON can be orphaned.
     UNION ALL
     -- An open action they own none of whose risks sits on a system in their
     -- current department. (An action with no risks at all also matches.)
     SELECT 'action', sa.id::text, sa.title, NULL::text
       FROM security_actions sa
      WHERE sa.primary_owner_user_id = $1
        AND sa.status NOT IN ('completed', 'cancelled', 'verified', 'rejected')
        AND NOT EXISTS (
          SELECT 1 FROM security_action_risks sar
          JOIN risks r2   ON r2.id   = sar.risk_id
          JOIN systems s2 ON s2.id   = r2.system_id
          WHERE sar.action_id = sa.id
            AND s2.department_id IS NOT DISTINCT FROM (SELECT department_id FROM me)
        )
     ORDER BY entity, label`,
    [userId]
  );

  const counts = rows.reduce((acc, row) => { acc[row.entity] = (acc[row.entity] || 0) + 1; return acc; }, {});
  return { total: rows.length, counts, records: rows };
}

/**
 * PATCH /admin/users/:id
 *
 * Updates a user's primary role, active status, display name and/or department.
 * An admin cannot change their own role, department or active flag here
 * (that would let them grant themselves something); their own name they may.
 *
 * Body (all optional, at least one required):
 *   { role?: user_role, is_active?: boolean, full_name?: string,
 *     department_id?: uuid | null }   (null = no department)
 *
 * Response: { id, email, full_name, role, is_active, department_id,
 *             needs_reassignment? }  — needs_reassignment (from
 *   findOrphanedRecords) only when department_id was sent.
 * Errors: 400 own role/department/active flag, invalid role, non-boolean
 *   is_active, blank name, unknown department, nothing to change; 404 no user.
 */
router.patch('/users/:id', validate({ body: schemas.patchUser }), async (req, res, next) => {
  try {
    const { id }     = req.params;
    const actorId    = req.user.id;

    const { role, is_active, full_name, department_id } = req.body;

    // Your own role, department and active flag are privileges — changing them
    // here would let an admin grant themselves something, so they stay refused.
    // Your own NAME is not a privilege, so it may be corrected (owner, 2026-09-29).
    if (id === actorId
        && (role !== undefined || is_active !== undefined || department_id !== undefined)) {
      return res.status(400).json({ error: 'Cannot modify your own role, department or active status from this panel.' });
    }

    const updates = {};
    if (role !== undefined) {
      if (!VALID_ROLES.has(role)) {
        return res.status(400).json({ error: `Invalid role: ${role}` });
      }
      updates.role = role;
    }
    if (is_active !== undefined) {
      if (typeof is_active !== 'boolean') {
        return res.status(400).json({ error: 'is_active must be a boolean.' });
      }
      updates.is_active = is_active;
    }
    if (full_name !== undefined) {
      if (typeof full_name !== 'string' || !full_name.trim()) {
        return res.status(400).json({ error: 'full_name must be a non-empty string.' });
      }
      updates.full_name = full_name.trim();
    }
    if (department_id !== undefined) {
      if (department_id !== null) {
        const { rows: deptRows } = await query('SELECT 1 FROM departments WHERE id = $1', [department_id]);
        if (!deptRows.length) return res.status(400).json({ error: 'Unknown department.' });
      }
      updates.department_id = department_id; // null = unassign
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update.' });
    }

    // Build a safe parameterised SET clause
    // The column names come from the fixed list above, never from the request,
    // so building them into the SQL is safe; the values are parameters.
    const keys   = Object.keys(updates);
    const values = Object.values(updates);
    const setClauses = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
    values.push(id);                          // last placeholder for WHERE

    // As the actor, so the audit trigger (v190) names who changed it.
    const { rows } = await withActor(actorId, (db) => db.query(
      `UPDATE users
          SET ${setClauses}, updated_at = now()
        WHERE id = $${values.length}
        RETURNING id, email, full_name, role, is_active, department_id`,
      values,
    ));

    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    // After a department move, surface records still pointing at this user that
    // now sit outside their new department, so the new owning department can
    // reassign them. Pointers are left untouched (no silent mutation).
    const out = rows[0];
    if (department_id !== undefined) {
      out.needs_reassignment = await findOrphanedRecords(id);
    }

    res.json(out);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /admin/users/:id/orphaned-records — records still owned/assigned to this
 * user that sit outside their current department (the reassignment worklist).
 */
// Returns: 200 { total, counts, records }. A user id that does not exist gives
// an empty list rather than a 404.
router.get('/users/:id/orphaned-records', async (req, res, next) => {
  try {
    const result = await findOrphanedRecords(req.params.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /admin/users/:id/roles — grant an additional (secondary) role to a user.
 * Body: { role }. The user can then switch into it. granted_by is recorded; the
 * SoD role.grant rule (if enabled) blocks self-grants at the DB level.
 */
// Returns: 201 { id, additional_roles }. Errors: 400 own account, invalid role,
// or it is their primary role; 404 no user. Giving a role they already have is
// a no-op (still 201). The SoD trigger refuses a self-grant with its own error.
router.post('/users/:id/roles', validate({ body: schemas.addRole }), async (req, res, next) => {
  try {
    const { id }   = req.params;
    const { role } = req.body;
    if (id === req.user.id) return res.status(400).json({ error: 'Cannot modify your own roles from this panel.' });
    if (!VALID_ROLES.has(role)) return res.status(400).json({ error: `Invalid role: ${role}` });

    const { rows: userRows } = await query('SELECT role FROM users WHERE id = $1', [id]);
    if (!userRows.length) return res.status(404).json({ error: 'User not found.' });
    if (userRows[0].role === role) return res.status(400).json({ error: "That is already the user's primary role." });

    await withActor(req.user.id, (db) => db.query(
      `INSERT INTO user_roles (user_id, role, granted_by)
       SELECT $1, $2, $3
       WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = $1 AND role = $2)`,
      [id, role, req.user.id],
    ));
    res.status(201).json(await additionalRoles(id));
  } catch (err) { next(err); }
});

/**
 * DELETE /admin/users/:id/roles/:role — revoke an additional role.
 */
// Returns: 200 { id, additional_roles }. Errors: 400 own account. Removing a
// role they do not have is a no-op.
router.delete('/users/:id/roles/:role', async (req, res, next) => {
  try {
    const { id, role } = req.params;
    if (id === req.user.id) return res.status(400).json({ error: 'Cannot modify your own roles from this panel.' });
    await withActor(req.user.id, (db) => db.query('DELETE FROM user_roles WHERE user_id = $1 AND role = $2', [id, role]));
    res.json(await additionalRoles(id));
  } catch (err) { next(err); }
});

// A user's extra roles (user_roles), oldest grant first.
async function additionalRoles(userId) {
  const { rows } = await query(
    `SELECT COALESCE(JSON_AGG(role::text ORDER BY granted_at) FILTER (WHERE role IS NOT NULL), '[]'::json) AS additional_roles
     FROM user_roles WHERE user_id = $1`,
    [userId],
  );
  return { id: userId, additional_roles: rows[0].additional_roles };
}

/**
 * POST /admin/users — create a new account, with sign-in locked.
 * Body: { email, full_name, role, department_id? }
 *
 * The account gets its own random password nobody is told (auth/lockedPassword.js)
 * and stays active, so it can own risks and actions straight away; nobody can
 * sign in until an administrator sets a password with reset-password (v164,
 * owner 2026-11-02). A password in the body is refused rather than ignored, so a
 * caller written for the old contract finds out.
 */
// Returns: 201 the new account (+ additional_roles: []).
// Errors: 400 bad email, no name, invalid role, a password given, unknown
//   department; 409 the email is already used (unique constraint users_email_key).
// The email is stored lower-cased.
router.post('/users', validate({ body: schemas.createUser }), async (req, res, next) => {
  try {
    const { email, full_name, role, department_id, password } = req.body;
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'A valid email is required.' });
    if (!full_name || !full_name.trim()) return res.status(400).json({ error: 'full_name is required.' });
    if (!VALID_ROLES.has(role)) return res.status(400).json({ error: `Invalid role: ${role}` });
    if (password !== undefined) {
      return res.status(400).json({
        error: 'A new account is created with sign-in locked. Create it, then set its password.',
      });
    }
    if (department_id) {
      const { rows: deptRows } = await query('SELECT 1 FROM departments WHERE id = $1', [department_id]);
      if (!deptRows.length) return res.status(400).json({ error: 'Unknown department.' });
    }

    const password_hash = await lockedPasswordHash(SALT_ROUNDS);
    let rows;
    try {
      ({ rows } = await withActor(req.user.id, (db) => db.query(
        `INSERT INTO users (email, full_name, password_hash, role, department_id)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, full_name, role, department_id, is_active,
                   password_set_at IS NOT NULL AS password_set`,
        [email.trim().toLowerCase(), full_name.trim(), password_hash, role, department_id || null],
      )));
    } catch (dbErr) {
      if ((dbErr.message || '').includes('users_email_key')) {
        return res.status(409).json({ error: 'An account with that email already exists.' });
      }
      throw dbErr;
    }
    res.status(201).json({ ...rows[0], additional_roles: [] });
  } catch (err) { next(err); }
});

/**
 * POST /admin/users/:id/reset-password — set a new password. Also how a new
 * account's sign-in is unlocked: it stamps password_set_at (v164).
 * Body: { password }
 */
// Returns: 200 { id, ok: true }. Errors: 400 the password breaks the policy;
// 404 no user. The v190 trigger records that the password changed (never the
// hash). Note: the person's existing sessions are not ended.
router.post('/users/:id/reset-password', validate({ body: schemas.password }), async (req, res, next) => {
  try {
    const { password } = req.body;
    // 12 characters to 72 bytes — the one rule, and why, in auth/passwordPolicy.js.
    const pwProblem = passwordProblem(password);
    if (pwProblem) return res.status(400).json({ error: pwProblem });
    const password_hash = await bcrypt.hash(password, SALT_ROUNDS);
    const { rowCount } = await withActor(req.user.id, (db) => db.query(
      'UPDATE users SET password_hash = $1, password_set_at = now(), updated_at = now() WHERE id = $2',
      [password_hash, req.params.id],
    ));
    if (!rowCount) return res.status(404).json({ error: 'User not found.' });
    res.json({ id: req.params.id, ok: true });
  } catch (err) { next(err); }
});

/**
 * POST /admin/users/:id/lift-sign-in-hold — end a hold early (H-13, v188).
 * Holds end by themselves after 15 minutes; this is for someone who needs to
 * sign in now. Audited.
 */
// Returns: 200 { id, sign_in_held_until: null }. Errors: 404 no user;
// 409 no live hold. Holds are keyed by the lower-cased email.
router.post('/users/:id/lift-sign-in-hold', async (req, res, next) => {
  try {
    const { rows: [user] } = await query('SELECT id, email FROM users WHERE id = $1', [req.params.id]);
    if (!user) return res.status(404).json({ error: 'User not found.' });
    const { rowCount } = await query(
      `UPDATE sign_in_holds SET lifted_at = now(), lifted_by = $2
        WHERE email_key = lower($1) AND lifted_at IS NULL AND held_until > now()`, [user.email, req.user.id]);
    if (!rowCount) return res.status(409).json({ error: 'Sign-in is not held for this account.' });
    await query(
      `INSERT INTO audit_log (user_id, user_role, entity_type, entity_id, entity_label, action, human_narrative)
       VALUES ($1, $2, 'users', $3, $4, 'update', 'Sign-in hold lifted early by an administrator.')`,
      [req.user.id, req.user.role, user.id, user.email]);
    res.json({ id: user.id, sign_in_held_until: null });
  } catch (err) { next(err); }
});

/**
 * POST /admin/users/:id/reset-totp — clear the user's TOTP enrolment so they can
 * log in with their password and re-enrol a fresh authenticator.
 */
// Returns: 200 { id, totp_enabled: false }. Errors: 404 no user.
// The three statements (clear, recovery codes, audit row) are separate, not one
// transaction.
router.post('/users/:id/reset-totp', async (req, res, next) => {
  try {
    // v166: also a set-up left half done, and recorded — clearing someone's
    // second factor is exactly what an attacker holding an admin session would do.
    const { rowCount } = await query(
      `UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_enabled_at = NULL,
                        totp_pending_secret = NULL, totp_pending_at = NULL, totp_last_step = NULL, updated_at = now()
        WHERE id = $1`,
      [req.params.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'User not found.' });
    // The recovery codes went with the old authenticator (v187). While two-factor
    // sign-in is required, the person meets the gatekeeper at their next sign-in.
    await query('SELECT clear_recovery_codes($1)', [req.params.id]);
    await query(
      `INSERT INTO audit_log (user_id, user_role, entity_type, entity_id, entity_label, action, human_narrative)
       SELECT $1, $2, 'users', u.id, u.email, 'update', 'Two-factor sign-in cleared by an administrator.'
         FROM users u WHERE u.id = $3`,
      [req.user.id, req.user.role, req.params.id]);
    res.json({ id: req.params.id, totp_enabled: false });
  } catch (err) { next(err); }
});

module.exports = router;
