'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// POST /governance/risks/:id/validate — the CISO accepts a risk as correctly
// identified ("validate") or sends it back to the analyst ("return").
// Guard: risks.validate (ciso).
//
// The work is done by two stored functions, which update risks
// (validation_status, validated_by/at, validation_notes) and write the
// audit_log row themselves: validate_risk(risk_id, reviewer_id) and
// return_risk(risk_id, notes, reviewer_id). The z_sod_risk_validate trigger on
// risks refuses validation by the person who identified the risk (separation
// of duties, when the 'risk.validate' rule is switched on); that refusal is
// turned into a proper response by the app's error handler (lib/sodRefusal),
// not here.

const { query } = require('../../db/pool');

// Turn the stored functions' RAISE EXCEPTION messages into HTTP answers.
// Matching is on the message text, so 'not found' also catches "actor ... not
// found" (the reviewer's own users row missing), which is then reported as
// "Risk not found". Returns null for anything else, which becomes a 500.
function mapDbError(err) {
  const msg = (err.message || '').toLowerCase();
  if (msg.includes('not found'))             return { status: 404, error: 'Risk not found.' };
  if (msg.includes('already validated'))     return { status: 409, error: 'Risk has already been validated.' };
  if (msg.includes('validation_notes mandatory')) return { status: 400, error: 'Notes are required for this action.' };
  return null;
}

// Params: :id (risk id). Body: { action: 'validate' | 'return', notes? }.
// notes are required, at least 10 characters after trimming, when returning;
// optional (and ignored) when validating.
// Returns 204 with no body. 400: bad/missing action or short notes;
// 404: no such risk; 409: already validated.
async function validateRisk(req, res, next) {
  try {
    const { id }            = req.params;
    const { action, notes } = req.body;
    const { id: userId }    = req.user;

    if (!action) {
      return res.status(400).json({ error: 'action is required.' });
    }

    if (!['validate', 'return'].includes(action)) {
      return res.status(400).json({ error: 'action is required and must be "validate" or "return".' });
    }

    const trimmedNotes = notes ? notes.trim() : null;

    if (action === 'return' && (!trimmedNotes || trimmedNotes.length < 10)) {
      return res.status(400).json({ error: 'notes are required when returning a risk (min 10 chars).' });
    }

    try {
      if (action === 'validate') {
        // validate_risk(risk_id, reviewer_id)
        await query(
          `SELECT validate_risk($1, $2)`,
          [id, userId]
        );
      } else {
        // return_risk(risk_id, notes, reviewer_id)
        await query(
          `SELECT return_risk($1, $2, $3)`,
          [id, trimmedNotes, userId]
        );
      }
    } catch (dbErr) {
      const mapped = mapDbError(dbErr);
      if (mapped) return res.status(mapped.status).json({ error: mapped.error });
      throw dbErr;
    }

    return res.status(204).send();
  } catch (err) {
    next(err);
  }
}

module.exports = { validateRisk };
