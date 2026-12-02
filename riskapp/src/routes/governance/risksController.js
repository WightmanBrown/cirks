'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// GET /governance/risks/pending — the CISO's validation queue.
// Reads the v_pending_risks view: active risks whose validation_status is
// 'pending' (new, awaiting the CISO) or 'returned' (sent back to the analyst
// with notes), joined to system, department, threat, asset and the people who
// identified / last reviewed them. Read only. Guard: governance.review (ciso).

const { query } = require('../../db/pool');

// The only two statuses the view holds, so the only useful filter values.
const VALID_STATUSES = new Set(['pending', 'returned']);

// Query params (both optional): status = 'pending' | 'returned';
// department_id = only risks on that department's systems.
// Returns { count, risks: [view rows] }, newest identified first.
// 400 for any other status value.

async function getPendingRisks(req, res, next) {
  try {
    const conditions = [];
    const params     = [];

    if (req.query.status) {
      if (!VALID_STATUSES.has(req.query.status)) {
        return res.status(400).json({ error: 'invalid status value.' });
      }
      params.push(req.query.status);
      conditions.push(`validation_status = $${params.length}`);
    }

    if (req.query.department_id) {
      params.push(req.query.department_id);
      conditions.push(`department_id = $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT * FROM v_pending_risks ${where} ORDER BY identified_at DESC`,
      params
    );

    res.json({ count: result.rows.length, risks: result.rows });
  } catch (err) {
    next(err);
  }
}

module.exports = { getPendingRisks };