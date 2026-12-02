'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Controller functions for the SIRO's routes under /api/v1/governance/siro
// (wired in ./index.js, all guarded by siro.review, held by the siro role).
// The SIRO (Senior Information Risk Owner) signs off each review cycle once the
// Security Working Group has reviewed it, and signs off actions flagged as
// needing their approval.
//
// Tables: reads review_cycles, risk_review_items (one row per risk reviewed in
// a cycle), risks, systems, threats, information_assets, security_actions,
// security_action_plans, working_group_meetings, impact_tables, users.
// Writes only through approve_review_cycle() (see approveSiroCycle).
// Organisation-wide; no department scoping.
//
// A review cycle's status runs ... -> 'under_review' (frozen, waiting for the
// SIRO) -> approved. Only 'under_review' cycles are shown here.

const { query } = require('../../db/pool');

// GET /governance/siro/cycles/pending → { count }: cycles awaiting SIRO approval.
async function getSiroCyclePending(req, res, next) {
  try {
    const result = await query(
      `SELECT COUNT(*) AS count FROM review_cycles WHERE status = 'under_review'`
    );
    res.json({ count: parseInt(result.rows[0].count, 10) });
  } catch (err) { next(err); }
}

// GET /governance/siro/actions/pending → { count }: open actions that need SIRO
// sign-off and do not have it. Counts all such actions, including those in no
// plan; GET /siro/actions lists only those in a plan, so the two can differ.
async function getSiroActionPending(req, res, next) {
  try {
    const result = await query(
      `SELECT COUNT(*) AS count FROM security_actions
       WHERE requires_siro_signoff = TRUE
         AND siro_signoff_by IS NULL
         AND status NOT IN ('completed', 'cancelled')`
    );
    res.json({ count: parseInt(result.rows[0].count, 10) });
  } catch (err) { next(err); }
}

// GET /governance/siro/cycles → { cycles: [...] }: each cycle awaiting approval
// with a summary of what changed in it. Three CTEs (named sub-queries) build
// the counts, each keyed by cycle id and LEFT JOINed on:
//   new_risks_cte   — risks reviewed in this cycle that appear in no EARLIER
//                     cycle (earlier = an earlier start_date): first-time risks
//   decision_counts — reduced_risks: items decided treat/transfer/avoid;
//                     increased_risks: items decided 'escalate'
//   action_counts   — actions that originated in the cycle, and how many of
//                     them are completed
// meeting_date is the SWG meeting linked to the cycle. If more than one meeting
// links to the same cycle, that cycle appears once per meeting.
async function getSiroCycles(req, res, next) {
  try {
    const result = await query(
      `WITH new_risks_cte AS (
         SELECT rri.cycle_id, COUNT(*)::int AS new_risks
         FROM risk_review_items rri
         JOIN review_cycles rc ON rc.id = rri.cycle_id
         WHERE NOT EXISTS (
           SELECT 1
           FROM risk_review_items rri_prev
           JOIN review_cycles rc_prev ON rc_prev.id = rri_prev.cycle_id
           WHERE rri_prev.risk_id = rri.risk_id
             AND rc_prev.start_date < rc.start_date
         )
         GROUP BY rri.cycle_id
       ),
       decision_counts AS (
         SELECT
           rri.cycle_id,
           COUNT(CASE WHEN rri.review_decision IN ('treat','transfer','avoid') THEN 1 END)::int AS reduced_risks,
           COUNT(CASE WHEN rri.review_decision = 'escalate'                   THEN 1 END)::int AS increased_risks
         FROM risk_review_items rri
         GROUP BY rri.cycle_id
       ),
       action_counts AS (
         SELECT
           sa.originated_cycle_id                                             AS cycle_id,
           COUNT(*)::int                                                      AS new_actions,
           COUNT(CASE WHEN sa.status = 'completed' THEN 1 END)::int          AS closed_actions
         FROM security_actions sa
         GROUP BY sa.originated_cycle_id
       )
       SELECT
         rc.id,
         rc.name,
         rc.start_date,
         rc.end_date,
         rc.frozen_at,
         u.full_name                           AS frozen_by_name,
         wgm.meeting_date,
         COALESCE(nr.new_risks,       0)       AS new_risks,
         COALESCE(dc.reduced_risks,   0)       AS reduced_risks,
         COALESCE(dc.increased_risks, 0)       AS increased_risks,
         COALESCE(ac.new_actions,     0)       AS new_actions,
         COALESCE(ac.closed_actions,  0)       AS closed_actions
       FROM review_cycles rc
       LEFT JOIN users u                      ON u.id               = rc.frozen_by
       LEFT JOIN working_group_meetings wgm   ON wgm.linked_cycle_id = rc.id
       LEFT JOIN new_risks_cte nr             ON nr.cycle_id         = rc.id
       LEFT JOIN decision_counts dc           ON dc.cycle_id         = rc.id
       LEFT JOIN action_counts ac             ON ac.cycle_id         = rc.id
       WHERE rc.status = 'under_review'
       ORDER BY rc.frozen_at DESC NULLS LAST`
    );
    res.json({ cycles: result.rows });
  } catch (err) { next(err); }
}

// GET /governance/siro/cycles/:id → { cycle, risks, actions, can_approve,
// unfinalised_count }. The full pack the SIRO approves.
//   risks   — every item reviewed in the cycle, highest score first; is_new =
//             the risk was in no cycle that started before this one
//   actions — actions in the cycle's security action plan; is_new = the action
//             originated in this cycle (rather than being carried over)
//   can_approve — true when every item has finalised notes, which is what
//             approve_review_cycle() also insists on
// 404: no such cycle. 403: the cycle exists but is not 'under_review'.
async function getSiroCycleDetail(req, res, next) {
  const { id } = req.params;
  try {
    const cycleResult = await query(
      `SELECT
         rc.id, rc.name, rc.status, rc.start_date, rc.end_date,
         rc.frozen_at, rc.approved_at,
         uf.full_name AS frozen_by_name,
         ua.full_name AS approved_by_name,
         wgm.meeting_date
       FROM review_cycles rc
       LEFT JOIN users uf                   ON uf.id = rc.frozen_by
       LEFT JOIN users ua                   ON ua.id = rc.approved_by
       LEFT JOIN working_group_meetings wgm ON wgm.linked_cycle_id = rc.id
       WHERE rc.id = $1`,
      [id]
    );
    if (!cycleResult.rows.length) {
      return res.status(404).json({ error: 'Cycle not found.' });
    }
    const cycle = cycleResult.rows[0];
    if (cycle.status !== 'under_review') {
      return res.status(403).json({ error: 'Cycle is not awaiting SIRO approval.' });
    }

    const risksResult = await query(
      `SELECT
         rri.id,
         rri.review_decision,
         rri.finalised_notes,
         rri.swg_risk_decision,
         r.id           AS risk_id,
         r.risk_score,
         ia.name        AS asset_name,
         t.name         AS threat_name,
         s.name         AS system_name,
         NOT EXISTS (
           SELECT 1 FROM risk_review_items rri2
           JOIN review_cycles rc2 ON rc2.id = rri2.cycle_id
           WHERE rri2.risk_id = rri.risk_id AND rc2.start_date < $2::date
         )              AS is_new
       FROM risk_review_items rri
       JOIN risks r               ON r.id  = rri.risk_id
       JOIN systems s             ON s.id  = r.system_id
       JOIN threats t             ON t.id  = r.threat_id
       LEFT JOIN information_assets ia ON ia.id = r.asset_id
       WHERE rri.cycle_id = $1
       ORDER BY r.risk_score DESC, s.name, t.name`,
      [id, cycle.start_date]
    );

    const actionsResult = await query(
      `SELECT
         sa.id,
         sa.title,
         sa.treatment_type,
         sa.status,
         sa.target_date,
         sa.requires_siro_signoff,
         sa.siro_signoff_by IS NOT NULL                                      AS is_signed_off,
         (sa.target_date < CURRENT_DATE
           AND sa.status NOT IN ('completed','cancelled'))                   AS is_overdue,
         u.full_name                                                         AS owner_name,
         (sa.originated_cycle_id = $1)                                      AS is_new
       FROM security_action_plans sap
       JOIN security_actions sa ON sa.plan_id = sap.id
       JOIN users u             ON u.id       = sa.primary_owner_user_id
       WHERE sap.cycle_id = $1
       ORDER BY sa.status, sa.target_date ASC NULLS LAST`,
      [id]
    );

    // Items with no finalised notes block approval.
    const unfinalised_count = risksResult.rows.filter(item => !item.finalised_notes).length;

    res.json({
      cycle,
      risks:             risksResult.rows,
      actions:           actionsResult.rows,
      can_approve:       unfinalised_count === 0,
      unfinalised_count,
    });
  } catch (err) { next(err); }
}

// POST /governance/siro/cycles/:id/approve → { ok: true }. No body.
// approve_review_cycle(cycle_id, user_id) does all the work in the database:
// checks the cycle is 'under_review' and every item has finalised notes, marks
// it approved (approved_by/at), clears impact_changed_in_cycle on EVERY system
// and information asset (the "changed this cycle" flags start afresh), and
// writes the audit_log row. Its refusals ("must be under_review", "N item(s)
// have no finalised notes", "cycle not found") come back as 422 with the
// function's message minus its "approve_review_cycle:" prefix.
async function approveSiroCycle(req, res, next) {
  const { id } = req.params;
  const userId  = req.user.id;
  try {
    await query(`SELECT approve_review_cycle($1, $2)`, [id, userId]);
    res.json({ ok: true });
  } catch (err) {
    if (err.message && err.message.includes('approve_review_cycle:')) {
      return res.status(422).json({ error: err.message.replace(/^.*approve_review_cycle:\s*/, '') });
    }
    next(err);
  }
}

// GET /governance/siro/actions → { actions: [...] }: open actions that need
// SIRO sign-off and have not had it, soonest target date first. INNER JOINs on
// plan and owner, so an action in no plan (or with no owner) is not listed.
async function getSiroActions(req, res, next) {
  try {
    const result = await query(
      `SELECT
         sa.id,
         sa.title,
         sa.treatment_type,
         sa.status,
         sa.target_date,
         (sa.target_date < CURRENT_DATE
           AND sa.status NOT IN ('completed', 'cancelled')) AS is_overdue,
         u.full_name                                        AS owner_name,
         sap.title                                         AS plan_title
       FROM security_actions sa
       JOIN security_action_plans sap ON sap.id = sa.plan_id
       JOIN users u                   ON u.id   = sa.primary_owner_user_id
       WHERE sa.requires_siro_signoff = TRUE
         AND sa.siro_signoff_by IS NULL
         AND sa.status NOT IN ('completed', 'cancelled')
       ORDER BY sa.target_date ASC NULLS LAST, sa.created_at DESC`
    );
    res.json({ actions: result.rows });
  } catch (err) { next(err); }
}

// Returns org-wide impact tables published by a non-SIRO actor (e.g. CISO),
// so the SIRO dashboard can surface them as an awareness notification.
// GET /governance/siro/impact-tables/published → { tables: [...] }.
// "Non-SIRO" is judged by the publisher's PRIMARY role (users.role) as it is
// NOW, not the role they were acting in when they published.
async function getSiroPublishedImpactTables(req, res, next) {
  try {
    const { rows } = await query(
      `SELECT it.id, it.name, it.published_at, u.email AS published_by_email, u.role AS published_by_role
       FROM impact_tables it
       JOIN users u ON u.id = it.published_by
       WHERE it.scope = 'organisation'
         AND it.published_at IS NOT NULL
         AND u.role NOT IN ('siro', 'admin')
       ORDER BY it.published_at DESC`
    );
    res.json({ tables: rows });
  } catch (err) { next(err); }
}

module.exports = {
  getSiroCyclePending,
  getSiroActionPending,
  getSiroCycles,
  getSiroCycleDetail,
  approveSiroCycle,
  getSiroActions,
  getSiroPublishedImpactTables,
};
