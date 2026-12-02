'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Admin audit-log viewer — read-only window onto the `audit_log` table
 * (Layer 1 of the three-layer audit strategy). Rows come from the routes that
 * write their own (risk validation, SoA versions, suppliers, …) and, for most
 * field-level changes, from database triggers (accountability v106, SoA v131,
 * access control v190, ratings and judgements v192).
 *
 * Mounted under the admin router (routes/admin/index.js), which applies
 * `authenticate` + `requireCapability('admin.manage')` to every sub-route.
 *
 *   GET /admin/audit?entity_type=&action=&user=&q=&from=&to=&limit=&offset=
 *     → { rows, total, limit, offset, filters: { entity_types, actions } }
 *
 * Read-only by design — audit_log is append-only for the app's database role
 * (H-16 step 1); there is no write route.
 *
 * Query parameters (all optional):
 *   entity_type  exact match on audit_log.entity_type
 *   action       exact match; must be a value of the audit_action enum
 *   user         substring of the person's name or role (case-insensitive)
 *   q            substring of the narrative or the entity's label
 *   from, to     dates (YYYY-MM-DD); `to` includes the whole of that day
 *   limit        1–200, default 50;  offset  default 0
 * Errors: an action that is not an audit_action value, or a from/to that is
 * not a date, fails the cast in Postgres and comes back as a 500.
 */

const { Router } = require('express');
const { query }  = require('../../db/pool');
const validate = require('../../middleware/validate');
const { z } = require('zod');

const router = Router();

// The filters, each one value of text (H-07). `?q=a&q=b` arrives as a list,
// which used to reach the SQL as an array; it is refused here instead.
// A filter that is text but not a date or an action Postgres knows is a 400
// from the database-input safety net in app.js.
const filter = z.string().max(200).optional();
const auditQuery = z.object({
  entity_type: filter, action: filter, user: filter, q: filter,
  from: filter, to: filter, limit: filter, offset: filter,
});

const MAX_LIMIT     = 200;
const DEFAULT_LIMIT = 50;

router.get('/', validate({ query: auditQuery }), async (req, res, next) => {
  try {
    const { entity_type, action, user, q, from, to } = req.query;

    const limit  = Math.min(MAX_LIMIT, Math.max(1, parseInt(req.query.limit, 10) || DEFAULT_LIMIT));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);

    // Build the WHERE clause from whichever filters are supplied. `p()` pushes a
    // bind value and returns its $N placeholder, so a value can be reused.
    const where  = [];
    const params = [];
    const p = (val) => { params.push(val); return `$${params.length}`; };

    if (entity_type) where.push(`entity_type = ${p(entity_type)}`);
    if (action)      where.push(`action = ${p(action)}::audit_action`);
    if (user) {
      const likeParam = p(`%${user}%`);
      where.push(`(user_name ILIKE ${likeParam} OR user_role::text ILIKE ${likeParam})`);
    }
    if (q) {
      const likeParam = p(`%${q}%`);
      where.push(`(human_narrative ILIKE ${likeParam} OR entity_label ILIKE ${likeParam})`);
    }
    if (from) where.push(`created_at >= ${p(from)}::date`);
    if (to)   where.push(`created_at < (${p(to)}::date + interval '1 day')`);

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const { rows: countRows } = await query(
      `SELECT COUNT(*)::int AS total FROM audit_log ${whereSql}`,
      params
    );
    const total = countRows[0].total;

    const { rows } = await query(
      `SELECT id, created_at, user_id, user_name, user_role, effective_role,
              acting_as_note, entity_type, entity_id, entity_label, action,
              field_name, old_value, new_value, changes, human_narrative,
              ip_address, user_agent
         FROM audit_log
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    // Distinct values actually present, to populate the filter dropdowns.
    // Note: these two lists scan the whole audit_log on every page view.
    const { rows: etRows } = await query(
      `SELECT DISTINCT entity_type FROM audit_log WHERE entity_type IS NOT NULL ORDER BY entity_type`
    );
    const { rows: acRows } = await query(
      `SELECT DISTINCT action::text AS action FROM audit_log ORDER BY action`
    );

    res.json({
      rows,
      total,
      limit,
      offset,
      filters: {
        entity_types: etRows.map(r => r.entity_type),
        actions:      acRows.map(r => r.action),
      },
    });
  } catch (err) { next(err); }
});

module.exports = router;
