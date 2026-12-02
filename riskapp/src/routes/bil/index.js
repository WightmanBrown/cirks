'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// /api/v1/bil — impact tables: the scales an organisation rates its information
// assets against. ("BIL" = business impact level.) Each table describes, for
// levels 1–5, what harm looks like in one area (financial, legal...), with a
// general statement per level (impact_table_bil_levels) and a statement per
// level per dimension C, I, A (impact_table_cia_levels). Asset C/I/A ratings
// are derived from these (see ../assets/recomputeAssetCia.js).
//
// Routes:
//   GET    /bil/reference                        reference BIL categories for the org type
//   GET    /bil/impact-tables                    list
//   POST   /bil/impact-tables/starter            create the six starter tables
//   POST   /bil/impact-tables                    create one (blank levels)
//   GET    /bil/impact-tables/:id                one table with its levels
//   PUT    /bil/impact-tables/:id                rename / redescribe
//   PUT    /bil/impact-tables/:id/bil-levels     write general level statements
//   PUT    /bil/impact-tables/:id/cia-levels     write C/I/A level statements
//   DELETE /bil/impact-tables/:id                delete (and its ratings)
//   POST   /bil/impact-tables/:id/publish        publish (scale frozen from then)
//   POST   /bil/impact-tables/:id/unpublish      unpublish
//   PATCH  /bil/impact-tables/:id/mandatory      every asset must be rated on it
//   PATCH  /bil/impact-tables/:id/reputational   mark as a reputational table
//
// Access: bil.read to read (most roles); bil.write to edit (admin, ciso,
// risk_analyst, IAM own_dept); on top of that, hard-coded role checks below
// for organisation-scope tables and for publishing. The publish/unpublish
// routes use only those role lists — the bil.publish capability is not checked
// anywhere in this file. bil.mandatory: admin, ciso, siro. bil.reputational:
// admin, ciso.
//
// Tables: writes impact_tables, impact_table_bil_levels, impact_table_cia_levels;
// deleting a table also deletes its asset_impact_ratings (ON DELETE CASCADE).
// Every write runs with the actor set (withActor, or set_config in /starter),
// so the v192 audit triggers record who changed impact tables and levels.
//
// :id here is an INTEGER (impact_tables.id is a serial), unlike most CIRKS ids.
//
const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const { assertWriteScope } = require('../../auth/scoping');
const { query, pool, withActor } = require('../../db/pool');
const { STARTER_TABLES } = require('./starterTables');
const { recomputeAssetCia } = require('../assets/recomputeAssetCia');

const router = Router();
router.use(authenticate);

const canView   = requireCapability('bil.read');
const canEdit   = requireCapability('bil.write');

// IAM may only write to department-scope tables (not org-scope).
// Middleware for the /:id write routes. 404 if the table does not exist;
// 403 for an IAM on an organisation-scope table; otherwise carries on.
async function denyIAMOnOrgScope(req, res, next) {
  if (req.user.role !== 'information_asset_manager') return next();
  try {
    const { rows } = await query('SELECT scope FROM impact_tables WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    if (rows[0].scope === 'organisation')
      return res.status(403).json({ error: 'IAM role cannot modify organisation-scope tables' });
    next();
  } catch (err) { next(err); }
}

// Seat-based write: a dept-scoped role may only edit a DEPARTMENT-scope table
// belonging to its own department (org tables are already handled by
// denyIAMOnOrgScope, which must run first). No-op for global roles / isolation
// off. Mirrors assertWriteScope used elsewhere. assertWriteScope throws an
// error carrying status 403 (other department / no department) or 404, which
// the app's error handler sends.
async function seatScopeTable(req, res, next) {
  try {
    await assertWriteScope(req, { table: 'impact_tables', id: req.params.id });
    next();
  } catch (err) { next(err); }
}

// A PUBLISHED impact table's scale is frozen. Its level statements are what
// assets have been rated against, and — because statement-presence is what
// decides whether a dimension contributes at all — editing them silently
// changes the derived C/I/A of every asset rated against it. Publication is the
// point at which the scale becomes something other people depend on.
//
// This also closes a bypass of the publish rule: before it, an author blocked by
// the completeness check could publish a table stuffed with placeholder text and
// then edit the placeholders away. That is not hypothetical — it is how the
// availability-only table on the training instance got published.
//
// The escape hatch is POST /impact-tables/:id/unpublish: an explicit act by
// someone with publication authority, rather than a silent side effect.
async function requireUnpublished(req, res, next) {
  try {
    const { rows } = await query('SELECT published_at FROM impact_tables WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    if (rows[0].published_at)
      return res.status(409).json({
        error: 'This impact table is published and its scale is frozen. '
             + 'Unpublish it first if the levels genuinely need to change — '
             + 'assets rated against it will be re-derived.',
      });
    next();
  } catch (err) { next(err); }
}

// Who may publish or unpublish a table, by its scope: organisation tables —
// ciso, siro, admin; department tables — IAM, ciso, admin. This is the ONLY
// guard on those two routes (no requireCapability), so it does not follow
// admin edits to the permission matrix. 404 if the table does not exist.
async function requirePublishRoleForTable(req, res, next) {
  try {
    const { rows } = await query('SELECT scope FROM impact_tables WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const { scope } = rows[0];
    const allowed = scope === 'organisation'
      ? ['ciso', 'siro', 'admin']
      : ['information_asset_manager', 'ciso', 'admin'];
    if (!allowed.includes(req.user.role))
      return res.status(403).json({ error: `${scope} table publication requires role: ${allowed.join(' or ')}` });
    next();
  } catch (err) { next(err); }
}

// ── GET /bil/reference ────────────────────────────────────────────────────────
// The shipped reference business-impact categories for the organisation's type
// (org_config.org_type): [{ id, name, display_order, subcategories: [{ id, name,
// display_order, levels: [{ level, description }] }] }]. Read only; guidance
// for authors writing their own tables.

router.get('/reference', canView, async (req, res, next) => {
  try {
    const { rows: cats } = await query(
      `SELECT bc.id, bc.name, bc.display_order,
              json_agg(
                json_build_object(
                  'id',            bs.id,
                  'name',          bs.name,
                  'display_order', bs.display_order,
                  'levels',        (
                    SELECT json_agg(
                      json_build_object('level', r.level, 'description', r.description)
                      ORDER BY r.level
                    )
                    FROM bil_reference_levels r WHERE r.subcategory_id = bs.id
                  )
                )
                ORDER BY bs.display_order
              ) AS subcategories
       FROM bil_categories bc
       JOIN bil_subcategories bs ON bs.category_id = bc.id
       JOIN org_config oc ON bc.org_type = oc.org_type
       GROUP BY bc.id
       ORDER BY bc.display_order`
    );
    res.json(cats);
  } catch (err) { next(err); }
});

// ── GET /bil/impact-tables[?dept_id=:deptId] ─────────────────────────────────
// Which tables are listed:
//   ?dept_id given      — that department's tables plus every organisation table
//                         (any reader may ask for any department)
//   admin / ciso        — every table
//   anyone else         — organisation tables plus their own department's
// Ordered organisation tables first ('organisation' > 'department' in DESC),
// then by name. No levels; use GET /:id for those.

router.get('/impact-tables', canView, async (req, res, next) => {
  try {
    const BASE = `SELECT it.id, it.name, it.scope, it.department_id,
                         it.published_at, it.mandatory, it.is_reputational,
                         d.name AS department_name,
                         it.created_at, it.updated_at
                  FROM impact_tables it
                  LEFT JOIN departments d ON d.id = it.department_id`;

    let rows;
    if (req.query.dept_id) {
      ({ rows } = await query(
        `${BASE} WHERE it.department_id = $1 OR it.scope = 'organisation'
         ORDER BY it.scope DESC, it.name`,
        [req.query.dept_id]
      ));
    } else if (['admin', 'ciso'].includes(req.user.role)) {
      ({ rows } = await query(`${BASE} ORDER BY it.scope DESC, it.name`));
    } else {
      ({ rows } = await query(
        `${BASE} WHERE it.scope = 'organisation'
            OR it.department_id = (SELECT department_id FROM users WHERE id = $1)
         ORDER BY it.scope DESC, it.name`,
        [req.user.id]
      ));
    }
    res.json(rows);
  } catch (err) { next(err); }
});

// ── POST /bil/impact-tables/starter ──────────────────────────────────────────
// The CIRKS starter tables (starterTables.js): six organisation-wide areas of
// harm with their level wording, created UNPUBLISHED for the organisation to
// read, adapt and publish. Same rules as creating an organisation-scope table by
// hand. A table whose name is already used is left alone, so pressing it twice
// adds nothing. Body: { department_id? } — the owning department, defaulting to
// the creator's.
// Returns 201 { created: [{ id, name }], skipped: [names] }, or 200 when every
// table already existed. 403 unless ciso/siro/admin (and bil.write, which siro
// does not hold, so in practice ciso/admin). 400: no department to own them,
// or an unknown/malformed department_id.
// Uses its own pooled client and BEGIN/COMMIT (the older form of withActor).
router.post('/impact-tables/starter', canEdit, async (req, res, next) => {
  if (!['ciso', 'siro', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'only ciso, siro or admin can create organisation-scope tables' });
  }
  const client = await pool.connect();
  try {
    const dept = req.body?.department_id
      || (await client.query('SELECT department_id FROM users WHERE id=$1', [req.user.id])).rows[0]?.department_id;
    if (!dept) {
      return res.status(400).json({
        error: 'Choose the department that owns these tables — your account has no department.',
      });
    }
    await client.query('BEGIN');
    // set_config(..., true) = SET LOCAL: the actor id lasts until COMMIT, so
    // the audit triggers name this user (exactly what withActor does).
    await client.query("SELECT set_config('cirks.actor_id', $1::text, true)", [req.user.id]); // audit (v192)
    const created = []; const skipped = [];
    for (const starter of STARTER_TABLES) {
      const { rowCount } = await client.query('SELECT 1 FROM impact_tables WHERE lower(name) = lower($1)', [starter.name]);
      if (rowCount) { skipped.push(starter.name); continue; }
      const { rows: [row] } = await client.query(
        `INSERT INTO impact_tables (name, description, scope, department_id, created_by)
         VALUES ($1, $2, 'organisation', $3, $4) RETURNING id, name`,
        [starter.name, starter.description, dept, req.user.id]);
      // Level i+1 gets the same wording as its general statement and as its
      // C, I and A statements (the second INSERT writes three rows, one per
      // dimension, from the VALUES list).
      for (const [i, statement] of starter.levels.entries()) {
        await client.query(
          `INSERT INTO impact_table_bil_levels (impact_table_id, level, statement, updated_by) VALUES ($1, $2, $3, $4)`,
          [row.id, i + 1, statement, req.user.id]);
        await client.query(
          `INSERT INTO impact_table_cia_levels (impact_table_id, level, dimension, statement, updated_by)
           SELECT $1, $2, d, $3, $4 FROM (VALUES ('c'::CHAR(1)), ('i'::CHAR(1)), ('a'::CHAR(1))) dims(d)`,
          [row.id, i + 1, statement, req.user.id]);
      }
      created.push(row);
    }
    await client.query('COMMIT');
    res.status(created.length ? 201 : 200).json({ created, skipped });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    // 23503 = foreign key violation (no such department); 22P02 = not a UUID.
    if (err.code === '23503' || err.code === '22P02') return res.status(400).json({ error: 'Unknown department.' });
    next(err);
  } finally { client.release(); }
});

// ── POST /bil/impact-tables ───────────────────────────────────────────────────
// Body: { name, scope: 'organisation' | 'department' (both required),
// description?, department_id? }. Creates the table with 5 blank general
// levels and 15 blank C/I/A levels (5 levels x 3 dimensions) for the author to
// fill in. Returns 201 with the impact_tables row.
// 400: missing name/scope, bad scope, or no department. 403: organisation scope
// for anyone but ciso/siro/admin.
// department_id is not checked against the caller's department, so an IAM can
// create a department table for another department.

router.post('/impact-tables', canEdit, async (req, res, next) => {
  try {
    const { name, description, scope, department_id } = req.body;
    if (!name || !scope) return res.status(400).json({ error: 'name and scope are required' });
    if (!['organisation', 'department'].includes(scope))
      return res.status(400).json({ error: 'scope must be organisation or department' });
    if (scope === 'organisation' && !['ciso', 'siro', 'admin'].includes(req.user.role))
      return res.status(403).json({ error: 'only ciso, siro or admin can create organisation-scope tables' });

    // Every table has an owning department, at either scope (v102). `scope`
    // says how far the table reaches; department_id says who is accountable
    // for it. An organisation-scope table applies to everyone but is still
    // owned by someone — usually the CISO's department, which is where the
    // creator of an org-scope table sits, since only ciso/siro/admin may make
    // one. Falling back to the creator's own department keeps that true
    // without asking them to restate it.
    const dept = department_id
      || (await query('SELECT department_id FROM users WHERE id=$1', [req.user.id])).rows[0]?.department_id;

    if (!dept) {
      return res.status(400).json({
        error: scope === 'department'
          ? 'department_id required for department-scope tables'
          : 'department_id required — an organisation-scope table still needs an owning department, and your account has none',
      });
    }

    // withActor: one real transaction (BEGIN/COMMIT on the pool was none) and
    // the audit names the person (v192). The blank levels write no audit row.
    const rows = await withActor(req.user.id, async (db) => {
      const { rows: made } = await db.query(
        `INSERT INTO impact_tables (name, description, scope, department_id, created_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [name, description || null, scope, dept, req.user.id]
      );
      const tableId = made[0].id;
      await db.query(
        `INSERT INTO impact_table_bil_levels (impact_table_id, level)
         SELECT $1, s FROM generate_series(1, 5) s`,
        [tableId]
      );
      await db.query(
        `INSERT INTO impact_table_cia_levels (impact_table_id, level, dimension)
         SELECT $1, s, d
         FROM generate_series(1, 5) s
         CROSS JOIN (VALUES ('c'::CHAR(1)), ('i'::CHAR(1)), ('a'::CHAR(1))) dims(d)`,
        [tableId]
      );
      return made;
    });
    res.status(201).json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// ── GET /bil/impact-tables/:id ────────────────────────────────────────────────
// Returns the table row + department_name + rating_count (how many assets are
// rated against it), with bil_levels: [{ level, statement, updated_at }] and
// cia_levels: [{ level, dimension, statement, updated_at }]. 404 when missing.

router.get('/impact-tables/:id', canView, async (req, res, next) => {
  try {
    const { rows: tables } = await query(
      `SELECT it.*, d.name AS department_name,
              -- Ratings live on information ASSETS (v61 — services are never
              -- rated directly). Counting the retired service_impact_ratings
              -- here always reported 0.
              (SELECT COUNT(*)::int FROM asset_impact_ratings air WHERE air.impact_table_id = it.id) AS rating_count
       FROM impact_tables it LEFT JOIN departments d ON d.id = it.department_id
       WHERE it.id = $1`,
      [req.params.id]
    );
    if (!tables.length) return res.status(404).json({ error: 'Not found' });

    const { rows: bilLevels } = await query(
      `SELECT level, statement, updated_at
       FROM impact_table_bil_levels WHERE impact_table_id = $1 ORDER BY level`,
      [req.params.id]
    );

    const { rows: ciaLevels } = await query(
      `SELECT level, dimension, statement, updated_at
       FROM impact_table_cia_levels WHERE impact_table_id = $1 ORDER BY level, dimension`,
      [req.params.id]
    );

    res.json({ ...tables[0], bil_levels: bilLevels, cia_levels: ciaLevels });
  } catch (err) { next(err); }
});

// ── PUT /bil/impact-tables/:id ────────────────────────────────────────────────
// Body: { name (required), description? (left out = cleared) }. Allowed on a
// published table too: only the levels are frozen. Returns the updated row.

router.put('/impact-tables/:id', canEdit, denyIAMOnOrgScope, seatScopeTable, async (req, res, next) => {
  try {
    const { name, description } = req.body;
    if (!name) return res.status(400).json({ error: 'name is required' });
    const { rows } = await withActor(req.user.id, (db) => db.query(
      `UPDATE impact_tables SET name=$1, description=$2 WHERE id=$3 RETURNING *`,
      [name, description ?? null, req.params.id]
    ));
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ── PUT /bil/impact-tables/:id/bil-levels ─────────────────────────────────────
// Body: { levels: [{level, statement}] }
// Upserts each general level statement ('' or missing = NULL). Refused (409)
// when the table is published. Returns the table's five general levels.
// On the FIRST save that gives the table any wording, the statements are also
// copied into the C/I/A levels, but only into cells that are still blank — a
// convenience so the author need not type each one four times. Later saves
// leave the C/I/A statements alone.
// Not done here: re-deriving the assets rated against the table, although the
// first-save copy changes its C/I/A statements (PUT /cia-levels does re-derive).

router.put('/impact-tables/:id/bil-levels', canEdit, denyIAMOnOrgScope, seatScopeTable, requireUnpublished, async (req, res, next) => {
  try {
    const tableId = parseInt(req.params.id, 10);
    const { levels } = req.body;
    if (!Array.isArray(levels) || !levels.length)
      return res.status(400).json({ error: 'levels array is required' });
    // A missing level slips through this check (undefined < 1 is false) and is
    // then refused by the database's NOT NULL (500).
    if (levels.some((entry) => entry.level < 1 || entry.level > 5))
      return res.status(400).json({ error: 'each level must be between 1 and 5' });

    // Check before we write — if any BIL statement already exists this is an
    // edit, not first-time creation, so CIA propagation should be skipped.
    const { rows: priorBil } = await query(
      `SELECT 1 FROM impact_table_bil_levels
       WHERE impact_table_id = $1
         AND statement IS NOT NULL AND statement <> ''
       LIMIT 1`,
      [tableId]
    );
    const isFirstSave = priorBil.length === 0;

    // One real transaction (the pool BEGIN was none); each statement written is
    // audited with the person (v192).
    await withActor(req.user.id, async (db) => {
      for (const entry of levels) {
        await db.query(
          `INSERT INTO impact_table_bil_levels (impact_table_id, level, statement, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (impact_table_id, level)
           DO UPDATE SET statement  = EXCLUDED.statement,
                         updated_by = EXCLUDED.updated_by,
                         updated_at = now()`,
          [tableId, entry.level, entry.statement || null, req.user.id]
        );
      }

      if (isFirstSave) {
        // For every general level now worded, write that wording into its C, I
        // and A cells; the ON CONFLICT ... WHERE only overwrites a blank cell.
        await db.query(
          `INSERT INTO impact_table_cia_levels
             (impact_table_id, level, dimension, statement, updated_by, updated_at)
           SELECT $1, bl.level, d.dim, bl.statement, $2, now()
           FROM impact_table_bil_levels bl
           CROSS JOIN (VALUES ('c'::char), ('i'::char), ('a'::char)) d(dim)
           WHERE bl.impact_table_id = $1
             AND (bl.statement IS NOT NULL AND bl.statement <> '')
           ON CONFLICT (impact_table_id, level, dimension)
           DO UPDATE SET statement  = EXCLUDED.statement,
                         updated_by = EXCLUDED.updated_by,
                         updated_at = now()
           WHERE COALESCE(impact_table_cia_levels.statement, '') = ''`,
          [tableId, req.user.id]
        );
      }
    });

    const { rows } = await query(
      `SELECT level, statement, updated_at FROM impact_table_bil_levels
       WHERE impact_table_id = $1 ORDER BY level`,
      [tableId]
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// ── PUT /bil/impact-tables/:id/cia-levels ─────────────────────────────────────
// Body: { levels: [{level, dimension, statement}] }
// Upserts each C/I/A statement ('' or missing = NULL, which takes that
// dimension out of the scale at that level), then re-derives every asset rated
// against the table. Refused (409) when published. 400 for a level outside
// 1–5 or a dimension other than c, i, a. Returns all fifteen C/I/A cells.

router.put('/impact-tables/:id/cia-levels', canEdit, denyIAMOnOrgScope, seatScopeTable, requireUnpublished, async (req, res, next) => {
  try {
    const tableId = parseInt(req.params.id, 10);
    const { levels } = req.body;
    if (!Array.isArray(levels) || !levels.length)
      return res.status(400).json({ error: 'levels array is required' });
    if (levels.some((entry) => entry.level < 1 || entry.level > 5))
      return res.status(400).json({ error: 'each level must be between 1 and 5' });
    if (levels.some((entry) => !['c', 'i', 'a'].includes(entry.dimension)))
      return res.status(400).json({ error: 'each dimension must be c, i, or a' });

    // One real transaction with the person named (v192), the assets rated
    // against the table re-derived inside it.
    await withActor(req.user.id, async (db) => {
      for (const entry of levels) {
        await db.query(
          `INSERT INTO impact_table_cia_levels (impact_table_id, level, dimension, statement, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $5, now())
           ON CONFLICT (impact_table_id, level, dimension)
           DO UPDATE SET statement  = EXCLUDED.statement,
                         updated_by = EXCLUDED.updated_by,
                         updated_at = now()`,
          [tableId, entry.level, entry.dimension, entry.statement || null, req.user.id]
        );
      }

      // Re-derive every asset rated against this table. A dimension contributes
      // only when the table has a non-empty statement at the asset's rated level,
      // so adding or clearing a statement changes the asset's C/I/A — and, through
      // the system and risk triggers, everything downstream. Without this the
      // register keeps scores the table no longer justifies.
      const { rows: rated } = await db.query(
        'SELECT DISTINCT asset_id FROM asset_impact_ratings WHERE impact_table_id = $1',
        [tableId]
      );
      for (const ratedAsset of rated) await recomputeAssetCia(ratedAsset.asset_id, req.user.id, db);
    });

    const { rows } = await query(
      `SELECT level, dimension, statement, updated_at FROM impact_table_cia_levels
       WHERE impact_table_id = $1 ORDER BY level, dimension`,
      [tableId]
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// NOTE: `PUT /bil/impact-tables/:id/rows/:rowId/cia` used to live here. It wrote
// to `impact_row_cia_analysis` and `impact_table_custom_subcategories`, both of
// which v38 DROPPED — the table does not exist in any live database, so the
// route could only ever 500. Removed rather than repaired: the per-dimension
// applicability it modelled is now expressed by whether a CIA level statement
// is present at all (see the publish rule below and recomputeAssetCia).

// ── DELETE /bil/impact-tables/:id ─────────────────────────────────────────────
// Blocked if mandatory=true. Cascade removes bil_levels, cia_levels, ratings.
// Returns { deleted: true, ratings_removed: <count> }. 404 missing; 409 mandatory.
// Allowed on a published table. NOTE: the assets that were rated against it
// are NOT re-derived, so they keep a C/I/A that may have come from this table
// until something else recomputes them (compare PUT /cia-levels).

router.delete('/impact-tables/:id', canEdit, denyIAMOnOrgScope, seatScopeTable, async (req, res, next) => {
  try {
    const tableId = parseInt(req.params.id, 10);

    const { rows: tbl } = await query(
      'SELECT mandatory FROM impact_tables WHERE id=$1',
      [tableId]
    );
    if (!tbl.length) return res.status(404).json({ error: 'Not found' });
    if (tbl[0].mandatory)
      return res.status(409).json({ error: 'Cannot delete a mandatory table — remove mandatory status first.' });

    // Count the ratings this delete will cascade away BEFORE removing the table.
    // This counted service_impact_ratings, which has been empty since v61, so it
    // always answered 0 while real asset ratings were being destroyed silently.
    const { rows: ratingRows } = await query(
      'SELECT COUNT(*)::int AS count FROM asset_impact_ratings WHERE impact_table_id=$1',
      [tableId]
    );

    await withActor(req.user.id, (db) => db.query('DELETE FROM impact_tables WHERE id=$1', [tableId]));
    res.json({ deleted: true, ratings_removed: ratingRows[0].count });
  } catch (err) { next(err); }
});

// ── POST /bil/impact-tables/:id/publish ───────────────────────────────────────
// No body. Returns the updated row. Publishing an already-published table
// changes nothing (COALESCE keeps the first published_at/by) and still returns
// 200. 404 missing; 422 when the levels are not complete enough (below).
// The z_sod_impact_table_publish trigger may refuse it (separation of duties:
// the author publishing their own table), answered by the app's error handler.

router.post('/impact-tables/:id/publish', requirePublishRoleForTable, seatScopeTable, async (req, res, next) => {
  try {
    const tableId = parseInt(req.params.id, 10);

    const { rows: tbl } = await query(
      'SELECT id, published_at FROM impact_tables WHERE id=$1',
      [tableId]
    );
    if (!tbl.length) return res.status(404).json({ error: 'Not found' });

    // Publishable when every dimension the author has DESCRIBED is described
    // completely — all five levels — and at least one dimension is described.
    //
    // A blank dimension is not an omission, it is a statement: "this dimension
    // carries no impact for this subject area", which is common and correct
    // (availability-only for a supply table, confidentiality-only for a privacy
    // one). The model already reads it that way — recomputeAssetCia only lets a
    // dimension contribute to an asset's C/I/A when the table has a NON-EMPTY
    // statement at the rated level, so a blank dimension simply does not
    // participate and floors to 1. Ten of the seeded Misty Isles tables cover
    // one or two dimensions for exactly this reason.
    //
    // The rule this replaced demanded a statement in every one of the fifteen
    // rows that POST seeds, which forced authors to type "n/a" — the single
    // worst answer available, because "n/a" is a non-empty string and therefore
    // makes the dimension inherit the rated level. It silently INFLATED the
    // score of every asset rated against the table, which is the opposite of
    // what the author meant.
    //
    // A PARTIALLY described dimension is the real error, and the old rule could
    // not see it: with levels 1–3 written and 4–5 blank, an asset's score for
    // that dimension would depend on which level it happened to be rated at.
    const { rows: partial } = await query(
      `SELECT dimension,
              count(*) FILTER (WHERE btrim(COALESCE(statement, '')) <> '') AS filled
         FROM impact_table_cia_levels
        WHERE impact_table_id = $1
        GROUP BY dimension
       HAVING count(*) FILTER (WHERE btrim(COALESCE(statement, '')) <> '') NOT IN (0, 5)
        ORDER BY dimension`,
      [tableId]
    );
    if (partial.length)
      return res.status(422).json({
        error: 'Each dimension must be described at all five levels or left entirely blank. '
             + partial.map(dim => `${dim.dimension.toUpperCase()} has ${dim.filled} of 5`).join('; ')
             + '. Leave a dimension blank if it carries no impact here — do not write "n/a".',
        partial,
      });

    // How many dimensions have any wording at all; must be at least one.
    // (count(DISTINCT) is a bigint, returned by pg as a string.)
    const { rows: described } = await query(
      `SELECT count(DISTINCT dimension) AS n
         FROM impact_table_cia_levels
        WHERE impact_table_id = $1
          AND btrim(COALESCE(statement, '')) <> ''`,
      [tableId]
    );
    if (parseInt(described[0].n, 10) === 0)
      return res.status(422).json({
        error: 'At least one CIA dimension must be described before publishing.',
      });

    const { rows: updated } = await withActor(req.user.id, (db) => db.query(
      `UPDATE impact_tables
       SET published_at = COALESCE(published_at, now()),
           published_by = COALESCE(published_by, $2)
       WHERE id = $1 RETURNING *`,
      [tableId, req.user.id]
    ));
    res.json(updated[0]);
  } catch (err) { next(err); }
});

// ── POST /bil/impact-tables/:id/unpublish ─────────────────────────────────────
// The counterpart to publish, and the only way to edit a published table's
// scale. Deliberately an explicit act by someone with publication authority for
// that scope: unpublishing takes a scale others are rating against out of
// service.
//
// Refuses while the table is MANDATORY — the mandatory_requires_publish CHECK
// would reject the UPDATE anyway, and "clear mandatory first" is a clearer
// answer than a constraint violation.
// No body. Returns the updated row. 404 missing; 409 not published, or mandatory.
// The assets rated against it keep their ratings and C/I/A.

router.post('/impact-tables/:id/unpublish', requirePublishRoleForTable, seatScopeTable, async (req, res, next) => {
  try {
    const tableId = parseInt(req.params.id, 10);
    const { rows: tbl } = await query(
      'SELECT id, published_at, mandatory FROM impact_tables WHERE id=$1', [tableId]);
    if (!tbl.length) return res.status(404).json({ error: 'Not found' });
    if (!tbl[0].published_at)
      return res.status(409).json({ error: 'This impact table is not published.' });
    if (tbl[0].mandatory)
      return res.status(409).json({
        error: 'A mandatory impact table cannot be unpublished — clear its mandatory status first.',
      });

    const { rows } = await withActor(req.user.id, (db) => db.query(
      `UPDATE impact_tables
          SET published_at = NULL, published_by = NULL, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [tableId]));
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ── PATCH /bil/impact-tables/:id/mandatory ────────────────────────────────────
// Body: { mandatory: true|false }. A mandatory table is one every asset must be
// rated against (the rating-completeness findings count against it).
// Returns the updated row. 400: not a boolean, or not an organisation table;
// 404 missing; 422 making an unpublished table mandatory.

router.patch('/impact-tables/:id/mandatory', requireCapability('bil.mandatory'), async (req, res, next) => {
  try {
    const { mandatory } = req.body;
    if (typeof mandatory !== 'boolean')
      return res.status(400).json({ error: 'mandatory must be a boolean' });

    const tableId = parseInt(req.params.id, 10);

    const { rows: tbl } = await query(
      'SELECT id, scope, published_at, mandatory FROM impact_tables WHERE id=$1',
      [tableId]
    );
    if (!tbl.length) return res.status(404).json({ error: 'Not found' });
    if (tbl[0].scope !== 'organisation')
      return res.status(400).json({ error: 'Only organisation-scope tables can be made mandatory' });
    if (mandatory && !tbl[0].published_at)
      return res.status(422).json({ error: 'Table must be published before it can be made mandatory' });

    const { rows: updated } = await withActor(req.user.id, (db) => db.query(
      'UPDATE impact_tables SET mandatory=$1 WHERE id=$2 RETURNING *',
      [mandatory, tableId]
    ));

    // Marking a table mandatory used to broadcast a link row to every active
    // service (business_service_impact_tables, dropped in v99). Those links fed
    // no score — a service's C/I/A is MAX over its assets — so the broadcast
    // only inflated a list and drove a "without impact table" prompt that
    // changed nothing. Mandatory now means what it says on the table itself.

    res.json(updated[0]);
  } catch (err) {
    next(err);
  }
});

// ── PATCH /bil/impact-tables/:id/reputational ───────────────────────────────
// Whether the organisation counts this table as reputational (v172), so the IAO
// report can show the risks whose impact comes from information rated on it.
// The CISO's or admin's (bil.reputational); never inferred from the name; audited.
router.patch('/impact-tables/:id/reputational', requireCapability('bil.reputational'), async (req, res, next) => {
  try {
    const { is_reputational } = req.body || {};
    if (typeof is_reputational !== 'boolean')
      return res.status(400).json({ error: 'is_reputational must be true or false' });
    const tableId = parseInt(req.params.id, 10);
    // Audited by trigger with the person (v192), as every impact-table change.
    const { rows: [updatedTable] } = await withActor(req.user.id, (db) => db.query(
      `UPDATE impact_tables SET is_reputational = $1 WHERE id = $2
       RETURNING id, name, is_reputational`, [is_reputational, tableId]));
    if (!updatedTable) return res.status(404).json({ error: 'Not found' });
    res.json(updatedTable);
  } catch (err) { next(err); }
});

module.exports = router;
