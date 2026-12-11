'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// /api/v1/departments — the organisation's departments: create, list, view one,
// edit, delete.
//
// Routes:
//   POST   /departments        create            (departments.write: admin, ciso)
//   GET    /departments        list with counts  (any signed-in user)
//   GET    /departments/:id    one department, its staff and what it holds (any signed-in user)
//   PATCH  /departments/:id    edit name/description (departments.write)
//   DELETE /departments/:id    delete, only when empty (departments.write)
//
// Tables: writes departments. Reads users, information_assets, systems,
// business_services, impact_tables, risks, supplier_relationships and the
// v_active_exceptions view for the counts.
//
// Reads are not department-scoped and have no capability guard: every role
// sees every department (the department pickers across the app need the list).
// Writes are not wrapped in withActor and no trigger audits the departments
// table, so only api_request_log records who changed a department.

const { Router }      = require('express');
const authenticate    = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const { query }       = require('../../db/pool');

const router = Router();
router.use(authenticate);

const canManage = requireCapability('departments.write');

// A department's owner is not typed in here (2026-12-09). It is whoever holds
// the Information Asset Owner role with this department on their account
// (lib/departmentRoles.js, v_department_risk_owner): that decides the risk
// owner and the default owner of new systems and assets. The old
// departments.owner_user_id, set by an "Owner" field on these routes, made no
// one the owner and drifted from the real one, so the field is refused with
// where to go instead. (db/import.js still fills the column; nothing reads it.)
const OWNER_REFUSED = 'A department\'s owner is whoever holds the Information Asset Owner role in it: '
  + 'give a person that role and this department on Account Management.';

// POST /departments — create a new department
// Body: { name (required), description? }. Blank strings are stored as NULL.
// Returns 201 with the new row. 400 when name is missing or blank, or when
// owner_user_id is sent (OWNER_REFUSED). A duplicate name breaks the UNIQUE constraint departments_name_key
// and reaches the error handler as a 500, not a friendly 409.
router.post('/', canManage, async (req, res, next) => {
  try {
    const { name, description } = req.body;
    if (req.body.owner_user_id !== undefined) return res.status(400).json({ error: OWNER_REFUSED });
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'name is required.' });
    }
    const { rows } = await query(
      `INSERT INTO departments (name, description)
       VALUES ($1, $2)
       RETURNING id, name, description`,
      [name.trim(), description?.trim() || null]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

// GET /departments — list with owner/manager staff + roll-up counts
// One row per department. iao_names / iam_names are comma-separated names of
// the ACTIVE users whose PRIMARY role (users.role) is information asset owner /
// manager in that department — someone holding the role only as an extra role
// (user_roles) is not listed. The counts are correlated sub-queries, one per
// column, run for each department; fine at tens of departments.
// impact_table_count counts only department-level tables (scope='department'),
// not the organisation-wide ones. active_risk_count follows the risk's SYSTEM's
// department, because risks have no department of their own.
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await query(`
      SELECT
        d.id,
        d.name,
        d.description,
        (SELECT STRING_AGG(u.full_name, ', ' ORDER BY u.full_name)
           FROM users u
          WHERE u.department_id = d.id
            AND u.role = 'information_asset_owner'
            AND u.is_active = TRUE
        ) AS iao_names,
        (SELECT STRING_AGG(u.full_name, ', ' ORDER BY u.full_name)
           FROM users u
          WHERE u.department_id = d.id
            AND u.role = 'information_asset_manager'
            AND u.is_active = TRUE
        ) AS iam_names,
        (SELECT COUNT(*)::int FROM information_assets ia WHERE ia.department_id = d.id) AS information_asset_count,
        (SELECT COUNT(*)::int FROM systems sy WHERE sy.department_id = d.id)            AS system_count,
        (SELECT COUNT(*)::int FROM business_services bs WHERE bs.department_id = d.id)  AS service_count,
        (SELECT COUNT(*)::int
           FROM impact_tables it
          WHERE it.department_id = d.id AND it.scope = 'department'
        ) AS impact_table_count,
        (SELECT COUNT(*)::int
           FROM risks r JOIN systems s ON s.id = r.system_id
          WHERE s.department_id = d.id AND r.is_active
        ) AS active_risk_count
      FROM departments d
      ORDER BY d.name
    `);
    res.json(rows);
  } catch (err) { next(err); }
});

// GET /departments/:id — full department summary (profile + staff + roll-ups)
// Returns the department row merged with the counts
// below, plus arrays staff, systems (with the highest active risk score on
// each), assets and services. Staff includes inactive users, listed after the
// active ones. 404 when no department has that id. A malformed id (not a UUID)
// is a database error and comes back as 500, not 404.
router.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const dept = await query(
      // owner_names: its Information Asset Owners, else the SIRO
      // (owner_is_siro_fallback), the same answer as everywhere else.
      `SELECT d.id, d.name, d.description,
              o.owner_names, COALESCE(o.is_siro_fallback, FALSE) AS owner_is_siro_fallback,
              d.created_at, d.updated_at
         FROM departments d
         LEFT JOIN v_department_risk_owner o ON o.department_id = d.id
        WHERE d.id = $1`,
      [id]
    );
    if (dept.rowCount === 0) return res.status(404).json({ error: 'Department not found.' });

    // Five independent reads, run in parallel.
    const [staff, counts, systems, assets, services] = await Promise.all([
      query(
        `SELECT id, full_name, email, role, is_active
           FROM users WHERE department_id = $1
          ORDER BY is_active DESC, role, full_name`, [id]),
      query(
        `SELECT
           (SELECT COUNT(*)::int FROM information_assets ia WHERE ia.department_id = $1) AS asset_count,
           (SELECT COUNT(*)::int FROM systems sy WHERE sy.department_id = $1)            AS system_count,
           (SELECT COUNT(*)::int FROM business_services bs WHERE bs.department_id = $1)  AS service_count,
           (SELECT COUNT(*)::int FROM impact_tables it WHERE it.department_id = $1 AND it.scope = 'department') AS impact_table_count,
           (SELECT COUNT(*)::int FROM users u WHERE u.department_id = $1 AND u.is_active) AS active_user_count,
           (SELECT COUNT(*)::int FROM risks r JOIN systems s ON s.id = r.system_id
             WHERE s.department_id = $1 AND r.is_active) AS active_risk_count,
           (SELECT COUNT(*)::int FROM v_active_exceptions e WHERE e.department_id = $1) AS active_exception_count`,
        [id]),
      query(
        `SELECT sy.id, sy.name, sy.is_shared,
                (SELECT MAX(r.risk_score) FROM risks r WHERE r.system_id = sy.id AND r.is_active) AS max_risk_score
           FROM systems sy WHERE sy.department_id = $1 ORDER BY sy.name`, [id]),
      query(
        `SELECT id, name, is_shared FROM information_assets WHERE department_id = $1 ORDER BY name`, [id]),
      query(
        `SELECT id, name, is_shared FROM business_services WHERE department_id = $1 ORDER BY name`, [id]),
    ]);

    res.json({
      ...dept.rows[0],
      ...counts.rows[0],
      staff:    staff.rows,
      systems:  systems.rows,
      assets:   assets.rows,
      services: services.rows,
    });
  } catch (err) { next(err); }
});

// PATCH /departments/:id — edit name / description
// Body: any of { name, description }; fields left out are kept; owner_user_id
// is refused (OWNER_REFUSED). Because COALESCE keeps the old value when given
// NULL, this route can change a description but cannot CLEAR one (sending null or '' leaves it as
// it was). 400 when name is sent blank; 404 when the department does not exist.
// Renaming to a name another department already has is a 500 (unique constraint).
router.patch('/:id', canManage, async (req, res, next) => {
  try {
    const { name, description } = req.body;
    if (req.body.owner_user_id !== undefined) return res.status(400).json({ error: OWNER_REFUSED });
    if (name !== undefined && !name.trim()) {
      return res.status(400).json({ error: 'name cannot be blank.' });
    }
    const { rows, rowCount } = await query(
      `UPDATE departments SET
         name          = COALESCE($1, name),
         description   = COALESCE($2, description),
         updated_at    = now()
       WHERE id = $3
       RETURNING id, name, description`,
      [name?.trim() ?? null, description?.trim() ?? null, req.params.id]
    );
    if (rowCount === 0) return res.status(404).json({ error: 'Department not found.' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// DELETE /departments/:id
// IN_USE_ONE: the singular word for each count below, used to build the 409
// message ("1 system", but "3 systems" — the plural is the key itself).
const IN_USE_ONE = {
  people: 'person', systems: 'system', assets: 'asset', services: 'service',
  impact_tables: 'impact table', supplier_relationships: 'supplier relationship',
};
// Refused while anything still belongs to the department. Some references
// would block the delete anyway, but people and impact tables would be cut
// loose silently (ON DELETE SET NULL), so every kind is checked here and named.
// Only ACTIVE people block the delete; inactive accounts in the department are
// left behind with their department cleared by the foreign key.
// Returns 204 when deleted; 409 { error, in_use: { people: 2, ... } } listing
// only the kinds that are non-zero; 404 when there was no such department.
router.delete('/:id', canManage, async (req, res, next) => {
  try {
    const { rows: [inUse] } = await query(
      `SELECT
         (SELECT COUNT(*)::int FROM users u WHERE u.department_id = $1 AND u.is_active)    AS people,
         (SELECT COUNT(*)::int FROM systems s WHERE s.department_id = $1)                  AS systems,
         (SELECT COUNT(*)::int FROM information_assets ia WHERE ia.department_id = $1)     AS assets,
         (SELECT COUNT(*)::int FROM business_services bs WHERE bs.department_id = $1)      AS services,
         (SELECT COUNT(*)::int FROM impact_tables it WHERE it.department_id = $1)          AS impact_tables,
         (SELECT COUNT(*)::int FROM supplier_relationships sr WHERE sr.department_id = $1) AS supplier_relationships`,
      [req.params.id]
    );
    // held: [[kind, count], ...] for every kind the department still has.
    const held = Object.entries(inUse || {}).filter(([, n]) => n > 0);
    if (held.length > 0) {
      const words = held.map(([k, n]) => `${n} ${n === 1 ? IN_USE_ONE[k] : k.replace('_', ' ')}`).join(', ');
      return res.status(409).json({
        error: `This department still has ${words}. Move or remove them first.`,
        in_use: Object.fromEntries(held),
      });
    }
    const { rowCount } = await query(
      `DELETE FROM departments WHERE id = $1`,
      [req.params.id]
    );
    if (rowCount === 0) return res.status(404).json({ error: 'Department not found.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
