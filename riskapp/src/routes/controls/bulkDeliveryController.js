'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// POST /controls/delivery — set how several controls are delivered (v127).
// Body: { control_ids: [uuid…], delivery: 'organisation' | 'group' | 'system' | null }
// All-or-nothing, audited per control. First-time triage is the use: marking all 31
// NIST governance objectives organisation-wide should be one act, not 31.
//
// Guard: controls.write (default roles: admin, ciso, risk_analyst), set in index.js.
// Reads and writes: controls.delivery; writes one audit_log row per objective
// whose delivery actually changed (field_name 'delivery', old and new value).
//
// Triggers that fire on the UPDATE (all from migration 0128):
//   - trg_control_delivery_recompute recomputes the probabilities of the risks the
//     objective reaches, because "organisation"/"group" delivery changes which
//     systems count it as present;
//   - z_withdraw_items_on_delivery_change withdraws open per-system work items for
//     an objective moved to organisation or group delivery, attributed to the
//     caller through withActor.
//
// Responses:
//   200 { updated, unchanged }  how many objectives changed and how many already had that value
//   400 bad or empty control_ids (more than MAX, or not UUIDs), or an unknown delivery
//   404 at least one id is not an objective — nothing is changed

const { withActor } = require('../../db/pool');

const DELIVERY = new Set(['organisation', 'group', 'system']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX = 500;   // most ids accepted in one request

module.exports = async function bulkDelivery(req, res, next) {
  const { control_ids, delivery } = req.body || {};
  if (!Array.isArray(control_ids) || !control_ids.length || control_ids.length > MAX
      || control_ids.some(id => typeof id !== 'string' || !UUID_RE.test(id))) {
    return res.status(400).json({ error: `control_ids must be 1–${MAX} control objective ids.` });
  }
  if (delivery !== null && !DELIVERY.has(delivery)) {
    return res.status(400).json({ error: 'delivery must be organisation, group or system (or null for not stated).' });
  }
  // Duplicates in the request are counted once.
  const ids = [...new Set(control_ids)];
  try {
    // withActor: one transaction, with the caller named for the triggers' audit.
    // Returning { status, error } before any write leaves nothing to undo.
    const result = await withActor(req.user.id, async (db) => {
      const found = await db.query(`SELECT id, title, delivery FROM controls WHERE id = ANY($1::uuid[])`, [ids]);
      if (found.rows.length !== ids.length) return { status: 404, error: 'One or more control objectives were not found.' };
      // Only objectives whose delivery really changes are updated and audited.
      const changed = found.rows.filter(control => (control.delivery ?? null) !== delivery);
      if (changed.length) {
        await db.query(`UPDATE controls SET delivery = $2, updated_at = now() WHERE id = ANY($1::uuid[])`,
          [changed.map(control => control.id), delivery]);
        for (const control of changed) {
          await db.query(
            `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, field_name, old_value, new_value, human_narrative)
             VALUES ($1, 'update', 'control_objective', $2, $3, 'delivery', $4, $5, $6)`,
            [req.user.id, control.id, control.title, control.delivery, delivery,
             `Delivery set (bulk, ${ids.length} objectives): ${delivery ?? 'not stated'}`]);
        }
      }
      return { updated: changed.length, unchanged: ids.length - changed.length };
    });
    if (result.status) return res.status(result.status).json({ error: result.error });
    res.json(result);
  } catch (err) { next(err); }
};
