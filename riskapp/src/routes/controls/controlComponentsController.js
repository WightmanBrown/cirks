'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The components (PPITF parts: people, process, information, technology,
// facility) linked to one control objective — the catalogue list of what can
// deliver it. Routes:
//   GET    /controls/:id/components                       list them
//   POST   /controls/:id/components                       link an existing one, or create and link
//   PATCH  /controls/:controlId/components/:componentId   edit the component and its role here
//   DELETE /controls/:controlId/components/:componentId   unlink (the component itself stays)
//
// Guards (index.js): GET controls.read; the rest controls.write (default roles:
// admin, ciso, risk_analyst).
// Tables: control_components (the shared component library — one row per
// component, used by every control, system and solution that names it) and
// control_component_links (control ↔ component, with this control's `role`).
// No audit_log rows are written here and nothing runs under withActor.
//
// Triggers that can fire:
//   - trg_control_group_link_recompute (0128) on link/unlink: when the control
//     is delivered "for a group" and the component is a people group, the
//     control's reach changes, so its risks' probabilities are recomputed;
//   - trg_link_no_guideline (0139) refuses to link a guideline document, which
//     is advisory and cannot deliver a control (caught below as 409).

const { query } = require('../../db/pool');

// The component_type values (PPITF) and the library-wide component status values.
const VALID_TYPES    = new Set(['people', 'process', 'information', 'technology', 'facility']);
const VALID_STATUSES = new Set(['operational', 'degraded', 'planned', 'decommissioned', 'unknown']);

// GET /controls/:id/components
// Returns 200 { components: [...] } — each component's library fields plus
// `role` (what it does for this control), ordered by type then name.
// 404 when the control does not exist.
async function getControlComponents(req, res, next) {
  const { id } = req.params;

  try {
    const controlCheck = await query(
      `SELECT id FROM controls WHERE id = $1`,
      [id]
    );
    if (controlCheck.rows.length === 0) {
      return res.status(404).json({ error: `Control ${id} not found.` });
    }

    // A Promise.all around a single query: it behaves exactly like a plain await.
    const [componentsResult] = await Promise.all([
      query(
        `SELECT
           cc.id,
           cc.component_type,
           cc.name,
           cc.status,
           cc.description,
           cc.notes,
           cc.last_verified_at,
           ccl.role,
           cc.created_at,
           cc.updated_at
         FROM control_component_links ccl
         JOIN control_components cc ON cc.id = ccl.component_id
         WHERE ccl.control_id = $1
         ORDER BY cc.component_type, cc.name`,
        [id]
      ),
    ]);

    res.json({
      components:    componentsResult.rows,
    });
  } catch (err) {
    next(err);
  }
}

// POST /controls/:id/components
// Body may contain either:
//   existing_component_id — link an existing component (no creation)
//   name + component_type + ... — create a new component and link it
// Optional either way: role (this control's use of it). For a new component
// also description, notes, status (default 'unknown').
// Responses:
//   201 { component: { ...library fields, role } }
//   400 a new component with no name, or a bad component_type or status;
//       or a published document with no review date (v141 check constraint)
//   404 the control, or the existing component, does not exist
//   409 the component is already linked, or it is a guideline (v139 trigger)
// The create path is two separate statements, not a transaction: if the link
// insert fails, the new component is left in the library unlinked.
async function createControlComponent(req, res, next) {
  const { id: controlId } = req.params;
  const {
    existing_component_id,
    name,
    component_type,
    status      = 'unknown',
    description,
    notes,
    role,
  } = req.body;

  try {
    const controlCheck = await query(
      `SELECT id FROM controls WHERE id = $1`,
      [controlId]
    );
    if (controlCheck.rows.length === 0) {
      return res.status(404).json({ error: `Control ${controlId} not found.` });
    }

    // ── Link existing ────────────────────────────────────────────────────────
    if (existing_component_id) {
      const compCheck = await query(
        `SELECT id, component_type, name, status, description, notes, created_at, updated_at
         FROM control_components WHERE id = $1`,
        [existing_component_id]
      );
      if (compCheck.rows.length === 0) {
        return res.status(404).json({ error: `Component ${existing_component_id} not found.` });
      }

      const linkCheck = await query(
        `SELECT 1 FROM control_component_links WHERE control_id = $1 AND component_id = $2`,
        [controlId, existing_component_id]
      );
      if (linkCheck.rows.length > 0) {
        return res.status(409).json({ error: 'This component is already linked to this control.' });
      }

      await query(
        `INSERT INTO control_component_links (control_id, component_id, role, created_by)
         VALUES ($1, $2, $3, $4)`,
        [controlId, existing_component_id, role?.trim() || null, req.user.id]
      );

      return res.status(201).json({
        component: { ...compCheck.rows[0], role: role?.trim() || null },
      });
    }

    // ── Create new + link ────────────────────────────────────────────────────
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'name is required.' });
    }
    if (!component_type || !VALID_TYPES.has(component_type)) {
      return res.status(400).json({
        error: `component_type must be one of: ${[...VALID_TYPES].join(', ')}.`,
      });
    }
    if (!VALID_STATUSES.has(status)) {
      return res.status(400).json({
        error: `status must be one of: ${[...VALID_STATUSES].join(', ')}.`,
      });
    }

    const compResult = await query(
      `INSERT INTO control_components
         (component_type, name, description, notes, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, component_type, name, status, description, notes, created_at, updated_at`,
      [
        component_type,
        name.trim(),
        description?.trim() || null,
        notes?.trim() || null,
        status,
        req.user.id,
      ]
    );
    const component = compResult.rows[0];

    await query(
      `INSERT INTO control_component_links (control_id, component_id, role, created_by)
       VALUES ($1, $2, $3, $4)`,
      [controlId, component.id, role?.trim() || null, req.user.id]
    );

    res.status(201).json({ component: { ...component, role: role?.trim() || null } });
  } catch (err) {
    // v139: a guideline is advisory and cannot deliver a control.
    if (err.hint === 'guideline_no_control') return res.status(409).json({ error: err.message });
    // v141: a new document cannot be created already Published without a review date.
    if (err?.code === '23514' && err?.constraint === 'chk_published_document_has_review_date') {
      return res.status(400).json({ error: 'A published policy or document must have a review date — create it unpublished, then publish it with its date.' });
    }
    next(err);
  }
}

// PATCH /controls/:controlId/components/:componentId
// Body (all optional): name, status, description, notes — these change the
// LIBRARY component, so the change shows everywhere the component is used, not
// only on this control; role — changes only this control's link.
// Responses:
//   200 { component: { id, component_type, name, status, description, notes, updated_at, role } }
//   400 a blank name or an unknown status
//   404 the component is not linked to this control
async function updateControlComponent(req, res, next) {
  const { controlId, componentId } = req.params;
  const {
    name,
    status,
    description,
    notes,
    role,
  } = req.body;

  if (name !== undefined && !name.trim()) {
    return res.status(400).json({ error: 'name cannot be empty.' });
  }
  if (status !== undefined && !VALID_STATUSES.has(status)) {
    return res.status(400).json({
      error: `status must be one of: ${[...VALID_STATUSES].join(', ')}.`,
    });
  }

  try {
    const linkCheck = await query(
      `SELECT 1 FROM control_component_links WHERE control_id = $1 AND component_id = $2`,
      [controlId, componentId]
    );
    if (linkCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Component not found on this control.' });
    }

    // The component update and the role update run in parallel, on separate
    // pooled connections (not one transaction).
    // COALESCE($n, column) keeps the current value when the parameter is null.
    // So description or notes sent as "" or null are turned into null and then
    // KEEP their old value: they cannot be cleared through this route.
    const [compResult] = await Promise.all([
      query(
        `UPDATE control_components
         SET
           name        = COALESCE($2, name),
           status      = COALESCE($3, status),
           description = COALESCE($4, description),
           notes       = COALESCE($5, notes),
           updated_at  = NOW()
         WHERE id = $1
         RETURNING id, component_type, name, status, description, notes, updated_at`,
        [
          componentId,
          name?.trim() ?? null,
          status ?? null,
          description !== undefined ? (description?.trim() || null) : undefined,
          notes !== undefined ? (notes?.trim() || null) : undefined,
        ]
      ),
      role !== undefined
        ? query(
            `UPDATE control_component_links SET role = $3 WHERE control_id = $1 AND component_id = $2`,
            [controlId, componentId, role?.trim() || null]
          )
        : Promise.resolve(),
    ]);

    // The role to return: the one just set, or else the one already stored.
    const updatedRole = role !== undefined
      ? role?.trim() || null
      : (await query(
          `SELECT role FROM control_component_links WHERE control_id = $1 AND component_id = $2`,
          [controlId, componentId]
        )).rows[0]?.role;

    res.json({ component: { ...compResult.rows[0], role: updatedRole } });
  } catch (err) {
    next(err);
  }
}

// DELETE /controls/:controlId/components/:componentId
// Removes only the link; the component stays in the library and on any system.
// Responses: 204 unlinked; 404 it was not linked to this control.
async function unlinkControlComponent(req, res, next) {
  const { controlId, componentId } = req.params;

  try {
    const result = await query(
      `DELETE FROM control_component_links
       WHERE control_id = $1 AND component_id = $2`,
      [controlId, componentId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Component not found on this control.' });
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getControlComponents,
  createControlComponent,
  updateControlComponent,
  unlinkControlComponent,
};
