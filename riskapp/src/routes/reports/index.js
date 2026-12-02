'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Reports under Metrics & Reporting (docs/reporting-siro.md). Each report is a
// query over the live register — derived on read, nothing stored — and reads
// across every department, so the whole router sits behind reports.read
// (admin, CISO, SIRO, risk analyst; v167) — except the routes registered
// above that guard: the question pages and the department/system reports,
// which apply their own department rule (questionScope / readerDepartment).
//
// GET /reports/siro — the SIRO's report: decisions for the SIRO (report 2) and
// exposure against the thresholds (report 1). GET /reports/board — the board
// summary (report 9), at the end of this file. GET /reports/ciso — the CISO's
// reports (src/reports/ciso.js). One score per risk read against
// two thresholds from org_config, never split by C/I/A (owner, 2026-11-03).
//
// Most reports are computed in src/reports/*.js (outside this folder); this
// file chooses the scope, validates the query string and passes the result on.
// The SIRO report and the tolerance routes have their SQL here.
// Tables read here: org_config, users, v_active_exceptions, exceptions,
// v_escalated_exceptions, security_actions, departments, metric_snapshots,
// v_user_roles. Written here: metric_tolerances and audit_log (tolerances only).
//
// Every route answers a malformed department/system id (Postgres error 22P02,
// "invalid text representation") with 400 rather than 500.

const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const { canAcceptRiskAtScore } = require('../../auth/acceptanceAuthority');
const { query }    = require('../../db/pool');
const { RISKS_SQL, OPEN_ACTION } = require('../../reports/riskRows');
const { computeBoard, TILES } = require('../../reports/board');
const { computeCiso } = require('../../reports/ciso');
const { computeDepartment } = require('../../reports/department');
const { listSystems, computeSystem } = require('../../reports/systems');
const { computeAnalyst, computeUnknown } = require('../../reports/analyst');
const { computeOwners } = require('../../reports/owners');
const { computeTeam } = require('../../reports/team');
const { computeAudit } = require('../../reports/audit');
const { computeRecord } = require('../../reports/record');
const { computeCoverage } = require('../../reports/coverage');
const { computeExposure } = require('../../reports/exposure');
const { computeDecisions } = require('../../reports/decisions');
const { computeQuality, computeStandard, listStandards, computeWork, computeChanges } = require('../../reports/questions');
const { can } = require('../../auth/permissions');

const router = Router();
router.use(authenticate);

// GET /reports/department[?department_id=] — the IAO's My department report
// (src/reports/department.js, docs/reporting-iao.md). Registered before the
// reports.read guard below: it has its own capability, reports.department —
// the IAO's and IAM's own department, any department for admin, CISO and SIRO
// (v172). An own-department reader always gets their own, whatever is asked.
// The department a reports.department reader is looking at: their own unless
// they may choose (admin, CISO, SIRO). Sends the refusal itself and returns
// null when there is none.
// Returns { departmentId, scope } where scope is 'all_depts' (may choose) or
// 'own_dept'. Refusals: 400 "Choose a department" for a chooser who gave none
// and has no department of their own; 403 for an own-department reader with
// no department.
async function readerDepartment(req, res) {
  const { scope } = can(req.user.role, 'reports.department');
  let departmentId = scope === 'all_depts' ? req.query.department_id || null : null;
  if (!departmentId) {
    const { rows: [me] } = await query('SELECT department_id FROM users WHERE id = $1', [req.user.id]);
    departmentId = me?.department_id || null;
  }
  if (!departmentId) {
    res.status(scope === 'all_depts' ? 400 : 403)
      .json({ error: scope === 'all_depts' ? 'Choose a department.' : 'Your account has no department, so there is no department report for you.' });
    return null;
  }
  return { departmentId, scope };
}

// The question pages (docs/insights-drilldown.md step 3) follow the reader's
// scope: a reports.read reader sees the organisation and may narrow it to a
// department; a reader with only reports.department (an IAO or IAM) always sees
// their own department. Sends the refusal itself and returns null when neither.
// Returns { departmentId (null = whole organisation), can_choose }.
// These question routes have no requireCapability guard of their own; this
// function is the access check (403 for a role with neither capability).
async function questionScope(req, res) {
  const org = can(req.user.role, 'reports.read');
  if (org.allowed && org.scope === 'all_depts') {
    return { departmentId: req.query.department_id || null, can_choose: true };
  }
  if (can(req.user.role, 'reports.department').allowed) {
    const who = await readerDepartment(req, res);
    return who && { departmentId: who.departmentId, can_choose: who.scope === 'all_depts' };
  }
  res.status(403).json({ error: 'Forbidden' });
  return null;
}

// GET /reports/coverage[?department_id=] — control coverage on systems: the
// objectives, systems and departments best and worst covered, the degraded
// controls to fix first, and why each is low where CIRKS can tell.
router.get('/coverage', async (req, res, next) => {
  try {
    const who = await questionScope(req, res);
    if (!who) return;
    res.json({ ...(await computeCoverage(who.departmentId)), can_choose: who.can_choose });
  } catch (err) {
    if (err.code === '22P02') return res.status(400).json({ error: 'That is not a department id.' });
    next(err);
  }
});

// GET /reports/exposure[?department_id=&cell=<impact>,<likelihood>&min=<score>]
// — where the risk sits: the risks in scope (or in one heat-map square, or at
// or above a score) grouped by department, system and threat, with what the
// committed work will move.
// 400: a cell that is not two whole numbers 1–5, a min outside 1–25, or an
// `only` filter other than 'decided_not_delivered'.
router.get('/exposure', async (req, res, next) => {
  try {
    const who = await questionScope(req, res);
    if (!who) return;
    let cell = null;
    if (req.query.cell) {
      const [impact, likelihood] = String(req.query.cell).split(',').map(Number);
      if (![impact, likelihood].every((v) => Number.isInteger(v) && v >= 1 && v <= 5)) {
        return res.status(400).json({ error: 'A square is impact,likelihood, each 1 to 5.' });
      }
      cell = { impact, likelihood };
    }
    const min = req.query.min == null || req.query.min === '' ? null : Number(req.query.min);
    if (min != null && !(Number.isInteger(min) && min >= 1 && min <= 25)) {
      return res.status(400).json({ error: 'A minimum score is a whole number from 1 to 25.' });
    }
    const only = req.query.only || null;
    if (only && only !== 'decided_not_delivered') return res.status(400).json({ error: 'Unknown filter.' });
    res.json({ ...(await computeExposure(who.departmentId, { cell, min, only })), can_choose: who.can_choose });
  } catch (err) {
    if (err.code === '22P02') return res.status(400).json({ error: 'That is not a department id.' });
    next(err);
  }
});

// GET /reports/decisions[?department_id=] — decisions owed: risks at or above
// the action threshold still waiting for a decision, who owes it and for how
// long, and acceptances running out soon.
router.get('/decisions', async (req, res, next) => {
  try {
    const who = await questionScope(req, res);
    if (!who) return;
    res.json({ ...(await computeDecisions(who.departmentId)), can_choose: who.can_choose });
  } catch (err) {
    if (err.code === '22P02') return res.status(400).json({ error: 'That is not a department id.' });
    next(err);
  }
});

// GET /reports/work[?department_id=] — work in progress: the security actions
// in hand, who holds the items, what is overdue, the risk points each removes.
router.get('/work', async (req, res, next) => {
  try {
    const who = await questionScope(req, res);
    if (!who) return;
    res.json({ ...(await computeWork(who.departmentId)), can_choose: who.can_choose });
  } catch (err) {
    if (err.code === '22P02') return res.status(400).json({ error: 'That is not a department id.' });
    next(err);
  }
});

// GET /reports/changes[?department_id=&days=] — what changed: every change to a
// risk score in the period (default 90 days, at most 3 years), with its cause.
router.get('/changes', async (req, res, next) => {
  try {
    const who = await questionScope(req, res);
    if (!who) return;
    const days = req.query.days == null || req.query.days === '' ? 90 : Number(req.query.days);
    if (!(Number.isInteger(days) && days >= 1 && days <= 1095)) return res.status(400).json({ error: 'A period is a whole number of days from 1 to 1095.' });
    res.json({ ...(await computeChanges(who.departmentId, days)), can_choose: who.can_choose });
  } catch (err) {
    if (err.code === '22P02') return res.status(400).json({ error: 'That is not a department id.' });
    next(err);
  }
});

// GET /reports/department — see the comment above readerDepartment for the
// rule. 404 when the department does not exist.
router.get('/department', requireCapability('reports.department'), async (req, res, next) => {
  try {
    const who = await readerDepartment(req, res);
    if (!who) return;
    const { departmentId, scope } = who;
    const report = await computeDepartment(departmentId);
    if (!report) return res.status(404).json({ error: 'No such department.' });
    res.json({ ...report, can_choose: scope === 'all_depts' });
  } catch (err) {
    if (err.code === '22P02') return res.status(400).json({ error: 'That is not a department id.' });
    next(err);
  }
});

// GET /reports/systems[?department_id=] — My systems, the IAM's report (M1, M9,
// M10; src/reports/systems.js, docs/reporting-iam.md). The same capability and
// department rule as /department (decision 1).
router.get('/systems', requireCapability('reports.department'), async (req, res, next) => {
  try {
    const who = await readerDepartment(req, res);
    if (!who) return;
    const report = await listSystems(who.departmentId, req.user.id);
    if (!report) return res.status(404).json({ error: 'No such department.' });
    res.json({ ...report, can_choose: who.scope === 'all_depts' });
  } catch (err) {
    if (err.code === '22P02') return res.status(400).json({ error: 'That is not a department id.' });
    next(err);
  }
});

// GET /reports/systems/:id — one system's report (M2–M5, M7, M8). An IAM or IAO
// may read their own department's systems only.
// The report is computed before the department check, so an own-department
// reader asking for another department's system gets 403 (not 404), which
// does confirm that the system exists.
router.get('/systems/:id', requireCapability('reports.department'), async (req, res, next) => {
  try {
    const { scope } = can(req.user.role, 'reports.department');
    const report = await computeSystem(req.params.id);
    if (!report) return res.status(404).json({ error: 'No such system.' });
    if (scope !== 'all_depts') {
      const { rows: [me] } = await query('SELECT department_id FROM users WHERE id = $1', [req.user.id]);
      if (!me?.department_id || me.department_id !== report.system.department_id) {
        return res.status(403).json({ error: 'That system belongs to another department.' });
      }
    }
    res.json(report);
  } catch (err) {
    if (err.code === '22P02') return res.status(400).json({ error: 'That is not a system id.' });
    next(err);
  }
});

// Every route registered after this line also needs reports.read.
router.use(requireCapability('reports.read'));

// How many rows the SIRO report lists, and how close an acceptance's expiry
// must be to count as "expiring soon".
const TOP_RISKS = 10;
const TOP_SYSTEMS = 10;
const EXPIRING_DAYS = 90;

// GET /reports/siro — see the file header. Returns { generated_at,
// thresholds, exposure: { total, current, target, with_target, by_department,
// top_risks, concentration }, decisions: { decided_not_delivered,
// accept_not_recorded, no_decision, above_owner_max, acceptances, breaches,
// signoff_pending } }. Five reads run in parallel: the thresholds, every live
// risk (RISKS_SQL, src/reports/riskRows.js), the active RISK acceptances (with
// how many times each risk's acceptance was renewed), the lapsed ones, and the
// open actions waiting for SIRO sign-off. Everything else is worked out in JS.
router.get('/siro', async (req, res, next) => {
  try {
    const [{ rows: [cfg] }, { rows: risks }, { rows: acceptances }, { rows: breaches }, { rows: signoffs }] =
      await Promise.all([
        query(`SELECT mandatory_action_score, exception_accept_analyst_max, exception_accept_owner_max,
                      max_exception_age_days, setup_phase_active, updated_at
                 FROM org_config LIMIT 1`),
        query(RISKS_SQL),
        query(`SELECT e.exception_id, e.risk_id, e.system_id, e.system_name, e.threat_name, e.risk_score,
                      e.accepted_by_name, e.accepted_role, e.accepted_at, e.expires_at, e.days_until_expiry,
                      e.expiry_status, e.is_stale, d.name AS department_name,
                      (SELECT COUNT(*)::int FROM exceptions h
                        WHERE h.risk_id = e.risk_id AND h.status = 'renewed')     AS renewals
                 FROM v_active_exceptions e
                 LEFT JOIN departments d ON d.id = e.department_id
                WHERE e.risk_id IS NOT NULL
                ORDER BY e.expires_at`),
        query(`SELECT e.* FROM v_escalated_exceptions e WHERE e.risk_id IS NOT NULL ORDER BY e.expires_at`),
        query(`SELECT a.id, a.title, a.status, a.target_date, a.created_at,
                      u.full_name AS owner_name
                 FROM security_actions a
                 LEFT JOIN users u ON u.id = a.primary_owner_user_id
                WHERE a.requires_siro_signoff AND a.siro_signoff_at IS NULL AND ${OPEN_ACTION}
                ORDER BY a.created_at`),
      ]);

    // action = the action threshold (a risk scoring this or more must be
    // treated); ownerMax = the highest score a risk owner may accept.
    const action = cfg.mandatory_action_score;
    const ownerMax = cfg.exception_accept_owner_max;
    const atOrAbove = (score) => score != null && score >= action;
    const aboveOwner = (score) => score != null && score > ownerMax;
    const byScore = (a, b) => b.score - a.score || a.system_name.localeCompare(b.system_name);

    // What a reader sees of one risk, wherever it is listed.
    const riskRow = (risk) => ({
      risk_id: risk.id, system_id: risk.system_id, system_name: risk.system_name, threat_name: risk.threat_name,
      department_id: risk.department_id, department_name: risk.department_name,
      owner_names: risk.owner_names, owner_is_siro_fallback: risk.owner_is_siro_fallback,
      score: risk.score, target_score: risk.target_score,
      treatment_decision: risk.treatment_decision, review_date: risk.review_date,
      has_open_action: risk.has_open_action, has_active_exception: risk.has_active_exception,
    });

    // stage(key): how many risks are at/above the action threshold, and above
    // the owner's limit, when each risk is scored by key(risk) — its current
    // score, or the score its committed work should bring it to.
    const stage = (key) => ({
      at_or_above_action: risks.filter((risk) => atOrAbove(key(risk))).length,
      above_owner_max:    risks.filter((risk) => aboveOwner(key(risk))).length,
    });

    // ── Report 1: exposure ────────────────────────────────────────────────
    // depts: department id (or 'none') -> counts for that department.
    const depts = new Map();
    for (const risk of risks) {
      const deptKey = risk.department_id || 'none';
      if (!depts.has(deptKey)) {
        depts.set(deptKey, { department_id: risk.department_id, department_name: risk.department_name || 'No department',
                       owner_names: risk.owner_names, owner_is_siro_fallback: risk.owner_is_siro_fallback,
                       total: 0, at_or_above_action: 0, above_owner_max: 0 });
      }
      const dept = depts.get(deptKey);
      dept.total += 1;
      if (atOrAbove(risk.score)) dept.at_or_above_action += 1;
      if (aboveOwner(risk.score)) dept.above_owner_max += 1;
    }

    // systems: system id -> how many risks at/above the threshold it carries.
    const systems = new Map();
    for (const risk of risks.filter((candidate) => atOrAbove(candidate.score))) {
      if (!systems.has(risk.system_id)) {
        systems.set(risk.system_id, { system_id: risk.system_id, system_name: risk.system_name,
                                   department_name: risk.department_name, count: 0, max_score: 0 });
      }
      const sys = systems.get(risk.system_id);
      sys.count += 1;
      sys.max_score = Math.max(sys.max_score, risk.score);
    }

    const exposure = {
      total: risks.length,
      current:  stage((risk) => risk.score),
      // A risk with no committed work stays at its current score.
      target:   stage((risk) => risk.target_score ?? risk.score),
      with_target: risks.filter((risk) => risk.target_score != null).length,
      by_department: [...depts.values()]
        .sort((a, b) => b.at_or_above_action - a.at_or_above_action || a.department_name.localeCompare(b.department_name)),
      top_risks: [...risks].sort(byScore).slice(0, TOP_RISKS).map(riskRow),
      // Systems carrying more than one risk at or above the action threshold:
      // one incident there could realise several of them together.
      concentration: [...systems.values()].filter((sys) => sys.count > 1)
        .sort((a, b) => b.count - a.count || b.max_score - a.max_score || a.system_name.localeCompare(b.system_name))
        .slice(0, TOP_SYSTEMS),
    };

    // ── Report 2: decisions ───────────────────────────────────────────────
    // needsAnswer: risks at/above the threshold with neither an open action
    // nor an active acceptance — something is owed on each.
    const needsAnswer = risks.filter((risk) => atOrAbove(risk.score) && !risk.has_open_action && !risk.has_active_exception);
    const decisions = {
      // A treatment was decided and nothing is carrying it out.
      decided_not_delivered: needsAnswer.filter((risk) => risk.treatment_decision && risk.treatment_decision !== 'accept')
        .sort(byScore).map(riskRow),
      // Decided to accept, but no acceptance is recorded.
      accept_not_recorded: needsAnswer.filter((risk) => risk.treatment_decision === 'accept').sort(byScore).map(riskRow),
      // No treatment decided at all.
      no_decision: needsAnswer.filter((risk) => !risk.treatment_decision).sort(byScore).map(riskRow),
      above_owner_max: risks.filter((risk) => aboveOwner(risk.score)).sort(byScore).map(riskRow),
      acceptances: acceptances.map((acceptance) => ({
        ...acceptance,
        // Whether the accepter's role may accept the risk at TODAY's score. The
        // score at acceptance is not recorded, so a risk that has risen since is
        // shown against what it is now.
        within_authority_now: canAcceptRiskAtScore(acceptance.risk_score, acceptance.accepted_role,
          cfg.exception_accept_analyst_max, ownerMax, cfg.setup_phase_active),
        expiring_soon: acceptance.days_until_expiry != null && acceptance.days_until_expiry <= EXPIRING_DAYS,
      })),
      breaches,
      signoff_pending: signoffs,
    };

    res.json({
      generated_at: new Date().toISOString(),
      thresholds: {
        action: action,
        owner_max: ownerMax,
        analyst_max: cfg.exception_accept_analyst_max,
        max_exception_days: cfg.max_exception_age_days,
        expiring_days: EXPIRING_DAYS,
        config_updated_at: cfg.updated_at,
      },
      exposure,
      decisions,
    });
  } catch (err) { next(err); }
});

// GET /reports/quality — control quality: applicable objectives by their judged
// effectiveness, weak and not rated first, who rates them, the risks leaning on
// them. Organisation-wide (the objectives belong to no department).
router.get('/quality', async (req, res, next) => {
  try { res.json(await computeQuality()); } catch (err) { next(err); }
});

// GET /reports/standards, /reports/standards/:code — meeting a standard: the
// standards switched on with requirements loaded, and one standard's
// requirements by the SoA's derivation, with the objectives falling short.
router.get('/standards', async (req, res, next) => {
  try { res.json({ standards: await listStandards() }); } catch (err) { next(err); }
});
router.get('/standards/:code', async (req, res, next) => {
  try {
    const report = await computeStandard(req.params.code);
    if (!report) return res.status(404).json({ error: 'No such standard.' });
    res.json(report);
  } catch (err) { next(err); }
});

// GET /reports/board — the board summary (report 9): the few figures a board
// reads at a glance, and the monthly captures that draw their trend.
// trend = the stored monthly snapshots of the headline figures
// (metric_snapshots, metric_key 'board.headline'), oldest first.
router.get('/board', async (req, res, next) => {
  try {
    const [board, { rows: trend }] = await Promise.all([
      computeBoard(),
      query(`SELECT period, definition_ver, captured_at, summary FROM metric_snapshots
              WHERE metric_key = 'board.headline' ORDER BY period`),
    ]);
    res.json({ ...board, trend });
  } catch (err) { next(err); }
});

// GET /reports/unknown — where unknown risk is hiding (docs/reporting-analyst.md
// R5, the CISO's C3): one report for both roles.
router.get('/unknown', async (req, res, next) => {
  try { res.json(await computeUnknown()); } catch (err) { next(err); }
});

// GET /reports/owners — who owns what (docs/reporting-ciso.md C4): every
// person's accountabilities, responsibilities and load, by department, and the
// gaps — no owner, an inactive owner, risks falling to the SIRO.
router.get('/owners', async (req, res, next) => {
  try { res.json(await computeOwners()); } catch (err) { next(err); }
});

// GET /reports/team — the security team's service (docs/reporting-ciso.md C6):
// what the business waits on security for, turnaround and delivery by
// quarter, and where the team's changes go.
router.get('/team', async (req, res, next) => {
  try { res.json(await computeTeam()); } catch (err) { next(err); }
});

// GET /reports/audit — audit readiness, compliance as a by-product
// (docs/reporting-ciso.md C7): the evidence an auditor will ask for, each line
// naming its ISO/IEC 27001 clause, derived from the record.
router.get('/audit', async (req, res, next) => {
  try { res.json(await computeAudit()); } catch (err) { next(err); }
});

// GET /reports/record — is the record current and trusted? (docs/reporting-
// ciso.md C8): written down, kept up to date, and read by the business.
router.get('/record', async (req, res, next) => {
  try { res.json(await computeRecord()); } catch (err) { next(err); }
});

// GET /reports/analyst[?analyst=<user id>|team] — My work, the risk analyst's
// report (src/reports/analyst.js). A risk analyst sees their own work; the CISO
// and admin see the team (every analyst) or one analyst (decision 2).
// Needs reports.read (the router guard) AND risks.write: admin, ciso,
// risk_analyst. "Analysts" are active users holding risk_analyst as their
// primary or an extra role (v_user_roles). 404 when ?analyst= is not one.
router.get('/analyst', requireCapability('risks.write'), async (req, res, next) => {
  try {
    const { rows: analysts } = await query(
      `SELECT u.id, u.full_name FROM users u JOIN v_user_roles vr ON vr.user_id = u.id
        WHERE vr.role = 'risk_analyst' AND u.is_active GROUP BY u.id, u.full_name ORDER BY u.full_name`);
    if (req.user.role === 'risk_analyst') {
      const { rows: [me] } = await query('SELECT full_name FROM users WHERE id = $1', [req.user.id]);
      return res.json(await computeAnalyst([req.user.id], { kind: 'self', name: me?.full_name || null, can_choose: false }));
    }
    const pick = req.query.analyst;
    if (pick && pick !== 'team') {
      const one = analysts.find((a) => a.id === pick);
      if (!one) return res.status(404).json({ error: 'No such risk analyst.' });
      return res.json(await computeAnalyst([one.id], { kind: 'analyst', id: one.id, name: one.full_name, can_choose: true, analysts }));
    }
    res.json(await computeAnalyst(analysts.map((a) => a.id), { kind: 'team', name: null, can_choose: true, analysts }));
  } catch (err) { next(err); }
});

// GET /reports/ciso — the CISO's reports (docs/reporting-ciso.md): what the
// business has agreed (C2), where the money goes furthest (C1), shared risk and
// joint cases (C5).
router.get('/ciso', async (req, res, next) => {
  try { res.json(await computeCiso()); } catch (err) { next(err); }
});

// PUT /reports/tolerances/:key — { green_max, amber_max, reason }; DELETE clears
// it. The SIRO's (reports.tolerances, v169): the tolerance a board figure is
// rated against. Audited with before and after.
const canSetTolerance = requireCapability('reports.tolerances');
// tileFor: the board figure (src/reports/board.js TILES) with that key, or
// undefined. describe: a tolerance in words for the audit narrative.
const tileFor = (key) => TILES.find((tile) => tile.key === key);
const describe = (tolerance) => (tolerance ? `green up to ${tolerance.green_max}, amber up to ${tolerance.amber_max}` : 'none');

// PUT: returns { tolerance }. 404 unknown figure; 400 limits not whole numbers
// >= 0, green above amber, or no reason. direction (whether higher is worse)
// comes from the figure, not the request. The upsert and its audit row are
// separate statements, not one transaction.

router.put('/tolerances/:key', canSetTolerance, async (req, res, next) => {
  try {
    const tile = tileFor(req.params.key);
    if (!tile) return res.status(404).json({ error: 'No board figure has that key.' });
    const { green_max, amber_max, reason } = req.body || {};
    const greenMax = Number(green_max), amberMax = Number(amber_max);
    if (!Number.isInteger(greenMax) || !Number.isInteger(amberMax) || greenMax < 0 || amberMax < 0) {
      return res.status(400).json({ error: 'Green and amber limits must be whole numbers, 0 or more.' });
    }
    if (greenMax > amberMax) return res.status(400).json({ error: 'The green limit cannot be above the amber limit: green is the better end.' });
    if (!reason || !String(reason).trim()) return res.status(400).json({ error: 'Say why this tolerance was chosen.' });

    const { rows: before } = await query(`SELECT green_max::float, amber_max::float FROM metric_tolerances WHERE metric_key = $1`, [tile.key]);
    const { rows: [row] } = await query(
      `INSERT INTO metric_tolerances (metric_key, direction, green_max, amber_max, reason, set_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (metric_key) DO UPDATE SET green_max = EXCLUDED.green_max, amber_max = EXCLUDED.amber_max,
         reason = EXCLUDED.reason, set_by = EXCLUDED.set_by, set_at = now()
       RETURNING id, metric_key, direction, green_max::float AS green_max, amber_max::float AS amber_max, reason, set_at`,
      [tile.key, tile.direction, greenMax, amberMax, String(reason).trim(), req.user.id]);
    await query(
      `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, human_narrative)
       VALUES ($1, $2, 'metric_tolerances', $3, $4, $5)`,
      [req.user.id, before.length ? 'update' : 'create', row.id, tile.key,
       `Tolerance for ${tile.key}: ${describe(before[0])} → ${describe(row)}. Reason: ${row.reason}`]);
    res.json({ tolerance: row });
  } catch (err) { next(err); }
});

// DELETE: 204; 404 unknown figure, or no tolerance set for it. Audited.
router.delete('/tolerances/:key', canSetTolerance, async (req, res, next) => {
  try {
    const tile = tileFor(req.params.key);
    if (!tile) return res.status(404).json({ error: 'No board figure has that key.' });
    const { rows: [gone] } = await query(
      `DELETE FROM metric_tolerances WHERE metric_key = $1
       RETURNING id, green_max::float AS green_max, amber_max::float AS amber_max`, [tile.key]);
    if (!gone) return res.status(404).json({ error: 'No tolerance is set for that figure.' });
    await query(
      `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, human_narrative)
       VALUES ($1, 'delete', 'metric_tolerances', $2, $3, $4)`,
      [req.user.id, gone.id, tile.key, `Tolerance for ${tile.key} cleared (was ${describe(gone)}).`]);
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
