'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// /api/v1/threats — the threat catalogue (things that could go wrong, e.g.
// "ransomware"), which threats are identified against which systems, and which
// controls are known to mitigate each threat.
//
// Routes:
//   GET    /threats                          list active threats (?q= &category=)
//   GET    /threats/:id                      one threat + the systems it is identified on
//   GET    /threats/:id/controls             controls linked to the threat (catalogue)
//   POST   /threats/:id/controls             link a control      (controls.write)
//   DELETE /threats/:id/controls/:controlId  unlink a control    (controls.write)
//   POST   /threats/:id/systems              identify on a system (risks.write)
//   DELETE /threats/:id/systems/:systemId    un-identify          (risks.write)
//   POST   /threats                          create               (threats.write)
//   PUT    /threats/:id                      edit (full replace)  (threats.write)
//   DELETE /threats/:id                      archive (soft delete) (threats.write)
//
// threats.read: most roles. threats.write: admin, ciso, risk_analyst,
// security_consultant (setup phase only). controls.write and risks.write:
// admin, ciso, risk_analyst. Nothing here is department-scoped.
//
// Tables: writes threats, control_threats (control <-> threat catalogue) and
// system_threats (threat identified on a system). Reads risks, systems,
// departments, users, org_config, controls, system_controls, the views
// v_control_status / v_control_reference, delivery_patterns and
// delivery_pattern_objectives.
//
// Triggers worth knowing: changing a threat's probability_c/i/a fires
// trg_threat_probability_signal (raises probability signals for the analysts);
// deleting a control_threats row fires the v121 trigger that audits the unlink
// and withdraws planned work. Only that DELETE uses withActor; the other
// writes here are not attributed in audit_log. settleAfterWrite (below) runs
// settle_system_security() after every successful write.
//
// The :id params are not checked by uuidParam: a malformed id is a database
// error (500).
//
const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const { query, withActor } = require('../../db/pool');

const router = Router();
router.use(authenticate);
// v152: a write here can change what a security solution delivers.
router.use(require('../../middleware/settleAfterWrite'));

const VALID_CATEGORIES = new Set(['accidental', 'deliberate', 'environmental']);
const VALID_SOURCES    = new Set(['internal', 'external', 'natural']);

const canView  = requireCapability('threats.read');
const canWrite = requireCapability('threats.write');
// Editing the control↔threat catalogue is governed by controls.write — the same
// capability that gates the control-side linking (POST /controls/:id/threats),
// so the catalogue has one owner regardless of which side you curate it from.
const canWriteControlLink = requireCapability('controls.write');
// Identifying that a threat applies to a system is a RISK-REGISTER act, not
// catalogue curation — it declares an exposure that someone will have to
// assess. Gated on risks.write accordingly, not threats.write.
const canIdentify = requireCapability('risks.write');

// ── helpers ──────────────────────────────────────────────────────────────────

// Parse a likelihood from the request. Returns null for "not given" (undefined,
// null or ''), undefined for an invalid value (callers turn that into a 400),
// otherwise the whole number 1–5. parseInt is lenient: '2.7' gives 2 and '3x'
// gives 3.
function validateProbability(p) {
  if (p === undefined || p === null || p === '') return null;
  const n = parseInt(p);
  if (isNaN(n) || n < 1 || n > 5) return undefined;
  return n;
}

// ── GET /threats?q=&category= ────────────────────────────────────────────────
// q matches name or description (case-insensitive, contains). category is not
// validated: an unknown value is a database enum error (500).
// Returns { threats: [...] } with usage_count = active risks on each threat.

router.get('/', canView, async (req, res, next) => {
  try {
    const { q, category } = req.query;
    const conditions = ['t.is_active = TRUE'];
    const params     = [];

    if (q && q.trim()) {
      params.push(`%${q.trim()}%`);
      conditions.push(`(t.name ILIKE $${params.length} OR t.description ILIKE $${params.length})`);
    }
    if (category) {
      params.push(category);
      conditions.push(`t.threat_category = $${params.length}`);
    }

    const { rows } = await query(
      `SELECT t.id, t.name, t.description, t.threat_category, t.source,
              t.reference_code,
              t.probability_c, t.probability_i, t.probability_a,
              t.default_baseline_probability,
              t.created_at, t.updated_at,
              (SELECT COUNT(*) FROM risks r
                WHERE r.threat_id = t.id AND r.is_active = TRUE)::int AS usage_count
       FROM threats t
       WHERE ${conditions.join(' AND ')}
       ORDER BY t.threat_category, t.name`,
      params
    );

    res.json({ threats: rows });
  } catch (err) { next(err); }
});

// ── GET /threats/:id ─────────────────────────────────────────────────────────
// Returns the threat (active or archived) with probability_set_by_name,
// usage_count and systems: [...] (see below). 404 when not found.

router.get('/:id', canView, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT t.id, t.name, t.description, t.threat_category, t.source,
              t.reference_code, t.parent_threat_id,
              t.probability_c, t.probability_i, t.probability_a,
              t.default_baseline_probability,
              t.probability_notes,
              t.probability_set_at,
              u_p.full_name AS probability_set_by_name,
              t.is_active, t.created_at, t.updated_at,
              (SELECT COUNT(*) FROM risks r
                WHERE r.threat_id = t.id AND r.is_active = TRUE)::int AS usage_count
       FROM threats t
       LEFT JOIN users u_p ON u_p.id = t.probability_set_by
       WHERE t.id = $1`,
      [req.params.id]
    );

    if (!rows.length) return res.status(404).json({ error: 'Threat not found.' });

    // The systems this threat is IDENTIFIED against, each with its assessment
    // state. `assessed` is derived (an active risk exists for the pair), never
    // stored — see docs/threat-identification.md. `stale` compares the age of
    // the identification against the organisation's own longest acceptable gap
    // between SWG reviews: an exposure that has outlived a full cycle without
    // being assessed can no longer be explained as "we haven't met yet".
    // `can_unlink` mirrors the DELETE guard so the UI can hide the button
    // rather than offer an action the API will refuse.
    const { rows: systems } = await query(
      `SELECT sys.id, sys.name, sys.is_shared,
              d.id          AS department_id,
              d.name        AS department_name,
              st.added_at,
              au.full_name  AS added_by_name,
              r.id          AS risk_id,
              r.risk_score,
              r.validation_status,
              (r.id IS NOT NULL) AS assessed,
              -- risk_c / risk_i / risk_a are the per-dimension scores
              -- (likelihood x impact) the risks trigger keeps up to date.
              -- Where the risk sits on the grid: the dimension driving its score
              -- (as GET /systems/:id threats), for the threat's picture.
              CASE WHEN r.id IS NULL THEN NULL
                   WHEN r.risk_c >= GREATEST(r.risk_i, r.risk_a) THEN r.probability_c
                   WHEN r.risk_i >= r.risk_a THEN r.probability_i ELSE r.probability_a END AS grid_likelihood,
              CASE WHEN r.id IS NULL THEN NULL
                   WHEN r.risk_c >= GREATEST(r.risk_i, r.risk_a) THEN sys.impact_c
                   WHEN r.risk_i >= r.risk_a THEN sys.impact_i ELSE sys.impact_a END AS grid_impact,
              -- stale: identified, never assessed, and older than the longest
              -- gap the organisation allows between SWG meetings.
              (r.id IS NULL
                AND st.added_at < now() - make_interval(days => oc.meeting_max_interval_days)) AS stale,
              NOT EXISTS (SELECT 1 FROM risks rr
                           WHERE rr.system_id = sys.id AND rr.threat_id = st.threat_id) AS can_unlink
         FROM system_threats st
         JOIN systems sys ON sys.id = st.system_id AND sys.is_active = TRUE
         LEFT JOIN departments d ON d.id = sys.department_id
         LEFT JOIN users au ON au.id = st.added_by
         LEFT JOIN risks r ON r.system_id = st.system_id
                          AND r.threat_id = st.threat_id AND r.is_active = TRUE
         CROSS JOIN org_config oc
        WHERE st.threat_id = $1
        ORDER BY (r.id IS NOT NULL), sys.name`,
      [req.params.id]
    );

    res.json({ ...rows[0], systems });
  } catch (err) { next(err); }
});

// ── GET /threats/:id/controls ─────────────────────────────────────────────────
// The control "catalogue" for a threat: every control linked to it via
// control_threats. This is the threat→control knowledge built up as analysts
// attach controls to risks (POST /risks/:id/controls writes both system_controls
// and control_threats). Reusable as a source of suggestions in the risk-detail
// mitigating-controls dialog and as a "what are my options?" view on the threat.
// Returns { controls: [...] }, each with link_id + notes (the control_threats
// row), its status and framework reference, on_systems (its state on each
// active system the threat is identified on) and solutions (the security
// solutions that can deliver it). 404 when the threat does not exist.
router.get('/:id/controls', canView, async (req, res, next) => {
  try {
    const { rows: threatRows } = await query('SELECT id FROM threats WHERE id = $1', [req.params.id]);
    if (!threatRows.length) return res.status(404).json({ error: 'Threat not found.' });

    const { rows } = await query(
      `SELECT c.id, c.title, c.control_type,
              c.effectiveness, c.effectiveness_supporting, (SELECT vcs.status FROM v_control_status vcs WHERE vcs.control_id = c.id) AS status,
              (SELECT vcr.framework FROM v_control_reference vcr WHERE vcr.control_id = c.id) AS framework,
              (SELECT vcr.framework_ref FROM v_control_reference vcr WHERE vcr.control_id = c.id) AS framework_ref,
              c.reference_code,
              ct.id AS link_id, ct.notes,
              -- Its state on each system the threat is identified against, for
              -- the threat's picture (owner, 2026-11-19): which of them it
              -- protects. A system with no row for it has it not recorded.
              COALESCE((SELECT json_agg(json_build_object('system_id', s.id, 'system_name', s.name,
                                                          'status', COALESCE(sc.status::text, 'not_recorded'))
                                        ORDER BY s.name)
                          FROM system_threats st
                          JOIN systems s ON s.id = st.system_id AND s.is_active
                          LEFT JOIN system_controls sc ON sc.system_id = s.id AND sc.control_id = c.id
                         WHERE st.threat_id = ct.threat_id), '[]'::json) AS on_systems,
              -- The security solutions delivering it (shared, v147): none means
              -- nothing can put it in place on a system.
              COALESCE((SELECT json_agg(json_build_object('id', dp.id, 'name', dp.name, 'kind', dp.kind,
                                                          'solution_pattern', dp.solution_pattern)
                                        ORDER BY dp.name)
                          FROM delivery_pattern_objectives dpo
                          JOIN delivery_patterns dp ON dp.id = dpo.pattern_id
                         WHERE dpo.control_id = c.id), '[]'::json) AS solutions
       FROM control_threats ct
       JOIN controls c ON c.id = ct.control_id
       WHERE ct.threat_id = $1
       ORDER BY c.title ASC`,
      [req.params.id]
    );
    res.json({ controls: rows });
  } catch (err) { next(err); }
});

// ── POST /threats/:id/controls ────────────────────────────────────────────────
// Deliberately curate the catalogue from the threat side: declare that a control
// mitigates this threat (writes control_threats). Mirrors POST /controls/:id/threats.
// This is catalogue knowledge only — it does NOT deploy the control on any system.
// Body: { control_id (required), notes? }. Returns 201 with the new link (the
// same fields as a GET /:id/controls row, without on_systems/solutions).
// 400 no control_id; 409 already linked (23505 unique violation); 404 unknown
// control or threat (23503 foreign key violation).
router.post('/:id/controls', canWriteControlLink, async (req, res, next) => {
  try {
    const { control_id, notes } = req.body || {};
    if (!control_id) return res.status(400).json({ error: 'control_id is required.' });

    await query(
      `INSERT INTO control_threats (control_id, threat_id, notes, created_by)
       VALUES ($1, $2, $3, $4)`,
      [control_id, req.params.id, notes?.trim() || null, req.user.id]
    );

    const { rows } = await query(
      `SELECT c.id, c.title, c.control_type,
              c.effectiveness, c.effectiveness_supporting, (SELECT vcs.status FROM v_control_status vcs WHERE vcs.control_id = c.id) AS status,
              (SELECT vcr.framework FROM v_control_reference vcr WHERE vcr.control_id = c.id) AS framework,
              (SELECT vcr.framework_ref FROM v_control_reference vcr WHERE vcr.control_id = c.id) AS framework_ref,
              ct.id AS link_id, ct.notes
       FROM control_threats ct
       JOIN controls c ON c.id = ct.control_id
       WHERE ct.threat_id = $1 AND ct.control_id = $2`,
      [req.params.id, control_id]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'This control is already linked to the threat.' });
    if (err.code === '23503') return res.status(404).json({ error: 'Control or threat not found.' });
    next(err);
  }
});

// ── DELETE /threats/:id/controls/:controlId ───────────────────────────────────
// Remove a control from this threat's catalogue. NOTE: because a risk's mitigating
// controls are derived as system_controls ∩ control_threats, removing the link
// also stops the control surfacing as mitigating on risks for this threat.
// Returns 204; 404 when there was no such link.
router.delete('/:id/controls/:controlId', canWriteControlLink, async (req, res, next) => {
  try {
    // withActor so the 0121 trigger can attribute both the audit row and the
    // withdrawal of the planned work to the person who made the decision. With
    // a bare query() it fires as `unattributed`, which is exactly the outcome
    // that made the original unlink untraceable.
    const { rowCount } = await withActor(req.user.id, (db) => db.query(
      `DELETE FROM control_threats WHERE threat_id = $1 AND control_id = $2`,
      [req.params.id, req.params.controlId]
    ));
    if (!rowCount) return res.status(404).json({ error: 'Control–threat link not found.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

// ── POST /threats/:id/systems ────────────────────────────────────────────────
// IDENTIFY that this threat applies to a system, without assessing it. This is
// the act that used to be possible only as a by-product of raising a risk (see
// docs/threat-identification.md): a statement about exposure, typically made in
// bulk across several systems by someone who will not be scoring it.
// The pair becomes "identified, not yet assessed" until a risk exists for it.
// Body: { system_id }. Returns 201 { system_id, system_name, assessed: false }.
// 400 no system_id; 404 unknown threat or inactive/unknown system; 409 already
// identified. An archived threat can still be identified (only existence is
// checked). Not wrapped in withActor and not audited.
router.post('/:id/systems', canIdentify, async (req, res, next) => {
  try {
    const { system_id } = req.body || {};
    if (!system_id) return res.status(400).json({ error: 'system_id is required.' });

    const { rows: threatRows } = await query('SELECT 1 FROM threats WHERE id = $1', [req.params.id]);
    if (!threatRows.length) return res.status(404).json({ error: 'Threat not found.' });
    const { rows: systemRows } = await query(
      'SELECT id, name FROM systems WHERE id = $1 AND is_active = TRUE', [system_id]);
    if (!systemRows.length) return res.status(404).json({ error: 'System not found.' });

    const { rowCount } = await query(
      `INSERT INTO system_threats (system_id, threat_id, added_by)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [system_id, req.params.id, req.user.id]
    );
    if (!rowCount) {
      return res.status(409).json({ error: 'This threat is already identified against that system.' });
    }
    res.status(201).json({ system_id, system_name: systemRows[0].name, assessed: false });
  } catch (err) { next(err); }
});

// ── DELETE /threats/:id/systems/:systemId ────────────────────────────────────
// UN-identify. This has exactly one legitimate meaning — someone linked the
// wrong thing — so it is a hard delete, not a retirement: an erasure must not
// appear in management information as an outcome.
//
// The guard is what makes that safe. Once ANY risk has existed for the pair,
// active or inactive, deleting the link would orphan the history that refers to
// it. From that point the exposure can only be ended through the risk itself
// (POST /risks/:id/retire with 'no_longer_applies'), which keeps the trail
// coherent. The mistake path therefore stays open exactly as long as it is
// genuinely a mistake.
// Returns 204. 409 { error, risk_id } when any risk (active or retired) exists
// for the pair; 404 when the pair was not identified.
router.delete('/:id/systems/:systemId', canIdentify, async (req, res, next) => {
  try {
    const { rows: risks } = await query(
      `SELECT id, is_active FROM risks WHERE system_id = $1 AND threat_id = $2 LIMIT 1`,
      [req.params.systemId, req.params.id]
    );
    if (risks.length) {
      return res.status(409).json({
        error: risks[0].is_active
          ? 'This threat has been assessed on that system. Retire the risk instead — an assessed exposure ends through its risk, not by unlinking.'
          : 'A risk has previously existed for this pair, so the link is part of the audit trail and cannot be removed.',
        risk_id: risks[0].id,
      });
    }

    const { rowCount } = await query(
      `DELETE FROM system_threats WHERE system_id = $1 AND threat_id = $2`,
      [req.params.systemId, req.params.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'This threat is not identified against that system.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

// ── POST /threats ────────────────────────────────────────────────────────────
// Body: { name, threat_category (both required), source? (default 'external'),
// description?, reference_code?, probability_c/i/a? (1–5, default 3 each),
// default_baseline_probability? (1–5 or empty), probability_notes? }.
// Returns 201 { id }. 400 for invalid values; 409 for a duplicate name.

router.post('/', canWrite, async (req, res, next) => {
  try {
    const {
      name, description,
      threat_category, source,
      reference_code,
      probability_c, probability_i, probability_a,
      default_baseline_probability,
      probability_notes,
    } = req.body || {};

    if (!name?.trim())                       return res.status(400).json({ error: 'name is required.' });
    if (!threat_category || !VALID_CATEGORIES.has(threat_category)) {
      return res.status(400).json({ error: `threat_category must be one of: ${[...VALID_CATEGORIES].join(', ')}.` });
    }
    const src = source || 'external';
    if (!VALID_SOURCES.has(src)) {
      return res.status(400).json({ error: `source must be one of: ${[...VALID_SOURCES].join(', ')}.` });
    }

    const pC = validateProbability(probability_c) ?? 3;
    const pI = validateProbability(probability_i) ?? 3;
    const pA = validateProbability(probability_a) ?? 3;
    if (pC === undefined || pI === undefined || pA === undefined) {
      return res.status(400).json({ error: 'Likelihoods must be integers 1–5.' });
    }
    const baseline = validateProbability(default_baseline_probability);
    if (baseline === undefined) {
      return res.status(400).json({ error: 'default_baseline_probability must be 1–5 or empty.' });
    }

    const { rows } = await query(
      `INSERT INTO threats (
         name, description, threat_category, source, reference_code,
         probability_c, probability_i, probability_a,
         default_baseline_probability, probability_notes,
         probability_set_by, probability_set_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
       RETURNING id`,
      [
        name.trim(),
        description?.trim() || null,
        threat_category,
        src,
        reference_code?.trim() || null,
        pC, pI, pA,
        baseline,
        probability_notes?.trim() || null,
        req.user.id,
      ]
    );
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'A threat with this name already exists.' });
    }
    next(err);
  }
});

// ── PUT /threats/:id ─────────────────────────────────────────────────────────
// Same body as POST, but source is required here (no default). It is a FULL
// replace: a field left out is cleared, and a likelihood left out is reset to
// 3 — which counts as a probability change and fires the probability-signal
// trigger. Returns 204. 400 invalid values; 404 unknown or archived threat;
// 409 duplicate name.

router.put('/:id', canWrite, async (req, res, next) => {
  try {
    const {
      name, description,
      threat_category, source,
      reference_code,
      probability_c, probability_i, probability_a,
      default_baseline_probability,
      probability_notes,
    } = req.body || {};

    if (!name?.trim())                       return res.status(400).json({ error: 'name is required.' });
    if (!threat_category || !VALID_CATEGORIES.has(threat_category)) {
      return res.status(400).json({ error: `threat_category must be one of: ${[...VALID_CATEGORIES].join(', ')}.` });
    }
    if (!VALID_SOURCES.has(source)) {
      return res.status(400).json({ error: `source must be one of: ${[...VALID_SOURCES].join(', ')}.` });
    }

    const pC = validateProbability(probability_c) ?? 3;
    const pI = validateProbability(probability_i) ?? 3;
    const pA = validateProbability(probability_a) ?? 3;
    if (pC === undefined || pI === undefined || pA === undefined) {
      return res.status(400).json({ error: 'Likelihoods must be integers 1–5.' });
    }
    const baseline = validateProbability(default_baseline_probability);
    if (baseline === undefined) {
      return res.status(400).json({ error: 'default_baseline_probability must be 1–5 or empty.' });
    }

    // Did probabilities change? If so, stamp probability_set_by/at.
    const { rows: existing } = await query(
      `SELECT probability_c, probability_i, probability_a FROM threats WHERE id = $1 AND is_active = TRUE`,
      [req.params.id]
    );
    if (!existing.length) return res.status(404).json({ error: 'Threat not found.' });
    const probChanged = existing[0].probability_c !== pC
                     || existing[0].probability_i !== pI
                     || existing[0].probability_a !== pA;

    const { rowCount } = await query(
      `UPDATE threats SET
         name             = $2,
         description      = $3,
         threat_category  = $4,
         source           = $5,
         reference_code   = $6,
         probability_c    = $7,
         probability_i    = $8,
         probability_a    = $9,
         default_baseline_probability = $10,
         probability_notes = $11,
         probability_set_by = CASE WHEN $12 THEN $13 ELSE probability_set_by END,
         probability_set_at = CASE WHEN $12 THEN NOW()  ELSE probability_set_at END
       WHERE id = $1 AND is_active = TRUE`,
      [
        req.params.id,
        name.trim(),
        description?.trim() || null,
        threat_category,
        source,
        reference_code?.trim() || null,
        pC, pI, pA,
        baseline,
        probability_notes?.trim() || null,
        probChanged,
        req.user.id,
      ]
    );
    if (!rowCount) return res.status(404).json({ error: 'Threat not found.' });
    res.status(204).end();
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'A threat with this name already exists.' });
    }
    next(err);
  }
});

// ── DELETE /threats/:id ──────────────────────────────────────────────────────
// Soft-delete (is_active = FALSE). Refuses if any active risks reference this
// threat — those risks would have to be archived first.
// Returns 204; 409 while active risks use it; 404 unknown or already archived.
// Its system identifications and control links are kept.

router.delete('/:id', canWrite, async (req, res, next) => {
  try {
    const { rows: usage } = await query(
      `SELECT COUNT(*)::int AS n FROM risks WHERE threat_id = $1 AND is_active = TRUE`,
      [req.params.id]
    );
    if (usage[0].n > 0) {
      return res.status(409).json({
        error: `Cannot archive: ${usage[0].n} active risk${usage[0].n !== 1 ? 's' : ''} reference this threat. Archive those first.`,
      });
    }

    const { rowCount } = await query(
      `UPDATE threats SET is_active = FALSE WHERE id = $1 AND is_active = TRUE`,
      [req.params.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Threat not found.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
