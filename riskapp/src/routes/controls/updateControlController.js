'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

const { query, withActor } = require('../../db/pool');
const { normaliseReference, referenceConflict } = require('./referenceCode');

// PATCH /controls/:id — edit an objective's own words and how it is delivered.
//
// Guard: controls.write (default roles: admin, ciso, risk_analyst), in index.js.
//
// Body (every field optional, at least one required):
//   reference_code  the objective's own reference; null or "" clears it
//   title           non-blank, at most 500 characters, unique ignoring case
//   description     text, or null/"" to clear
//   delivery        'organisation' | 'group' | 'system', or null for "not stated"
//   is_baseline, status — refused with 400: both were retired (see below)
//
// Writes controls; one audit_log row per changed title, description or
// delivery (old and new value). A reference_code change is NOT audited.
// Changing delivery fires the 0128 triggers on controls (risk probabilities
// recomputed; open per-system work withdrawn when it moves to organisation or
// group), attributed to the caller through withActor.
//
// Responses:
//   200 { control: { id, reference_code, title, description, delivery } }
//   400 a retired field, bad reference_code/title/description/delivery, or nothing to update
//   404 no control with that id
//   409 another objective already has this title, or this reference_code
module.exports = async function updateControl(req, res, next) {
  try {
    const { id } = req.params;
    // Where an objective applies is the SoA's decision (v185): the old
    // Baseline/Specific flag is gone, and setting it says so rather than vanishing.
    if (req.body.is_baseline !== undefined) {
      return res.status(400).json({ error: 'Baseline/Specific was retired: where an objective applies is decided in the Statement of Applicability.' });
    }
    // An objective's status is derived (v124) and cannot be set.
    if (req.body.status !== undefined) {
      return res.status(400).json({ error: 'status is derived from the SoA and the maturity rating; it cannot be set.' });
    }
    const ref = normaliseReference(req.body.reference_code);
    if (ref.error) return res.status(400).json({ error: ref.error });

    // Title and description are the objective's own words — what it asks. The
    // title must stay unique: the mappings import resolves objectives by title,
    // so two objectives with one title would make a mapping ambiguous.
    let title;
    if (req.body.title !== undefined) {
      if (typeof req.body.title !== 'string' || !req.body.title.trim()) {
        return res.status(400).json({ error: 'title cannot be blank.' });
      }
      title = req.body.title.trim();
      if (title.length > 500) return res.status(400).json({ error: 'title must be 500 characters or fewer.' });
      // Checked here, not by a database constraint (there is no unique index on
      // title), so two simultaneous requests could still both pass.
      const clash = await query(
        `SELECT 1 FROM controls WHERE lower(btrim(title)) = lower($1) AND id <> $2`, [title, id]);
      if (clash.rows.length) {
        return res.status(409).json({ error: `Another control objective is already titled "${title}".` });
      }
    }
    let description;
    if (req.body.description !== undefined) {
      if (req.body.description !== null && typeof req.body.description !== 'string') {
        return res.status(400).json({ error: 'description must be text.' });
      }
      description = req.body.description?.trim() || null;
    }
    // How it is delivered (v127): organisation | group | system, or null to return
    // it to "not stated". One mode per control.
    const DELIVERY = new Set(['organisation', 'group', 'system']);
    const delivery = req.body.delivery;
    if (delivery !== undefined && delivery !== null && !DELIVERY.has(delivery)) {
      return res.status(400).json({ error: 'delivery must be organisation, group or system (or null for not stated).' });
    }
    // The current values, read only when an audited field is being changed, so
    // the audit rows can record old → new. Read outside the transaction below.
    const before = (title !== undefined || description !== undefined || delivery !== undefined)
      ? (await query(`SELECT title, description, delivery FROM controls WHERE id = $1`, [id])).rows[0]
      : null;

    // Build "col = $n" pieces for only the fields supplied; $1 is the id.
    const sets = [];
    const params = [id];

    if (ref.value !== undefined) {
      params.push(ref.value);
      sets.push(`reference_code = $${params.length}`);
    }

    if (title !== undefined) {
      params.push(title);
      sets.push(`title = $${params.length}`);
    }

    if (description !== undefined) {
      params.push(description);
      sets.push(`description = $${params.length}`);
    }

    if (delivery !== undefined) {
      params.push(delivery);
      sets.push(`delivery = $${params.length}`);
    }

    if (sets.length === 0) {
      return res.status(400).json({ error: 'Nothing to update.' });
    }

    // Under withActor: changing the delivery mode withdraws per-system work
    // items by trigger (0128), and the trigger attributes that to the actor.
    const rows = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `UPDATE controls SET ${sets.join(', ')}, updated_at = now()
         WHERE id = $1
         RETURNING id, reference_code, title, description, delivery`,
        params
      );
      if (!rows.length) return rows;

      // Rewording what an objective asks changes what the SoA states, so it is
      // recorded with the old and new words.
      // Skip fields not supplied, or supplied with the value they already had.
      for (const [field, value] of [['title', title], ['description', description], ['delivery', delivery]]) {
        if (value === undefined || !before || (before[field] ?? null) === value) continue;
        await db.query(
          `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, field_name, old_value, new_value, human_narrative)
           VALUES ($1, 'update', 'control_objective', $2, $3, $4, $5, $6, $7)`,
          [req.user.id, id, rows[0].title, field, before[field], value, `Control objective ${field} changed`]
        );
      }
      return rows;
    });

    if (!rows.length) return res.status(404).json({ error: 'Control not found.' });

    res.json({ control: rows[0] });
  } catch (err) {
    // A reference_code clash surfaces as a unique-index error from the UPDATE.
    const conflict = referenceConflict(err, req.body.reference_code?.trim?.());
    if (conflict) return res.status(409).json({ error: conflict });
    next(err);
  }
};
