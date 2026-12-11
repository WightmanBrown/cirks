'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// GET /controls — the control objective library, filtered, with a status
// summary for the whole library.
//
// Guard: controls.read (default roles: admin, ciso, risk_analyst,
// security_consultant, IAM, IAO, soc_analyst, security_architect). Not
// department-scoped: the library is organisation-wide. Read-only.
// Reads controls, v_control_status (derived status), v_control_reference
// (display reference), control_mappings / standard_controls / standards,
// soa_entries / soa_entry_scopes / scopes (via applicability.js), users.

const { query } = require('../../db/pool');
const { APPLICABILITY_COLUMNS, APPLICABILITY_RANK } = require('./applicability');

// Controls are now CIRKS-native (no framework). The `framework` query param, when
// supplied, filters to controls MAPPED to that standard (via control_mappings).
// Any code in the `standards` registry is valid — a fixed list here rejected every
// standard loaded after it was written. An unknown code simply matches nothing.
const STANDARD_CODE    = /^[a-z0-9_]{1,64}$/;
const VALID_TYPES      = new Set(['preventive', 'detective', 'corrective', 'deterrent']);
// An objective's status is DERIVED (v_control_status, v124) from its SoA entry and
// its maturity rating; there is no stored column.
const VALID_STATUSES   = new Set(['not_decided', 'not_applicable', 'not_assessed', 'adopted']);

// Fallback summary. In practice never used: a COUNT(*) query always returns one row.
const EMPTY_SUMMARY = {
  total: 0, adopted: 0, not_assessed: 0, not_decided: 0, not_applicable: 0, needs_rating: 0,
};

// Each control's mapped standard references, e.g. [{standard:'iso27001', ref:'A.5.1'}].
const STANDARD_REFS_SUBQUERY = `
  COALESCE((
    SELECT json_agg(jsonb_build_object('standard', s.code, 'name', s.name, 'ref', sc.ref_code)
                    ORDER BY s.sort_index, sc.sort_index)
    FROM control_mappings cm
    JOIN standard_controls sc ON sc.id = cm.standard_control_id
    JOIN standards s          ON s.id  = sc.standard_id
    WHERE cm.control_id = c.id
  ), '[]'::json) AS standard_refs`;

// Query string (all optional, combined with AND):
//   q            text to find in the title, the reference_code or any mapped standard reference
//   framework    'cirks' | 'custom' | a standard's code (e.g. iso27001)
//   type         a control_type (preventive, detective, ...)
//   status       a derived status (VALID_STATUSES)
//   needs_rating 'true' = adopted but not yet rated (same as status=not_assessed)
// Returns 200 { controls: [...], summary: { total, adopted, not_assessed,
// not_decided, not_applicable, needs_rating } }. The summary counts the WHOLE
// library and ignores the filters. 400 for a malformed framework, type or status.
async function getControls(req, res, next) {
  const { framework, type, status, needs_rating, q } = req.query;

  // 'cirks' = the shipped CIRKS objectives; 'custom' = the organisation's own
  // (v_control_reference, v162); any other code = mapped to that standard.
  if (framework && framework !== 'custom' && framework !== 'cirks' && !STANDARD_CODE.test(framework)) {
    return res.status(400).json({ error: `Invalid standard: ${framework}` });
  }
  if (type && !VALID_TYPES.has(type)) {
    return res.status(400).json({ error: `Invalid type: ${type}` });
  }
  if (status && !VALID_STATUSES.has(status)) {
    return res.status(400).json({ error: `Invalid status: ${status}` });
  }

  try {
    // Build the WHERE clause piece by piece. Each value goes in `params` and is
    // referred to by its position ($1, $2, ...), never pasted into the SQL.
    const conditions = [];
    const params = [];

    if (q?.trim()) {
      params.push(`%${q.trim()}%`);
      conditions.push(`(c.title ILIKE $${params.length} OR c.reference_code ILIKE $${params.length} OR EXISTS (
        SELECT 1 FROM control_mappings cm JOIN standard_controls sc ON sc.id = cm.standard_control_id
        WHERE cm.control_id = c.id AND sc.ref_code ILIKE $${params.length}))`);
    }
    if (framework === 'custom' || framework === 'cirks') {
      params.push(framework);
      conditions.push(`vcr.framework = $${params.length}`);
    } else if (framework) {
      params.push(framework);
      conditions.push(`EXISTS (
        SELECT 1 FROM control_mappings cm
        JOIN standard_controls sc ON sc.id = cm.standard_control_id
        JOIN standards s          ON s.id  = sc.standard_id
        WHERE cm.control_id = c.id AND s.code = $${params.length})`);
    }
    if (type) {
      params.push(type);
      conditions.push(`c.control_type = $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`vcs.status = $${params.length}`);
    }
    if (needs_rating === 'true') {
      // Needs a maturity rating = adopted but not yet assessed.
      conditions.push(`vcs.status = 'not_assessed'`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    // Two queries in parallel: the filtered list, and the unfiltered counts.
    const [listResult, summaryResult] = await Promise.all([
      query(
        `SELECT
           c.id,
           c.title,
           c.description,
           c.control_type,
           c.effectiveness,
           c.effectiveness_supporting,
           c.effectiveness_notes,
           vcs.status,
           ${APPLICABILITY_COLUMNS},
           c.owner_user_id,
           c.reference_code, c.subject, vcr.framework, vcr.framework_label, vcr.framework_ref,
           ow.full_name AS owner_name,
           u.full_name AS rated_by_name,
           c.rated_at,
           c.created_at,
           ${STANDARD_REFS_SUBQUERY}
         FROM controls c
         JOIN v_control_status vcs ON vcs.control_id = c.id
         JOIN v_control_reference vcr ON vcr.control_id = c.id
         LEFT JOIN users u  ON u.id  = c.rated_by
         LEFT JOIN users ow ON ow.id = c.owner_user_id
         ${whereClause}
         -- What applies everywhere first, then scoped, not decided, not applicable;
         -- alphabetical within each.
         ORDER BY
           ${APPLICABILITY_RANK},
           c.title       ASC`,
        params
      ),
      // needs_rating is the same count as not_assessed, kept as its own name for the page.
      query(
        `SELECT
           COUNT(*)::INT                                              AS total,
           COUNT(*) FILTER (WHERE status = 'adopted')::INT           AS adopted,
           COUNT(*) FILTER (WHERE status = 'not_assessed')::INT      AS not_assessed,
           COUNT(*) FILTER (WHERE status = 'not_decided')::INT       AS not_decided,
           COUNT(*) FILTER (WHERE status = 'not_applicable')::INT    AS not_applicable,
           COUNT(*) FILTER (WHERE status = 'not_assessed')::INT      AS needs_rating
         FROM v_control_status`
      ),
    ]);

    // framework/framework_ref come from v_control_reference (v162): a shipped CIRKS
    // objective under its own reference, otherwise its first mapped standard,
    // otherwise Custom. standard_refs carries the full mapping set.
    const controls = listResult.rows;

    res.json({
      controls,
      summary: summaryResult.rows[0] ?? EMPTY_SUMMARY,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { getControls };
