'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The active-risk query every report reads (src/routes/reports, src/reports).
//
// Exports:
//   RISKS_SQL    one SQL string, no parameters: one row per ACTIVE risk with
//                everything the reports need (score, target score, system,
//                department, threat, owner, whether work or an acceptance is in
//                hand). Every report runs it whole and filters in JavaScript,
//                so a department or system report reads every risk; that is a
//                deliberate trade for one definition of "a risk row".
//   OPEN_ACTION  a SQL fragment, true while a security action (alias `a`) is
//                still open. Pasted into other queries, so it only works where
//                the action table is aliased `a`.
// Used by: every module in src/reports/ and src/routes/reports/index.js.
// Reads: risks, systems, departments, threats, security_action_risks,
// security_actions, exceptions, and the views v_risk_target_probability and
// v_department_risk_owner. Writes nothing.
//
// Note: owners.js, analyst.js, department.js and systems.js each keep their
// own copy of the same open-action test (OPEN_ACTION / OPEN); a change to
// what counts as "open" has to be made in all of them.

// "Open" = any status except the four finished ones. 'proposed', 'planned',
// 'in_progress' and 'deferred' all count as open.
const OPEN_ACTION = `a.status NOT IN ('completed', 'cancelled', 'verified', 'rejected')`;

// One row per active risk, with what every part of the report needs. The
// target score goes through derive_summary_score(), the function the risk
// trigger uses, so it cannot disagree with the register's own arithmetic.
// Target is per dimension the committed work's probability where it is lower
// than today's, else today's (an action only lowers a dimension). There is no
// inherent risk score: CIRKS shows inherent IMPACT, not inherent risk, and no
// risk records an inherent probability.
//
// Columns that need explaining:
//   score                  risks.risk_score, the residual score today (1-25).
//   impact_c/_i/_a         the system's impact per dimension, floored to 1 when
//                          the system has no rated information assets yet.
//   tgt_p_c/_i/_a          the probability the open work will bring each
//                          dimension to (NULL where no open work touches it).
//   target_score           NULL when no open work touches any dimension; else
//                          the score recomputed with the target probabilities.
//                          The LEAST(target, today) guard stops a target from
//                          ever reading higher than today. num_nulls(...) = 3
//                          catches a view row with no target on any dimension.
//   owner_names            the department's risk owner(s): its IAOs, else the
//                          SIRO (owner_is_siro_fallback = TRUE then).
const RISKS_SQL = `
  WITH r AS (
    SELECT x.id, x.risk_score AS score, x.treatment_decision, x.review_date,
           x.probability_c, x.probability_i, x.probability_a,
           COALESCE(s.impact_c, 1) AS impact_c, COALESCE(s.impact_i, 1) AS impact_i, COALESCE(s.impact_a, 1) AS impact_a,
           t.tgt_p_c, t.tgt_p_i, t.tgt_p_a,
           s.id AS system_id, s.name AS system_name,
           d.id AS department_id, d.name AS department_name,
           th.name AS threat_name,
           CASE WHEN t.risk_id IS NULL OR num_nulls(t.tgt_p_c, t.tgt_p_i, t.tgt_p_a) = 3 THEN NULL
                ELSE derive_summary_score(
                  GREATEST(1, LEAST(25, COALESCE(s.impact_c, 1) * LEAST(COALESCE(t.tgt_p_c, x.probability_c), x.probability_c)))::smallint,
                  GREATEST(1, LEAST(25, COALESCE(s.impact_i, 1) * LEAST(COALESCE(t.tgt_p_i, x.probability_i), x.probability_i)))::smallint,
                  GREATEST(1, LEAST(25, COALESCE(s.impact_a, 1) * LEAST(COALESCE(t.tgt_p_a, x.probability_a), x.probability_a)))::smallint)
           END AS target_score,
           EXISTS (SELECT 1 FROM security_action_risks sar
                     JOIN security_actions a ON a.id = sar.action_id
                    WHERE sar.risk_id = x.id AND ${OPEN_ACTION})          AS has_open_action,
           EXISTS (SELECT 1 FROM exceptions e
                    WHERE e.risk_id = x.id AND e.status = 'active')       AS has_active_exception,
           o.owner_names, COALESCE(o.is_siro_fallback, FALSE)            AS owner_is_siro_fallback
      FROM risks x
      JOIN systems s       ON s.id = x.system_id
      LEFT JOIN departments d ON d.id = s.department_id
      LEFT JOIN threats th    ON th.id = x.threat_id
      LEFT JOIN v_risk_target_probability t ON t.risk_id = x.id
      LEFT JOIN v_department_risk_owner o   ON o.department_id = s.department_id
     WHERE x.is_active
  )
  SELECT * FROM r`;

module.exports = { RISKS_SQL, OPEN_ACTION };
