'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

const { query } = require('../../db/pool');

// The control side of the control ↔ threat catalogue (control_threats): which
// threats an objective counters. A risk's mitigating controls are
// system_controls ∩ control_threats, so adding or removing a link here changes
// which controls count on every risk for that threat, on every system.
// (The threat side of the same table is POST/DELETE /threats/:id/controls.)
//
// Guard: controls.write (default roles: admin, ciso, risk_analyst), in index.js.
//
// Triggers on control_threats:
//   - trg_control_threats_recompute (0092) recomputes the probability of the
//     risks for that threat, on insert and delete;
//   - z_withdraw_items_on_threat_unlink (0121), on delete, writes an audit_log
//     row and withdraws open work items planned for the control against that
//     threat. Neither handler here uses withActor, so that audit row and the
//     withdrawal are recorded as "unattributed".
// Linking writes no audit row at all.

// POST /controls/:id/threats — body { threat_id (required), notes? }.
// Responses:
//   201 the new link: { id (the link id), notes, threat_id, threat_name, threat_category, threat_source }
//   400 no threat_id
//   409 the threat is already linked to this control (unique violation 23505)
// A threat_id or control id that does not exist fails the foreign key and
// comes back as a 500.
async function linkControlThreat(req, res, next) {
  const { id: controlId } = req.params;
  const { threat_id, notes } = req.body;

  if (!threat_id) return res.status(400).json({ error: 'threat_id is required.' });

  try {
    await query(
      `INSERT INTO control_threats (control_id, threat_id, notes, created_by)
       VALUES ($1, $2, $3, $4)`,
      [controlId, threat_id, notes || null, req.user.id]
    );

    // Read the link back with the threat's name and category for the page.
    const { rows } = await query(
      `SELECT
         ct.id,
         ct.notes,
         t.id           AS threat_id,
         t.name         AS threat_name,
         t.threat_category,
         t.source       AS threat_source
       FROM control_threats ct
       JOIN threats t ON t.id = ct.threat_id
       WHERE ct.control_id = $1 AND ct.threat_id = $2`,
      [controlId, threat_id]
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'This threat is already linked to the control.' });
    next(err);
  }
}

// DELETE /controls/:id/threats/:threatLinkId — :threatLinkId is the
// control_threats row id (not the threat id). The control id must match too,
// so a link cannot be removed through another control's URL.
// Responses: 204 removed; 404 no such link on this control.
async function unlinkControlThreat(req, res, next) {
  const { id: controlId, threatLinkId } = req.params;

  try {
    const { rowCount } = await query(
      `DELETE FROM control_threats WHERE id = $1 AND control_id = $2`,
      [threatLinkId, controlId]
    );
    if (rowCount === 0) return res.status(404).json({ error: 'Threat linkage not found.' });
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}

module.exports = { linkControlThreat, unlinkControlThreat };
