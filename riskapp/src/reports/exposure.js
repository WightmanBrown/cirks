'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Where the risk sits, a question part (docs/insights-drilldown.md step 3): the
// question page behind the board's heat maps and the SIRO's exposure. Which
// departments carry the most, which systems concentrate it, which threats
// recur, which risks sit in a square, and what committed work will move them.
//
// The risks are the register's (RISKS_SQL), placed on the grid exactly as the
// board places them (heatCell: the dimension with the highest likelihood ×
// impact). Narrowed by department, by a square, or to a minimum score.
// Derived on read; nothing stored.
//
// Exports computeExposure(). Used by GET /reports/exposure
// (src/routes/reports/index.js), which validates ?cell, ?min and ?only before
// calling it. Reads org_config, the RISKS_SQL tables and risks; writes nothing.

const { query } = require('../db/pool');
const { RISKS_SQL } = require('./riskRows');
const { heatCell } = require('./board');

// Totals the risks per group (department, system or threat).
//   rows    risk rows from RISKS_SQL
//   keyOf   row -> the group's id (null/undefined collects under 'none')
//   nameOf  row -> the group's display name
//   action  the action threshold score (org_config.mandatory_action_score)
//   extra   row -> extra fields to copy onto a new group (e.g. department_name)
// Returns an array of groups: risks, points (sum of scores), top_score,
// at_or_above_action, with_target (open work will lower it) and
// brought_below_action (that work takes it under the threshold).
// Note: the final tie-break calls name.localeCompare, so a group whose name is
// null (a risk whose threat row is missing) would throw a TypeError if two
// groups tie on the earlier keys.
function group(rows, keyOf, nameOf, action, extra = () => ({})) {
  const groups = new Map();
  for (const r of rows) {
    const key = keyOf(r) || 'none';
    if (!groups.has(key)) groups.set(key, { id: keyOf(r) || null, name: nameOf(r), risks: 0, at_or_above_action: 0, top_score: 0,
                              points: 0, with_target: 0, brought_below_action: 0, ...extra(r) });
    const entry = groups.get(key);
    entry.risks += 1;
    entry.points += r.score;
    entry.top_score = Math.max(entry.top_score, r.score);
    if (r.score >= action) entry.at_or_above_action += 1;
    if (r.target_score != null && r.target_score < r.score) {
      entry.with_target += 1;
      if (r.score >= action && r.target_score < action) entry.brought_below_action += 1;
    }
  }
  // Most at or above the threshold first, then the most risk points.
  return [...groups.values()].sort((a, b) => b.at_or_above_action - a.at_or_above_action || b.points - a.points || a.name.localeCompare(b.name));
}

// Builds the "where the risk sits" answer.
//   departmentId  UUID to narrow to one department, or null for the whole organisation
//   cell          { impact, likelihood } (1-5 each): only risks in that square
//   min           only risks scoring at least this
//   only          'decided_not_delivered' or null (see the filter below)
// Returns { thresholds, grid, totals, by_department, by_system, by_threat, risks }.
// grid is always the whole scope (before cell/min/only), indexed
// grid[impact - 1][likelihood - 1]. Throws only on a database error, or a
// TypeError if org_config has no row (cfg is undefined).
async function computeExposure(departmentId = null, { cell = null, min = null, only = null } = {}) {
  const [{ rows: [cfg] }, { rows: all }, { rows: threats }] = await Promise.all([
    query('SELECT mandatory_action_score, exception_accept_owner_max FROM org_config LIMIT 1'),
    query(RISKS_SQL),
    // RISKS_SQL returns the threat's name but not its id; grouping by threat
    // needs the id, so it is fetched separately and joined in JavaScript.
    query('SELECT r.id, r.threat_id FROM risks r WHERE r.is_active'),
  ]);
  const action = cfg.mandatory_action_score;
  const threatOf = new Map(threats.map((t) => [t.id, t.threat_id]));
  const scoped = all.filter((r) => !departmentId || r.department_id === departmentId);
  // The grid is always the whole scope, so a square can be chosen from it.
  const grid = [1, 2, 3, 4, 5].map(() => [0, 0, 0, 0, 0]);
  for (const r of scoped) {
    const square = heatCell(r);
    if (square) grid[square.impact - 1][square.probability - 1] += 1;
  }
  const rows = scoped.filter((r) => {
    if (min != null && r.score < min) return false;
    // The board's "decided, with nothing carrying it out": at or above the
    // threshold, a treatment other than accept decided, no action and no acceptance.
    if (only === 'decided_not_delivered'
        && !(r.score >= action && r.treatment_decision && r.treatment_decision !== 'accept' && !r.has_open_action && !r.has_active_exception)) return false;
    if (cell) {
      // heatCell calls likelihood "probability"; the route's ?cell calls it likelihood.
      const square = heatCell(r);
      if (!square || square.impact !== cell.impact || square.probability !== cell.likelihood) return false;
    }
    return true;
  }).sort((a, b) => b.score - a.score || a.system_name.localeCompare(b.system_name));

  return {
    thresholds: { action, owner_max: cfg.exception_accept_owner_max },
    department_id: departmentId,
    filter: { cell, min, only },
    grid,
    total: rows.length,
    at_or_above_action: rows.filter((r) => r.score >= action).length,
    with_target: rows.filter((r) => r.target_score != null && r.target_score < r.score).length,
    by_department: group(rows, (r) => r.department_id, (r) => r.department_name || 'No department', action),
    by_system: group(rows, (r) => r.system_id, (r) => r.system_name, action, (r) => ({ department_name: r.department_name })),
    by_threat: group(rows, (r) => threatOf.get(r.id), (r) => r.threat_name, action),
    risks: rows.map((r) => ({
      risk_id: r.id, system_id: r.system_id, system_name: r.system_name, threat_name: r.threat_name,
      department_id: r.department_id, department_name: r.department_name,
      score: r.score, target_score: r.target_score, treatment_decision: r.treatment_decision,
      has_open_action: r.has_open_action, has_active_exception: r.has_active_exception,
    })),
  };
}

module.exports = { computeExposure };
