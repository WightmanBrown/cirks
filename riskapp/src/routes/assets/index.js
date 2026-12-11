'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// /api/v1/assets — information assets: the kinds of information an organisation
// holds (e.g. "patient records"), each owned by a department and rated for
// impact. Their C/I/A ratings feed the systems that hold them and every risk on
// those systems.
//
// Routes:
//   GET    /assets                              list (dept-scoped for IAM/IAO; ?mine=1)
//   POST   /assets                              create
//   GET    /assets/:id                          one asset, with services, ratings, risks
//   PUT    /assets/:id                          edit (full replace of the editable fields)
//   PUT    /assets/:id/rate                     save impact-table ratings, re-derive C/I/A
//   DELETE /assets/:id                          deactivate (soft delete)
//   GET    /assets/:id/suggested-impact-tables  tables its neighbours are rated against
//   POST   /assets/:id/impact-tables            link tables, unrated
//   DELETE /assets/:id/impact-tables/:tid       unlink a table that has no rating yet
//
// Capabilities: assets.read (most roles; IAM/IAO own_dept), assets.write
// (admin, ciso, IAM own_dept, security_consultant during setup), assets.rate
// (IAO own_dept, v198: rating and the impact-table links only; assets.write
// covers them too), assets.delete (admin, ciso).
//
// Tables: writes information_assets and asset_impact_ratings. Reads departments,
// users, system_assets, systems, business_service_systems, business_services,
// risks, threats, impact_tables and their level tables, v_asset_rating_findings,
// security_actions, exceptions.
//
// Department scoping: the list is filtered for IAM/IAO when isolation is on.
// PUT /:id, PUT /:id/rate, DELETE /:id and the impact-table link routes call
// assertWriteScope (the asset must be in the caller's department). POST / and
// GET /:id do NOT check the department — see the notes on each.
//
// Triggers: changing C/I/A (through recomputeAssetCia) re-derives the impact
// of the systems and services that hold the asset, and so the risk scores;
// changing is_active re-derives the services' impact. Writes wrapped in withActor are attributed in the audit triggers
// (accountability changes v106, ratings v192); DELETE /:id is not wrapped.
//
const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const { requireCapability, can, isDepartmentIsolationEnabled } = require('../../auth/permissions');
const { assertWriteScope } = require('../../auth/scoping');
const { query, withActor }    = require('../../db/pool');
const { departmentIao, departmentIam } = require('../../lib/departmentRoles');

const router = Router();
router.use(authenticate);

// information_asset_owner can read their own dept's assets (DEPT_SCOPED filters automatically).
const canView   = requireCapability('assets.read');
const canCreate = requireCapability('assets.write');
const canAdmin  = requireCapability('assets.delete');
// Rating an asset, and choosing the impact tables it is rated against: anyone
// who may edit assets, or who holds assets.rate (v198: the Information Asset
// Owner, for their own department's information — "owners rate their
// information"). The department wall is assertWriteScope in each route.
function canRate(req, res, next) {
  if (!req.user || !req.user.role) return res.status(401).json({ error: 'Authentication required' });
  if (can(req.user.role, 'assets.write').allowed || can(req.user.role, 'assets.rate').allowed) return next();
  return res.status(403).json({ error: 'Missing capability: assets.rate' });
}

// Roles whose list is limited to their own department when isolation is on.
const DEPT_SCOPED = new Set(['information_asset_manager', 'information_asset_owner']);

// ── helpers ────────────────────────────────────────────────────────────────

// Shared with routes/bil, which must recompute when an impact table's level
// statements change. See recomputeAssetCia.js.
const { recomputeAssetCia } = require('./recomputeAssetCia');


// ── GET /assets ─────────────────────────────────────────────────────────────
// Query: ?mine=1 (or true) — only the caller's department's assets (plus shared).
// Returns an array of ACTIVE assets, ordered by department then name, each with
// owner/manager (stored assignment), the department's role-holders (iao_name,
// iam_name), service_count, rating completeness and max_risk_score.

router.get('/', canView, async (req, res, next) => {
  try {
    const { role, id: userId } = req.user;
    const params = [];
    let deptFilter = '';

    // `?mine=1` asks for the caller's OWN assets regardless of the isolation
    // flag. Isolation off means "you may SEE everything" (a permission), not
    // "everything is yours" (ownership), and the dashboard's "My Information
    // Assets" widget asks the second — it was getting 44 for an IAO whose
    // department owns 5. Same expression as the isolation branch, so "mine"
    // cannot come to mean two different things depending on the mode.
    const mineOnly = req.query.mine === '1' || req.query.mine === 'true';

    if (mineOnly || (isDepartmentIsolationEnabled() && DEPT_SCOPED.has(role))) {
      const { rows: userRows } = await query('SELECT department_id FROM users WHERE id = $1', [userId]);
      const deptId = userRows[0]?.department_id;
      // No department means you own nothing, which is not the same as all.
      if (!deptId) return res.json([]);
      // own dept OR shared — matches the systems list (v67) and the seat model.
      deptFilter = 'AND (ia.department_id = $1 OR ia.is_shared = TRUE)';
      params.push(deptId);
    }

    // max_risk_score rolls up the MAX active risk score (1–25) across every
    // system this asset is linked to; the frontend derives the band.
    const { rows } = await query(`
      SELECT
        ia.id, ia.name, ia.description,
        ia.confidentiality, ia.integrity, ia.availability,
        ia.rating_method, ia.is_active, ia.is_shared, ia.created_at,
        d.id   AS department_id,
        d.name AS department_name,
        u.id        AS owner_id,
        u.full_name AS owner_name,
        m.id        AS manager_id,
        m.full_name AS manager_name,
        -- Owner (IAO) / Manager (IAM) derived from the owning department,
        -- consistent with the systems + services list endpoints.
        (SELECT STRING_AGG(du.full_name, ', ' ORDER BY du.full_name)
           FROM users du WHERE du.department_id = ia.department_id
             AND du.role = 'information_asset_owner' AND du.is_active = TRUE) AS iao_name,
        (SELECT STRING_AGG(du.full_name, ', ' ORDER BY du.full_name)
           FROM users du WHERE du.department_id = ia.department_id
             AND du.role = 'information_asset_manager' AND du.is_active = TRUE) AS iam_name,
        -- The STORED assignment. iao_name/iam_name above are the department's
        -- role-holders, which is a different question: the list shows who is
        -- actually assigned and marks where that is not the role-holder.
        m.full_name AS managed_by_name,
        (SELECT dd.name FROM departments dd WHERE dd.id = u.department_id) AS owner_department_name,
        (SELECT dd.name FROM departments dd WHERE dd.id = m.department_id) AS manager_department_name,
        COUNT(DISTINCT bs_svc.id)::int AS service_count,
        -- Rating completeness. A mandatory impact table applies to EVERY asset
        -- (decision 2026-09-16, docs/reporting-requirements.md), so coverage is
        -- a count against a fixed denominator rather than anything per-asset.
        --
        -- This matters beyond tidiness: recomputeAssetCia takes MAX over
        -- whatever ratings exist, so a missing mandatory table can only
        -- UNDERSTATE the asset's CIA — and that flows into systems.impact_* and
        -- every risk score on the system. An asset rated against something must
        -- not read as simply "rated" when a mandatory table is absent.
        -- Rated means a LEVEL: linking a table writes a level-less row, which
        -- contributes nothing to impact, so it counts as nothing here either —
        -- the same rule as v_asset_rating_findings (v134).
        (SELECT COUNT(*) FROM impact_tables mt WHERE mt.mandatory)::int
                                                          AS mandatory_tables_total,
        (SELECT COUNT(*) FROM impact_tables mt
          WHERE mt.mandatory
            AND EXISTS (SELECT 1 FROM asset_impact_ratings air
                         WHERE air.asset_id = ia.id AND air.impact_table_id = mt.id
                           AND COALESCE(air.rated_level, air.c_level, air.i_level, air.a_level) IS NOT NULL))::int
                                                          AS mandatory_tables_rated,
        (SELECT COUNT(*) FROM asset_impact_ratings air WHERE air.asset_id = ia.id)::int
                                                          AS rated_tables_total,
        rl.max_risk_score
      FROM information_assets ia
      LEFT JOIN departments d ON d.id = ia.department_id
      LEFT JOIN users u ON u.id = ia.owner_user_id
      LEFT JOIN users m ON m.id = ia.managed_by_user_id
      -- v104: a service links SYSTEMS, so the services an asset supports are
      -- derived — those on the systems holding it, whose department matches.
      LEFT JOIN system_assets sa_svc ON sa_svc.asset_id = ia.id
      LEFT JOIN business_service_systems bss ON bss.system_id = sa_svc.system_id
      LEFT JOIN business_services bs_svc ON bs_svc.id = bss.service_id
                AND (ia.department_id = bs_svc.department_id OR ia.is_shared)
      -- rl: the highest active risk score on any system holding the asset.
      LEFT JOIN LATERAL (
        SELECT MAX(r.risk_score) AS max_risk_score
        FROM system_assets sa
        JOIN risks r ON r.system_id = sa.system_id AND r.is_active = TRUE
        WHERE sa.asset_id = ia.id
      ) rl ON TRUE
      WHERE ia.is_active = TRUE ${deptFilter}
      GROUP BY ia.id, d.id, d.name, u.id, u.full_name, m.id, m.full_name, rl.max_risk_score
      ORDER BY d.name, ia.name
    `, params);

    res.json(rows);
  } catch (err) { next(err); }
});

// ── POST /assets ─────────────────────────────────────────────────────────────
// Body: { name, department_id (both required), description?, owner_user_id?,
// managed_by_user_id?, rating_notes?, is_shared? }. Returns 201 { id }.
// 400 when name or department_id is missing.
// department_id is NOT checked against the caller's own department, so an IAM
// (whose assets.write is own_dept) can create an asset in another department.

router.post('/', canCreate, async (req, res, next) => {
  try {
    const {
      name, description, department_id,
      owner_user_id, managed_by_user_id, rating_notes, is_shared,
    } = req.body;
    if (!name?.trim())   return res.status(400).json({ error: 'name is required.' });
    if (!department_id)  return res.status(400).json({ error: 'department_id is required.' });

    // Owner (IAO) defaults to the department's Information Asset Owner — the
    // user holding that ROLE in the department, not `departments.owner_user_id`,
    // which is a denormalised copy that has already drifted (one department's
    // names a risk_analyst while its actual IAO is someone else). One helper for
    // systems and assets alike, so a third answer cannot appear.
    const ownerId = owner_user_id || await departmentIao(department_id);
    // Same rule as the owner, and the same bug it replaces: this used to fall
    // back to the creating user when they happened to be an IAM, so the manager
    // recorded who did the data entry rather than who manages the asset.
    const managerId = managed_by_user_id || await departmentIam(department_id);

    // C/I/A are derived from per-impact-table ratings (recomputeAssetCia), never
    // set directly on create. A new asset is unrated (NULL) until rated against
    // its impact tables.
    // withActor, not query('BEGIN') on the pool (which ran BEGIN and COMMIT on
    // whichever connections came free — no transaction at all): one real
    // transaction, and the accountability audit (v106) names the creator.
    const { rows } = await withActor(req.user.id, (db) => db.query(
      `INSERT INTO information_assets
         (name, description, department_id,
          owner_user_id, managed_by_user_id, rating_notes, is_shared)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        name.trim(), description || null, department_id,
        ownerId, managerId, rating_notes || null, is_shared === true,
      ]
    ));
    const assetId = rows[0].id;

      // service_ids on create removed in v104: a service is composed of
      // SYSTEMS, so an asset joins a service by being placed in one of its
      // systems. Nothing to link from here.

    res.status(201).json({ id: assetId });
  } catch (err) {
    next(err);
  }
});

// ── GET /assets/:id ──────────────────────────────────────────────────────────
// Returns one asset (active or not) with JSON arrays built in SQL:
//   linked_services — services reaching it through its systems, with the
//                     system ids each goes through
//   impact_ratings  — each linked impact table, its level statements and this
//                     asset's rating on it
//   risk_paths      — the worst active risk per (system, threat) on its systems
//   linked_systems  — every active system holding it
//   rating_finding / rating_action / rating_exception — the "ratings incomplete"
//                     finding, and the open action or active acceptance answering it
// 404 when not found. No department check: any role with assets.read can open
// any asset by id, even with isolation on.

router.get('/:id', canView, async (req, res, next) => {
  try {
    const { rows } = await query(`
      SELECT
        ia.id, ia.name, ia.description,
        ia.confidentiality, ia.integrity, ia.availability,
        ia.rating_method, ia.rating_notes, ia.is_active, ia.is_shared,
        ia.created_at, ia.updated_at,
        d.id   AS department_id,
        d.name AS department_name,
        u.id        AS owner_id,
        u.full_name AS owner_name,
        u.email     AS owner_email,
        m.id        AS manager_id,
        m.full_name AS manager_name,
        m.email     AS manager_email,
        rb.full_name AS rated_by_name,
        ia.rated_at,
        -- v104: derived via the systems holding this asset — a service touches
        -- it when one of its systems holds it and the asset is the service's
        -- department's (or shared). Each names the systems it reaches it
        -- through, for the Linked services picture (owner, 2026-11-19).
        COALESCE(
          (SELECT json_agg(ls ORDER BY ls.name)
             FROM (
               SELECT bs.id, bs.name, bs.department_id, dept2.name AS department_name,
                      bs.owner_department_id, od2.name AS owner_department_name,
                      bs.confidentiality, bs.integrity, bs.availability,
                      json_agg(DISTINCT sa_svc.system_id) AS system_ids
                 FROM system_assets sa_svc
                 JOIN business_service_systems bss ON bss.system_id = sa_svc.system_id
                 JOIN business_services bs ON bs.id = bss.service_id
                  AND (ia.department_id = bs.department_id OR ia.is_shared)
                 LEFT JOIN departments dept2 ON dept2.id = bs.department_id
                 LEFT JOIN departments od2 ON od2.id = bs.owner_department_id
                WHERE sa_svc.asset_id = ia.id
                GROUP BY bs.id, dept2.name, od2.name
             ) ls),
          '[]'
        ) AS linked_services,
        COALESCE(
          (SELECT json_agg(
            json_build_object(
              'id',          it.id,
              'name',        it.name,
              'scope',       it.scope,
              'mandatory',   it.mandatory,
              'department_name', itd.name,
              'description', it.description,
              'bil_levels',  (
                SELECT COALESCE(json_agg(
                  json_build_object('level', bl.level, 'statement', bl.statement)
                  ORDER BY bl.level), '[]')
                FROM impact_table_bil_levels bl WHERE bl.impact_table_id = it.id
              ),
              'cia_levels',  (
                SELECT COALESCE(json_agg(
                  json_build_object('level', cl.level, 'dimension', cl.dimension, 'statement', cl.statement)
                  ORDER BY cl.level), '[]')
                FROM impact_table_cia_levels cl WHERE cl.impact_table_id = it.id
              ),
              'rating', json_build_object(
                'level',     air.rated_level,
                'c_level',   air.c_level,
                'i_level',   air.i_level,
                'a_level',   air.a_level,
                'c_dropped', air.c_dropped,
                'i_dropped', air.i_dropped,
                'a_dropped', air.a_dropped
              )
            ) ORDER BY it.name
          )
          FROM asset_impact_ratings air
          JOIN impact_tables it ON it.id = air.impact_table_id
          LEFT JOIN departments itd ON itd.id = it.department_id
          WHERE air.asset_id = ia.id
          ),
          '[]'
        ) AS impact_ratings,
        -- Risks reaching this asset: the active risks on the systems it belongs
        -- to. Shape mirrors services' risk_paths (no asset dimension — it IS the
        -- asset); the frontend renders these grouped by system.
        COALESCE(
          (SELECT json_agg(rp ORDER BY rp.risk_score DESC NULLS LAST)
           FROM (
             SELECT DISTINCT ON (sys.id, r.threat_id)
                    r.id         AS risk_id,
                    r.risk_score AS risk_score,
                    sys.id       AS system_id,
                    sys.name     AS system_name,
                    sys.department_id AS system_department_id,
                    t.id         AS threat_id,
                    t.name       AS threat_name
             FROM system_assets sap
             JOIN systems sys ON sys.id = sap.system_id
             JOIN risks   r   ON r.system_id = sys.id AND r.is_active = TRUE
             JOIN threats t   ON t.id = r.threat_id
             WHERE sap.asset_id = ia.id
             ORDER BY sys.id, r.threat_id, r.risk_score DESC NULLS LAST
           ) rp
          ),
          '[]'
        ) AS risk_paths,
        -- Every system holding it, with or without risks, for the Risks tab's
        -- picture (owner, 2026-11-19): a system with no active risk still shows.
        COALESCE(
          (SELECT json_agg(json_build_object('id', sys.id, 'name', sys.name,
                    'department_id', sys.department_id, 'department_name', sd.name)
                  ORDER BY sys.name)
             FROM system_assets sap
             JOIN systems sys ON sys.id = sap.system_id AND sys.is_active
             LEFT JOIN departments sd ON sd.id = sys.department_id
            WHERE sap.asset_id = ia.id),
          '[]'
        ) AS linked_systems,
        -- The assurance finding on this asset, if it holds (v134), and the
        -- open action answering it — so the page offers to raise one only when
        -- there is none, and links to it when there is.
        (SELECT json_build_object('missing_table_names', f.missing_table_names,
                                  'missing_count', f.missing_count, 'band', f.band)
           FROM v_asset_rating_findings f WHERE f.asset_id = ia.id) AS rating_finding,
        (SELECT json_build_object('id', a.id, 'status', a.status, 'title', a.title)
           FROM security_actions a
          WHERE a.origin = 'rating_incomplete' AND a.subject_type = 'asset'
            AND a.subject_id = ia.id
            AND a.status NOT IN ('completed', 'cancelled', 'verified', 'rejected')) AS rating_action,
        -- ...or the acceptance of it (v136) — the other answer a finding can have.
        (SELECT json_build_object('id', e.id, 'expires_at', e.expires_at,
                                  'justification', e.justification, 'accepted_by_name', eu.full_name)
           FROM exceptions e LEFT JOIN users eu ON eu.id = e.accepted_by
          WHERE e.origin = 'rating_incomplete' AND e.subject_type = 'asset'
            AND e.subject_id = ia.id AND e.status = 'active') AS rating_exception
      FROM information_assets ia
      LEFT JOIN departments d ON d.id = ia.department_id
      LEFT JOIN users u ON u.id = ia.owner_user_id
      LEFT JOIN users m ON m.id = ia.managed_by_user_id
      LEFT JOIN users rb ON rb.id = ia.rated_by
      WHERE ia.id = $1
      GROUP BY ia.id, d.id, d.name, u.id, u.full_name, u.email, m.id, m.full_name, m.email, rb.full_name
    `, [req.params.id]);

    if (!rows.length) return res.status(404).json({ error: 'Asset not found.' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ── PUT /assets/:id ──────────────────────────────────────────────────────────
// Body: { name, department_id (both required), description, owner_user_id,
// managed_by_user_id, rating_notes, is_active?, is_shared? }.
// Text and owner fields are a full replace: one left out is cleared to NULL
// (unlike POST, owner/manager do not default to the department's IAO/IAM).
// Returns 204. 400 missing name/department_id; 403/404 from assertWriteScope
// (the asset must be in the caller's department); 404 not found.
// assertWriteScope checks the asset's CURRENT department only, so an IAM can
// move one of their assets into another department.

router.put('/:id', canCreate, async (req, res, next) => {
  try {
    await assertWriteScope(req, { table: 'information_assets', id: req.params.id });
    const {
      name, description, department_id,
      owner_user_id, managed_by_user_id, rating_notes, is_active, is_shared,
    } = req.body;
    if (!name?.trim())  return res.status(400).json({ error: 'name is required.' });
    if (!department_id) return res.status(400).json({ error: 'department_id is required.' });

    // C/I/A are derived from impact-table ratings (recomputeAssetCia) — the
    // edit form no longer sets them directly, so they are left untouched here.
    // Attributed, so the v106 audit trigger names who changed accountability.
    //
    // is_active and is_shared are both NOT NULL booleans, so COALESCE gives the
    // three-way behaviour a partial update needs: absent (undefined → NULL) keeps
    // the stored value, true and false are written as sent. is_active was
    // `is_active ?? true`, which silently REACTIVATED a deactivated asset for any
    // caller that did not send the field; is_shared was not writable at all, so
    // the flag could not be set from anywhere and the `OR ia.is_shared` branch in
    // the scoping and service-impact rules was unreachable.
    const { rowCount } = await withActor(req.user.id, (db) => db.query(
      `UPDATE information_assets SET
         name = $1, description = $2, department_id = $3,
         owner_user_id = $4, managed_by_user_id = $5, rating_notes = $6,
         is_active = COALESCE($7, is_active),
         is_shared = COALESCE($8, is_shared),
         updated_at = now()
       WHERE id = $9`,
      [
        name.trim(), description || null, department_id,
        owner_user_id || null, managed_by_user_id || null, rating_notes || null,
        is_active ?? null, is_shared ?? null,
        req.params.id,
      ]
    ));
    if (rowCount === 0) return res.status(404).json({ error: 'Asset not found.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

// ── PUT /assets/:id/rate ──────────────────────────────────────────────────────
// Body: { ratings: [{ impact_table_id, level (1–5), c_level?, i_level?, a_level?,
// c_dropped?, i_dropped?, a_dropped? }] }. Each rating is upserted (one row per
// asset + table), then the asset's C/I/A is re-derived. Tables not in the list
// keep their existing rating. Returns 204. 400 when ratings is not an array or
// a rating lacks a table id or a 1–5 level; 403/404 from assertWriteScope.

router.put('/:id/rate', canRate, async (req, res, next) => {
  try {
    await assertWriteScope(req, { table: 'information_assets', id: req.params.id });
    const { ratings } = req.body;
    if (!Array.isArray(ratings)) return res.status(400).json({ error: 'ratings array is required' });

    for (const rating of ratings) {
      if (!rating.impact_table_id || !rating.level || rating.level < 1 || rating.level > 5)
        return res.status(400).json({ error: 'each rating needs impact_table_id and level 1–5' });
    }

    // One real transaction (the pool BEGIN was none), the ratings audited with
    // the person (v192), and the derived C/I/A recomputed inside it.
    await withActor(req.user.id, async (db) => {
      for (const rating of ratings) {
        await db.query(
          `INSERT INTO asset_impact_ratings
             (asset_id, impact_table_id, rated_level,
              c_level, i_level, a_level,
              c_dropped, i_dropped, a_dropped, rated_by, rated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
           ON CONFLICT (asset_id, impact_table_id)
           DO UPDATE SET rated_level = EXCLUDED.rated_level,
                         c_level     = EXCLUDED.c_level,
                         i_level     = EXCLUDED.i_level,
                         a_level     = EXCLUDED.a_level,
                         c_dropped   = EXCLUDED.c_dropped,
                         i_dropped   = EXCLUDED.i_dropped,
                         a_dropped   = EXCLUDED.a_dropped,
                         rated_by    = EXCLUDED.rated_by,
                         rated_at    = now()`,
          [
            req.params.id, rating.impact_table_id, rating.level,
            rating.c_level ?? null, rating.i_level ?? null, rating.a_level ?? null,
            rating.c_dropped ?? false, rating.i_dropped ?? false, rating.a_dropped ?? false,
            req.user.id,
          ]
        );
      }

      await recomputeAssetCia(req.params.id, req.user.id, db);
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// ── DELETE /assets/:id ────────────────────────────────────────────────────────
// Soft delete: sets is_active = FALSE; the row and its ratings stay. The
// is_active change fires the service-impact trigger. Not wrapped in withActor,
// so any audit row a trigger writes has no actor. Returns 204; 403/404 from
// assertWriteScope; 404 not found. Deactivating twice still returns 204.

router.delete('/:id', canAdmin, async (req, res, next) => {
  try {
    await assertWriteScope(req, { table: 'information_assets', id: req.params.id });
    const { rowCount } = await query(
      `UPDATE information_assets SET is_active = FALSE, updated_at = now() WHERE id = $1`,
      [req.params.id]
    );
    if (rowCount === 0) return res.status(404).json({ error: 'Asset not found.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

// NOTE: POST /assets/:id/services and DELETE /assets/:id/services/:sid were
// removed in v104. A service is composed of SYSTEMS, so an asset reaches a
// service by being in one of that service's systems — the relationship is
// derived, not curated, and there is nothing to link from this side. Use
// POST /systems/:id/information-assets to place the asset, and
// POST /services/:id/systems to compose the service.

// ── GET /assets/:id/suggested-impact-tables ──────────────────────────────────
// Impact tables that OTHER assets on the same systems are linked to, and this
// asset is not. Returns an array of { id, name, scope, department_id,
// department_name, mandatory }; ORDER BY scope DESC puts 'organisation' before
// 'department'. An asset on no system gets an empty list.
router.get('/:id/suggested-impact-tables', canView, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT DISTINCT it.id, it.name, it.scope, it.department_id,
              d.name AS department_name, it.mandatory
           -- v104: a "sibling" is an asset sharing a SYSTEM with this one.
           -- Services no longer link assets, so sharing a service is itself
           -- derived from sharing a system; this removes the middle step and
           -- gives the same answer.
           FROM system_assets my
           JOIN system_assets sib
             ON sib.system_id = my.system_id AND sib.asset_id <> my.asset_id
         JOIN asset_impact_ratings air ON air.asset_id = sib.asset_id
         JOIN impact_tables it ON it.id = air.impact_table_id
         LEFT JOIN departments d ON d.id = it.department_id
        WHERE my.asset_id = $1
          AND NOT EXISTS (
            SELECT 1 FROM asset_impact_ratings a2
             WHERE a2.asset_id = $1 AND a2.impact_table_id = it.id
          )
        ORDER BY it.scope DESC, it.name`,
      [req.params.id]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── POST /assets/:id/impact-tables ───────────────────────────────────────────
// Link one or more impact tables to the asset (rated_level = NULL → "linked but
// unrated"). They then appear in the rating panel ready to be rated.
// Body: { table_ids: [uuid, ...] }. Already-linked tables are skipped.
// Returns 204; 400 when table_ids is missing or empty; 403/404 from
// assertWriteScope (the asset must be in a department-scoped caller's own
// department, since v198: before then linking had no department wall). An
// unknown table id fails the foreign key (500).

router.post('/:id/impact-tables', canRate, async (req, res, next) => {
  try {
    await assertWriteScope(req, { table: 'information_assets', id: req.params.id });
    const { table_ids } = req.body;
    if (!Array.isArray(table_ids) || !table_ids.length)
      return res.status(400).json({ error: 'table_ids array is required.' });

    await withActor(req.user.id, async (db) => {
        for (const tid of table_ids) {
          await db.query(
            `INSERT INTO asset_impact_ratings (asset_id, impact_table_id)
             VALUES ($1, $2) ON CONFLICT (asset_id, impact_table_id) DO NOTHING`,
            [req.params.id, tid]
          );
        }
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// ── DELETE /assets/:id/impact-tables/:tid ────────────────────────────────────
// Unlink an impact table from the asset. Only permitted while unrated, so a
// rating is never silently discarded.
// Returns 204. 409 when nothing was deleted, which also covers "that table was
// never linked" — that case is reported as "Table is rated" too. 403/404
// from assertWriteScope, as for linking (v198).

router.delete('/:id/impact-tables/:tid', canRate, async (req, res, next) => {
  try {
    await assertWriteScope(req, { table: 'information_assets', id: req.params.id });
    const { rowCount } = await query(
      `DELETE FROM asset_impact_ratings
        WHERE asset_id = $1 AND impact_table_id = $2 AND rated_level IS NULL`,
      [req.params.id, req.params.tid]
    );
    if (rowCount === 0)
      return res.status(409).json({ error: 'Table is rated — clear its rating before removing it.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
