'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Scopes (v126): named sets of systems in which a control objective can apply —
// e.g. the cardholder data environment. The whole organisation is not a scope row:
// it is the default, every active system.
//
// Reading: controls.read (anyone who can read the SoA can see where it applies).
// Drawing a scope — creating, renaming, deleting it, putting systems in or out —
// is a governance statement: scopes.manage (admin, ciso, siro).
// Saying which scopes an OBJECTIVE applies in is part of the SoA decision and
// lives on PATCH /soa/:id and POST /soa/decisions (controls.write).
//
// Routes:
//   GET    /scopes                       list, with counts
//   GET    /scopes/:id                   one scope, its systems and objectives
//   POST   /scopes                       create
//   PATCH  /scopes/:id                   rename / change description
//   DELETE /scopes/:id                   delete (refused while objectives use it)
//   POST   /scopes/:id/systems           add systems
//   DELETE /scopes/:id/systems/:systemId remove one system
//
// Tables: scopes, scope_systems (which systems are in which scope) — written;
// soa_entry_scopes (which objectives apply in which scope), soa_entries,
// controls, systems, departments, control_mappings, standard_controls,
// standards — read. Every write runs inside withActor (one transaction, actor
// set for triggers) and writes its own audit_log row (entity_type 'scope').
// Not department-scoped: scopes are organisation-wide.

const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const uuidParam    = require('../../middleware/uuidParam');
const { query, withActor } = require('../../db/pool');

const router = Router();
router.use(authenticate);
for (const [name, guard] of uuidParam('id', 'systemId')) router.param(name, guard);

const canRead   = requireCapability('controls.read');
const canManage = requireCapability('scopes.manage');

// Shape check for the system ids in POST /:id/systems (the :id params are
// checked by uuidParam above). Stops a bad id becoming a database cast error.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// If err is the unique-name violation on scopes (Postgres code 23505 on
// uq_scopes_name), return a friendly message for a 409; otherwise null.
function nameConflict(err, name) {
  if (err && err.code === '23505' && /uq_scopes_name/.test(err.constraint || err.message || '')) {
    return `A scope called "${name}" already exists.`;
  }
  return null;
}

// Write one audit_log row about a scope. db is the withActor client, so the row
// is part of the same transaction as the change it describes. extra carries
// an optional { field, old, new } for the before/after columns.
async function audit(db, userId, action, scopeId, label, narrative, extra = {}) {
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, field_name, old_value, new_value, human_narrative)
     VALUES ($1, $2, 'scope', $3, $4, $5, $6, $7, $8)`,
    [userId, action, scopeId, label, extra.field ?? null, extra.old ?? null, extra.new ?? null, narrative]
  );
}

// ── GET /scopes — every scope, with its counts, plus the organisation baseline ──
// Returns { scopes: [{ id, name, description, created_at, system_count,
// objective_count }], organisation_system_count }.
// system_count counts only ACTIVE systems in the scope; objective_count counts
// objectives scoped here whose SoA entry is marked applicable.
// organisation_system_count is the size of the implicit "whole organisation"
// scope: every active system.
router.get('/', canRead, async (req, res, next) => {
  try {
    const { rows } = await query(`
      SELECT sc.id, sc.name, sc.description, sc.created_at,
             (SELECT count(*)::int FROM scope_systems ss JOIN systems s ON s.id = ss.system_id AND s.is_active
               WHERE ss.scope_id = sc.id) AS system_count,
             (SELECT count(*)::int FROM soa_entry_scopes x JOIN soa_entries se ON se.control_id = x.control_id AND se.applicable
               WHERE x.scope_id = sc.id) AS objective_count
        FROM scopes sc
       ORDER BY lower(sc.name)`);
    const org = await query(`SELECT count(*)::int AS n FROM systems WHERE is_active`);
    res.json({ scopes: rows, organisation_system_count: org.rows[0].n });
  } catch (err) { next(err); }
});

// ── GET /scopes/:id — a scope, its systems and the objectives narrowed to it ────
// Returns { scope, systems, objectives }; 404 when the scope does not exist.
// systems includes inactive ones (is_active tells the page). For each objective,
// ref is the reference code from the first mapped standard (standards in their
// display order, then the clause order), falling back to the control's own
// reference_code when it is mapped to no standard.
router.get('/:id', canRead, async (req, res, next) => {
  try {
    const sc = await query(`SELECT id, name, description, created_at FROM scopes WHERE id = $1`, [req.params.id]);
    if (!sc.rows.length) return res.status(404).json({ error: 'Scope not found.' });
    const [systems, objectives] = await Promise.all([
      query(`
        SELECT s.id, s.name, s.is_active, d.name AS department_name, ss.added_at
          FROM scope_systems ss
          JOIN systems s ON s.id = ss.system_id
          LEFT JOIN departments d ON d.id = s.department_id
         WHERE ss.scope_id = $1
         ORDER BY lower(s.name)`, [req.params.id]),
      query(`
        SELECT c.id AS control_id, c.title,
               COALESCE((SELECT sc2.ref_code FROM control_mappings cm
                           JOIN standard_controls sc2 ON sc2.id = cm.standard_control_id
                           JOIN standards st ON st.id = sc2.standard_id
                          WHERE cm.control_id = c.id ORDER BY st.sort_index, sc2.sort_index LIMIT 1),
                        c.reference_code) AS ref
          FROM soa_entry_scopes x
          JOIN soa_entries se ON se.control_id = x.control_id AND se.applicable
          JOIN controls c ON c.id = x.control_id
         WHERE x.scope_id = $1
         ORDER BY ref NULLS LAST, c.title`, [req.params.id]),
    ]);
    res.json({ scope: sc.rows[0], systems: systems.rows, objectives: objectives.rows });
  } catch (err) { next(err); }
});

// ── POST /scopes — create ─────────────────────────────────────────────────────
// Body: { name (required, <= 200 chars), description? }. Returns 201 { scope }
// with zero counts. 400 for a missing/too-long name; 409 for a duplicate name.
router.post('/', canManage, async (req, res, next) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? (req.body.description.trim() || null) : null;
  if (!name) return res.status(400).json({ error: 'A scope needs a name.' });
  if (name.length > 200) return res.status(400).json({ error: 'The name must be 200 characters or fewer.' });
  try {
    const scope = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `INSERT INTO scopes (name, description, created_by) VALUES ($1, $2, $3)
         RETURNING id, name, description, created_at`, [name, description, req.user.id]);
      await audit(db, req.user.id, 'create', rows[0].id, name, `Scope "${name}" created`);
      return rows[0];
    });
    res.status(201).json({ scope: { ...scope, system_count: 0, objective_count: 0 } });
  } catch (err) {
    const conflict = nameConflict(err, name);
    if (conflict) return res.status(409).json({ error: conflict });
    next(err);
  }
});

// ── PATCH /scopes/:id — rename / redescribe ──────────────────────────────────
// Body: { name?, description? } — at least one. description: '' or null clears
// it; leaving it out keeps it. Returns { scope }. 400 for a blank/too-long name
// or an empty body; 404 unknown scope; 409 duplicate name. Only a rename is
// audited; a description change writes no audit row.
router.patch('/:id', canManage, async (req, res, next) => {
  const body = req.body || {};
  let name;
  if (body.name !== undefined) {
    name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return res.status(400).json({ error: 'A scope needs a name.' });
    if (name.length > 200) return res.status(400).json({ error: 'The name must be 200 characters or fewer.' });
  }
  // description: undefined = not sent (keep), null = clear, string = new text.
  const description = body.description === undefined ? undefined
    : (typeof body.description === 'string' ? (body.description.trim() || null) : null);
  if (name === undefined && description === undefined) return res.status(400).json({ error: 'Nothing to update.' });
  try {
    const scope = await withActor(req.user.id, async (db) => {
      const before = await db.query(`SELECT name, description FROM scopes WHERE id = $1`, [req.params.id]);
      if (!before.rows.length) return null;
      // $4 says whether a description was sent at all, so that "clear it" (NULL)
      // can be told apart from "leave it alone".
      const { rows } = await db.query(
        `UPDATE scopes SET name = COALESCE($2, name),
                           description = CASE WHEN $4 THEN $3 ELSE description END,
                           updated_at = now()
          WHERE id = $1 RETURNING id, name, description, created_at`,
        [req.params.id, name ?? null, description ?? null, description !== undefined]);
      if (name !== undefined && name !== before.rows[0].name) {
        await audit(db, req.user.id, 'update', req.params.id, name, `Scope renamed`,
          { field: 'name', old: before.rows[0].name, new: name });
      }
      return rows[0];
    });
    if (!scope) return res.status(404).json({ error: 'Scope not found.' });
    res.json({ scope });
  } catch (err) {
    const conflict = nameConflict(err, name);
    if (conflict) return res.status(409).json({ error: conflict });
    next(err);
  }
});

// ── DELETE /scopes/:id ───────────────────────────────────────────────────────
// Refused while any objective applies in it: deleting it would silently widen
// each of them to the whole organisation. The objectives are named in the reply.
// Returns { deleted: true }; 409 { error, objectives: [up to 6 titles] } while
// in use (any SoA entry, applicable or not); 404 unknown scope. The check runs
// before the transaction; if an objective were scoped in between, the
// ON DELETE RESTRICT foreign key on soa_entry_scopes would still refuse the
// delete (as a 500). Membership rows in scope_systems go with it (CASCADE).
router.delete('/:id', canManage, async (req, res, next) => {
  try {
    const used = await query(
      `SELECT c.title FROM soa_entry_scopes x JOIN controls c ON c.id = x.control_id
        WHERE x.scope_id = $1 ORDER BY c.title LIMIT 6`, [req.params.id]);
    if (used.rows.length) {
      return res.status(409).json({
        error: 'Objectives still apply in this scope. Move them to another scope, or to the whole organisation, first.',
        objectives: used.rows.map(row => row.title),
      });
    }
    const deleted = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(`DELETE FROM scopes WHERE id = $1 RETURNING name`, [req.params.id]);
      if (rows.length) await audit(db, req.user.id, 'delete', req.params.id, rows[0].name, `Scope "${rows[0].name}" deleted`);
      return rows[0];
    });
    if (!deleted) return res.status(404).json({ error: 'Scope not found.' });
    res.json({ deleted: true });
  } catch (err) { next(err); }
});

// ── POST /scopes/:id/systems — put systems in the scope ─────────────────────
// Body: { system_ids: [uuid, ...] }. Systems already in the scope are skipped
// (ON CONFLICT DO NOTHING) and only the newly added ones are audited. Inactive
// systems are accepted. Returns 201 { added: <number newly added> }. 400 for a
// bad list; 404 if the scope or ANY listed system does not exist (nothing is
// added then).
router.post('/:id/systems', canManage, async (req, res, next) => {
  const ids = req.body?.system_ids;
  if (!Array.isArray(ids) || !ids.length || ids.some(i => typeof i !== 'string' || !UUID_RE.test(i))) {
    return res.status(400).json({ error: 'system_ids must be a non-empty list of system ids.' });
  }
  const unique = [...new Set(ids)];   // the ids with duplicates removed
  try {
    // result is either { added } or { status, error } — the error form is
    // returned rather than thrown so the transaction still ends cleanly.
    const result = await withActor(req.user.id, async (db) => {
      const sc = await db.query(`SELECT name FROM scopes WHERE id = $1`, [req.params.id]);
      if (!sc.rows.length) return { status: 404, error: 'Scope not found.' };
      const found = await db.query(`SELECT id, name FROM systems WHERE id = ANY($1::uuid[])`, [unique]);
      if (found.rows.length !== unique.length) return { status: 404, error: 'One or more systems were not found.' };
      const { rows } = await db.query(
        `INSERT INTO scope_systems (scope_id, system_id, added_by)
         SELECT $1, id, $2 FROM unnest($3::uuid[]) AS id
         ON CONFLICT DO NOTHING RETURNING system_id`, [req.params.id, req.user.id, unique]);
      // names: system id -> system name, for the audit narrative.
      const names = new Map(found.rows.map(system => [system.id, system.name]));
      for (const added of rows) {
        await audit(db, req.user.id, 'create', req.params.id, sc.rows[0].name,
          `System "${names.get(added.system_id)}" added to scope "${sc.rows[0].name}"`, { field: 'system', new: added.system_id });
      }
      return { added: rows.length };
    });
    if (result.status) return res.status(result.status).json({ error: result.error });
    res.status(201).json(result);
  } catch (err) { next(err); }
});

// ── DELETE /scopes/:id/systems/:systemId — take a system out ────────────────
// The DELETE ... USING joins scopes and systems only to RETURN their names for
// the audit row. Returns { removed: true }; 404 when that system was not in
// that scope (or either does not exist).
router.delete('/:id/systems/:systemId', canManage, async (req, res, next) => {
  try {
    const removed = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `DELETE FROM scope_systems ss USING scopes sc, systems s
          WHERE ss.scope_id = $1 AND ss.system_id = $2 AND sc.id = ss.scope_id AND s.id = ss.system_id
          RETURNING sc.name AS scope_name, s.name AS system_name`, [req.params.id, req.params.systemId]);
      if (rows.length) {
        await audit(db, req.user.id, 'delete', req.params.id, rows[0].scope_name,
          `System "${rows[0].system_name}" removed from scope "${rows[0].scope_name}"`, { field: 'system', old: req.params.systemId });
      }
      return rows[0];
    });
    if (!removed) return res.status(404).json({ error: 'That system is not in this scope.' });
    res.json({ removed: true });
  } catch (err) { next(err); }
});

module.exports = router;
