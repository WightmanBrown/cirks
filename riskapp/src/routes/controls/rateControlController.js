'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

const { withActor } = require('../../db/pool');

// PATCH /controls/:id/rate — record how capable an attacker would have to be to
// get past an objective, organisation-wide, with the reason (v196): resists
// attacks up to 1 Minimal, 2 Intermediate, 3 Advanced, 4 Expert, 5 State-level;
// or 'supporting', for an objective that does not resist attacks itself.
//
// Guard: controls.write (default roles: admin, ciso, risk_analyst), in index.js.
// Writes controls.effectiveness / effectiveness_supporting / effectiveness_notes /
// rated_by / rated_at. The z_audit_resistance trigger (migration 0196) writes the audit_log row with
// the before and after, naming the caller because the write runs in withActor.
//
// Body: { effectiveness: 1–5 (a number or numeric string) or 'supporting',
//         effectiveness_notes: text, required }
// Responses:
//   200 { control: { id, effectiveness, effectiveness_supporting, effectiveness_notes, rated_at, status, rated_by_name } }
//   400 effectiveness neither a whole number 1–5 nor 'supporting', or no notes
//   404 no control with that id
async function rateControl(req, res, next) {
  const { id }                        = req.params;
  const { effectiveness, effectiveness_notes } = req.body;
  const actorId = req.user.id;

  const supporting = effectiveness === 'supporting';
  const score = supporting ? null : (/^[1-5]$/.test(String(effectiveness)) ? Number(effectiveness) : NaN);
  if (!supporting && Number.isNaN(score)) {
    return res.status(400).json({ error: "effectiveness must be a whole number 1–5 or 'supporting'." });
  }
  if (!effectiveness_notes || effectiveness_notes.trim() === '') {
    return res.status(400).json({ error: 'effectiveness_notes is required.' });
  }

  try {
    // The objective's status is derived (v_control_status, v124): rating an adopted
    // objective moves it from not_assessed to adopted with no write of its own.
    // withActor: the rating is audited by trigger, naming the person (v192).
    // The UPDATE also LEFT JOINs the objective's SoA entry (through the one-row
    // `(SELECT 1)` so a missing entry still matches) purely so RETURNING can say
    // the new status. It does not change soa_entries.
    const result = await withActor(actorId, (db) => db.query(
      `UPDATE controls c
          SET effectiveness       = $1,
              effectiveness_supporting = $5,
              effectiveness_notes = $2,
              rated_by            = $3,
              rated_at            = now(),
              updated_at          = now()
        FROM (SELECT 1) AS one
        LEFT JOIN soa_entries se ON se.control_id = $4
        WHERE c.id = $4
        RETURNING
          c.id, c.effectiveness, c.effectiveness_supporting, c.effectiveness_notes, c.rated_at,
          -- RETURNING sees the row before this statement's own write is visible to
          -- a view, so derive the status inline from the values just set.
          CASE WHEN se.control_id IS NULL THEN 'not_decided'
               WHEN NOT se.applicable     THEN 'not_applicable'
               ELSE 'adopted' END AS status,
          (SELECT full_name FROM users WHERE id = $3) AS rated_by_name`,
      [score, effectiveness_notes.trim(), actorId, id, supporting]
    ));

    if (result.rowCount === 0) {
      return res.status(404).json({ error: `Control ${id} not found.` });
    }

    res.json({ control: result.rows[0] });
  } catch (err) {
    next(err);
  }
}

module.exports = { rateControl };
