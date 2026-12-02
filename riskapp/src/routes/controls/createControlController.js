'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

const { query } = require('../../db/pool');
const { normaliseReference, referenceConflict } = require('./referenceCode');

// The values of the control_type enum in the database.
const VALID_TYPES = new Set(['preventive', 'detective', 'corrective', 'deterrent']);

// POST /controls — create a control objective.
//
// Creates a CIRKS-native control. Standard mappings (ISO/CIS/NIST references) are
// attached separately via control_mappings — a native control belongs to no single
// framework.
//
// Guard: controls.write (default roles: admin, ciso, risk_analyst), in index.js.
// Writes one controls row. No audit_log row is written, and the insert is not
// under withActor.
//
// Body: { title (required), control_type (required, one of VALID_TYPES),
//         description?, reference_code? }
// Responses:
//   201 { control: { id, title, control_type, status, applicability, applies_in,
//                    reference_code, created_at } } — a new objective has no SoA
//       entry, so status and applicability are always 'not_decided'
//   400 no title, bad control_type, or a reference_code that is not text or too long
//   409 reference_code already used by another objective
// Unlike PATCH /controls/:id, the title is NOT checked for uniqueness here.
async function createControl(req, res, next) {
  const {
    title,
    description,
    control_type,
  } = req.body;
  // is_baseline was retired in v185: where an objective applies is the SoA's
  // decision. Sent by an older client, it is ignored.
  const ref = normaliseReference(req.body.reference_code);
  if (ref.error) return res.status(400).json({ error: ref.error });

  if (!title || !title.trim()) {
    return res.status(400).json({ error: 'title is required.' });
  }
  if (!control_type || !VALID_TYPES.has(control_type)) {
    return res.status(400).json({
      error: `control_type must be one of: ${[...VALID_TYPES].join(', ')}.`,
    });
  }

  try {
    const result = await query(
      `INSERT INTO controls
         (title, description, control_type, created_by, reference_code)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, title, control_type, 'not_decided'::text AS status,
                 'not_decided'::text AS applicability, '{}'::text[] AS applies_in, reference_code, created_at`,
      [
        title.trim(),
        description?.trim() || null,
        control_type,
        req.user.id,
        ref.value ?? null,
      ]
    );

    res.status(201).json({ control: result.rows[0] });
  } catch (err) {
    const conflict = referenceConflict(err, ref.value);
    if (conflict) return res.status(409).json({ error: conflict });
    next(err);
  }
}

module.exports = { createControl };
