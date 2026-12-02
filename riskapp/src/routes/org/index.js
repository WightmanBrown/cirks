'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// /api/v1/org — organisation-wide settings held in the single org_config row.
//
// Routes:
//   GET  /org/phase            setup or operational? (any signed-in user)
//   POST /org/go-operational   end the setup phase, one way (security_consultant only)
//   GET  /org/risk-appetite    action threshold and acceptance limits (risk_appetite.write)
//   PUT  /org/risk-appetite    change them, with a reason (risk_appetite.write: admin, siro)
//
// Tables: reads and writes org_config; reads users and risks; writes audit_log.
//
// Audit: go-operational writes its audit_log row inside the stored function
// go_operational(); the risk-appetite PUT writes its own audit_log row here,
// with the before and after values and the reason. Neither uses withActor.
//
// Surprise: go-operational calls refreshFromDb(), which reloads the whole
// in-memory permission matrix (auth/permissions.js), so the consultant's
// setup-only write capabilities stop working at once, without a restart.

const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const { query }    = require('../../db/pool');
const { refreshFromDb, requireCapability } = require('../../auth/permissions');

const router = Router();
router.use(authenticate);

// ── GET /org/phase ──────────────────────────────────────────────────────────────
// Setup-vs-operational state. Readable by any authenticated user so the UI can
// reflect the phase (and the security_consultant can see/flip it). Returns the
// org name for context.
// Returns { org_name, setup_phase_active, setup_completed_at }; 404 if the
// org_config row is missing (a broken install).
router.get('/phase', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT org_name, setup_phase_active, setup_completed_at FROM org_config LIMIT 1`
    );
    if (!rows.length) return res.status(404).json({ error: 'Org config not found.' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ── POST /org/go-operational ──────────────────────────────────────────────────
// One-way transition from setup to operational. Consultant-only by design (the
// security_consultant owns onboarding); after this the consultant's exception
// authority drops to risk_analyst level. Idempotency is enforced inside
// go_operational() — a second call raises 'already operational' → 409.
// The check is on the ACTIVE role (req.user.role), not a capability, so it
// cannot be granted to another role from the admin permission matrix.
// No body. Returns 200 with the same shape as GET /org/phase. 403 for any other
// role. go_operational() flips setup_phase_active, stamps setup_completed_at
// and writes the audit_log row in one statement.
router.post('/go-operational', async (req, res, next) => {
  try {
    if (req.user.role !== 'security_consultant') {
      return res.status(403).json({
        error: 'Only the security consultant can move the organisation to operational.',
      });
    }
    await query(`SELECT go_operational($1)`, [req.user.id]);
    // Refresh the in-memory permission cache so setup-phase-only capabilities
    // (e.g. the consultant's write authority) lapse immediately, without a restart.
    await refreshFromDb();
    const { rows } = await query(
      `SELECT org_name, setup_phase_active, setup_completed_at FROM org_config LIMIT 1`
    );
    res.status(200).json(rows[0]);
  } catch (err) {
    if ((err.message || '').toLowerCase().includes('already operational')) {
      return res.status(409).json({ error: 'The organisation is already operational.' });
    }
    next(err);
  }
});

// ── Risk appetite (v171) ────────────────────────────────────────────────────────
// The action threshold (a risk scoring this or more must be treated) and the two
// acceptance limits, set by the SIRO or admin (risk_appetite.write) with a reason.
// GET also gives the active risks by score, so the page can say what a new
// threshold would mean before it is saved.
const canSetAppetite = requireCapability('risk_appetite.write');

// APPETITE_SQL: the current appetite, renamed to the field names the page uses,
// plus who last set it. org_config has one row, hence LIMIT 1.
const APPETITE_SQL = `
  SELECT o.mandatory_action_score AS action_threshold,
         o.exception_accept_analyst_max AS analyst_max,
         o.exception_accept_owner_max AS owner_max,
         o.risk_appetite_reason AS reason, o.risk_appetite_set_at AS set_at,
         u.full_name AS set_by_name
    FROM org_config o LEFT JOIN users u ON u.id = o.risk_appetite_set_by LIMIT 1`;

// Risks marked "no action required" that a threshold of $1 would catch.
const CONFLICTS_SQL = `
  SELECT r.id AS risk_id, r.risk_score AS score, s.name AS system_name, t.name AS threat_name
    FROM risks r JOIN systems s ON s.id = r.system_id JOIN threats t ON t.id = r.threat_id
   WHERE r.is_active AND r.no_action_required AND r.risk_score >= $1
   ORDER BY r.risk_score DESC, s.name, t.name`;

// One-line plain-English summary of an appetite row, for the audit narrative.
const describeAppetite = (a) =>
  `action threshold ${a.action_threshold}, analyst accepts up to ${a.analyst_max}, risk owner up to ${a.owner_max}`;

// GET /org/risk-appetite → { appetite: {action_threshold, analyst_max, owner_max,
// reason, set_at, set_by_name}, by_score: [{ score, risks, no_action_required }] }
// by_score counts the ACTIVE risks at each score (1–25), and how many of those
// are marked "no action required", so the page can preview a new threshold.
// Guarded by the WRITE capability: only those who can change it can view it
// here. 404 when org_config is missing.
router.get('/risk-appetite', canSetAppetite, async (req, res, next) => {
  try {
    const [{ rows: [appetite] }, { rows: byScore }] = await Promise.all([
      query(APPETITE_SQL),
      query(`SELECT risk_score AS score, count(*)::int AS risks,
                    count(*) FILTER (WHERE no_action_required)::int AS no_action_required
               FROM risks WHERE is_active GROUP BY risk_score ORDER BY risk_score`),
    ]);
    if (!appetite) return res.status(404).json({ error: 'Org config not found.' });
    res.json({ appetite, by_score: byScore });
  } catch (err) { next(err); }
});

// PUT /org/risk-appetite  body: { action_threshold, analyst_max, owner_max, reason }
// Risk scores run 1–25 (likelihood 1–5 × impact 1–5). The rules, each a 400:
//   - all three are whole numbers 1–25 (strings like "12" are accepted);
//   - analyst_max < action_threshold: an analyst may only accept risks the
//     organisation does not require to be treated;
//   - owner_max >= action_threshold: a risk owner must be able to accept any
//     risk the threshold catches;
//   - a non-blank reason.
// 409 { error, conflicts: [...] } when an active risk marked "no action
// required" scores at or above the new threshold (see CONFLICTS_SQL).
// Returns { appetite } as now saved.
router.put('/risk-appetite', canSetAppetite, async (req, res, next) => {
  try {
    const { action_threshold, analyst_max, owner_max, reason } = req.body || {};
    // want: the three proposed numbers. Number() turns a missing value into NaN,
    // which fails the integer check below.
    const want = { action_threshold: Number(action_threshold), analyst_max: Number(analyst_max), owner_max: Number(owner_max) };
    if (Object.values(want).some((v) => !Number.isInteger(v) || v < 1 || v > 25)) {
      return res.status(400).json({ error: 'Each number must be a whole risk score from 1 to 25.' });
    }
    if (want.analyst_max >= want.action_threshold) {
      return res.status(400).json({ error: 'A risk analyst may accept only risks below the action threshold.' });
    }
    if (want.owner_max < want.action_threshold) {
      return res.status(400).json({ error: 'A risk owner must be able to accept at least up to the action threshold.' });
    }
    if (!reason || !String(reason).trim()) return res.status(400).json({ error: 'Say why the risk appetite is being changed.' });

    const { rows: [before] } = await query(APPETITE_SQL);
    // Refused, naming the risks, while any marked "no action required" would sit
    // at or above the new threshold (owner, 2026-11-04). The check is inside the
    // UPDATE so a risk marked between check and write cannot slip through.
    const { rowCount } = await query(
      `UPDATE org_config SET mandatory_action_score = $1, exception_accept_analyst_max = $2,
              exception_accept_owner_max = $3, risk_appetite_reason = $4,
              risk_appetite_set_by = $5, risk_appetite_set_at = now(), updated_at = now()
        WHERE NOT EXISTS (SELECT 1 FROM risks r WHERE r.is_active AND r.no_action_required AND r.risk_score >= $1)`,
      [want.action_threshold, want.analyst_max, want.owner_max, String(reason).trim(), req.user.id]);
    // No row updated means the NOT EXISTS failed: fetch the blocking risks to
    // name them. (It would also be 0 if org_config had no row at all; that case
    // is reported the same way, with an empty conflicts list.)
    if (!rowCount) {
      const { rows: conflicts } = await query(CONFLICTS_SQL, [want.action_threshold]);
      return res.status(409).json({
        error: `${conflicts.length === 1 ? 'One risk is' : `${conflicts.length} risks are`} marked "no action required" and would be at or above the new threshold. Give each a treatment decision first.`,
        conflicts,
      });
    }
    const { rows: [after] } = await query(APPETITE_SQL);
    // Audit row written here, after the change; not in the same transaction, so
    // if this insert failed the new appetite would stand without its audit row.
    await query(
      `INSERT INTO audit_log (user_id, action, entity_type, entity_label, human_narrative)
       VALUES ($1, 'update', 'org_config', 'risk appetite', $2)`,
      [req.user.id, `Risk appetite: ${describeAppetite(before)} → ${describeAppetite(after)}. Reason: ${after.reason}`]);
    res.json({ appetite: after });
  } catch (err) { next(err); }
});

module.exports = router;
