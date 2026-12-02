'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Admin RBAC configuration API (Phase 7 of docs/configurable-rbac-plan.md).
// Mounted under /admin, which already requires authentication + admin.manage, so
// every route here is admin-only. Edits call refreshFromDb() so the in-memory
//
// Routes: GET / (everything the RBAC page shows), PUT /role-permissions/:role,
// PATCH /sod-rules/:key, PATCH /department-isolation.
// Tables read: capabilities, role_permissions, sod_rules, org_config, users,
//   pg_enum/pg_type (the user_role enum's values).
// Tables written: role_permissions and org_config.department_isolation (inside
//   withActor — the v190 trigger audits each change with the admin's id),
//   sod_rules (in its own transaction, with an audit_log row written here).
// refreshFromDb() reloads this server process's copy of the permission matrix
// and the isolation flag.
// resolver reflects the change immediately (no restart).

const { Router } = require('express');
const { query, pool, withActor } = require('../../db/pool');
const { refreshFromDb } = require('../../auth/permissions');
const validate = require('../../middleware/validate');
const { z } = require('zod');

const router = Router();

// What each request may carry (H-07, middleware/validate.js). Fields the
// route checks itself, in its own words, are optional here: these refuse only
// the wrong type or an absurd length, and drop fields nobody declared.
const schemas = {
  grants: z.object({
    grants: z.array(z.object({
      capability_key: z.string().max(100),
      scope:          z.string().max(20),
    })).max(1000).nullish(),
  }),
  sodRule:   z.object({ enabled: z.boolean().optional(), reason: z.string().max(2000).nullish() }),
  isolation: z.object({ enabled: z.boolean().optional() }),
};

// role_permissions.scope values: a grant for every department, or only the
// holder's own.
const SCOPES = new Set(['all_depts', 'own_dept']);
// Floor mirrored from permissions.js: admin always keeps admin.manage.
const ADMIN_FLOOR = { admin: ['admin.manage'] };

// True when role is a value of the user_role enum in the database.
async function isValidRole(role) {
  const { rows } = await query(
    `SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = 'user_role' AND e.enumlabel = $1`,
    [role],
  );
  return rows.length > 0;
}

// GET /admin/rbac — the full editable picture: catalogue, role matrix, SoD, isolation.
// Returns: 200 { roles, capabilities, matrix: { role: [{capability_key, scope}] },
//   sod_rules, department_isolation }.
router.get('/', async (req, res, next) => {
  try {
    const [caps, perms, roleRows, sod, cfg] = await Promise.all([
      query(`SELECT key, resource, action, dept_scopable, description FROM capabilities ORDER BY resource, action, key`),
      query(`SELECT role, capability_key, scope FROM role_permissions ORDER BY role, capability_key`),
      query(`SELECT enumlabel AS role FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
             WHERE t.typname = 'user_role' ORDER BY e.enumsortorder`),
      query(`SELECT r.key, r.description, r.enabled, r.changed_at, r.change_reason, u.full_name AS changed_by_name
                 FROM sod_rules r LEFT JOIN users u ON u.id = r.changed_by
                ORDER BY r.key`),
      query(`SELECT department_isolation FROM org_config LIMIT 1`),
    ]);
    const matrix = {};
    for (const row of perms.rows) (matrix[row.role] ||= []).push({ capability_key: row.capability_key, scope: row.scope });
    res.json({
      roles: roleRows.rows.map((r) => r.role),
      capabilities: caps.rows,
      matrix,
      sod_rules: sod.rows,
      department_isolation: cfg.rows[0]?.department_isolation ?? false,
    });
  } catch (err) { next(err); }
});

// PUT /admin/rbac/role-permissions/:role — replace a role's grants.
// Body: { grants: [{ capability_key, scope }] }
// Returns: 200 { role, grants } (what was saved, including any admin floor
// put back). Errors: 400 no grants array, unknown capability, bad scope;
// 404 unknown role. Every grant is checked before anything is written.
router.put('/role-permissions/:role', validate({ body: schemas.grants }), async (req, res, next) => {
  try {
    const { role } = req.params;
    const grants = Array.isArray(req.body?.grants) ? req.body.grants : null;
    if (!grants) return res.status(400).json({ error: 'grants array is required.' });
    if (!(await isValidRole(role))) return res.status(404).json({ error: `Unknown role: ${role}` });

    // Validate every capability key + scope before writing anything.
    const { rows: capRows } = await query('SELECT key FROM capabilities');
    const validCaps = new Set(capRows.map((c) => c.key));
    for (const grant of grants) {
      if (!validCaps.has(grant.capability_key)) return res.status(400).json({ error: `Unknown capability: ${grant.capability_key}` });
      if (!SCOPES.has(grant.scope)) return res.status(400).json({ error: `Invalid scope for ${grant.capability_key}: ${grant.scope}` });
    }

    // Admin-floor: force-keep the non-removable capabilities for this role.
    const merged = new Map(grants.map((g) => [g.capability_key, g.scope]));
    for (const floorKey of ADMIN_FLOOR[role] ?? []) if (!merged.has(floorKey)) merged.set(floorKey, 'all_depts');

    // Only what changed is written, so the audit trigger (v190) records each
    // permission given, taken away or re-scoped, and nothing else, as the actor.
    await withActor(req.user.id, async (db) => {
      const { rows: current } = await db.query(
        'SELECT capability_key, scope FROM role_permissions WHERE role = $1 FOR UPDATE', [role]);
      // had = the role's grants as stored now (capability → scope).
      const had = new Map(current.map((r) => [r.capability_key, r.scope]));
      for (const heldKey of had.keys()) {
        if (!merged.has(heldKey)) await db.query('DELETE FROM role_permissions WHERE role = $1 AND capability_key = $2', [role, heldKey]);
      }
      for (const [capability_key, scope] of merged) {
        if (!had.has(capability_key)) {
          await db.query('INSERT INTO role_permissions (role, capability_key, scope) VALUES ($1, $2, $3)', [role, capability_key, scope]);
        } else if (had.get(capability_key) !== scope) {
          await db.query('UPDATE role_permissions SET scope = $3 WHERE role = $1 AND capability_key = $2', [role, capability_key, scope]);
        }
      }
    });

    await refreshFromDb(); // apply live
    res.json({ role, grants: [...merged.entries()].map(([capability_key, scope]) => ({ capability_key, scope })) });
  } catch (err) { next(err); }
});

// PATCH /admin/rbac/sod-rules/:key — switch a separation-of-duties rule on or off.
// Body: { enabled: boolean, reason }. A reason is required and the change is
// audited with it (H-22, 2026-11-24): switching a rule off removes a control,
// so it must never happen silently. Triggers read sod_rules live, so no
// resolver refresh.
// Returns: 200 the rule as stored. Errors: 400 enabled not boolean or no
// reason; 404 unknown rule key.
router.patch('/sod-rules/:key', validate({ body: schemas.sodRule }), async (req, res, next) => {
  const { enabled, reason } = req.body || {};
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean.' });
  if (!reason || !String(reason).trim()) {
    return res.status(400).json({ error: `Say why this rule is being switched ${enabled ? 'on' : 'off'}.` });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [before] } = await client.query('SELECT enabled FROM sod_rules WHERE key = $1 FOR UPDATE', [req.params.key]);
    if (!before) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: `Unknown separation of duties rule: ${req.params.key}` });
    }
    await client.query(
      `UPDATE sod_rules SET enabled = $1, changed_by = $2, changed_at = now(), change_reason = $3 WHERE key = $4`,
      [enabled, req.user.id, String(reason).trim(), req.params.key]);
    await client.query(
      `INSERT INTO audit_log (user_id, action, entity_type, entity_label, field_name, old_value, new_value, human_narrative)
       VALUES ($1, 'update', 'sod_rule', $2, 'enabled', $3, $4, $5)`,
      [req.user.id, req.params.key, before.enabled ? 'on' : 'off', enabled ? 'on' : 'off',
       `Separation of duties rule ${req.params.key} switched ${enabled ? 'on' : 'off'}. Reason: ${String(reason).trim()}`]);
    const { rows: [after] } = await client.query(
      `SELECT r.key, r.description, r.enabled, r.changed_at, r.change_reason, u.full_name AS changed_by_name
                 FROM sod_rules r LEFT JOIN users u ON u.id = r.changed_by
        WHERE r.key = $1`, [req.params.key]);
    await client.query('COMMIT');
    res.json(after);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

// PATCH /admin/rbac/department-isolation — flip the org-wide isolation switch.
// Body: { enabled: boolean }
// Returns: 200 { department_isolation }. Errors: 400 enabled not boolean.
// The v190 trigger audits the switch; no reason is asked for.
router.patch('/department-isolation', validate({ body: schemas.isolation }), async (req, res, next) => {
  try {
    const { enabled } = req.body;
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean.' });
    await withActor(req.user.id, (db) => db.query('UPDATE org_config SET department_isolation = $1', [enabled]));
    await refreshFromDb(); // apply live
    res.json({ department_isolation: enabled });
  } catch (err) { next(err); }
});

module.exports = router;
