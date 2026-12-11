'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// A system's security, as the architecture sees it (v148,
// docs/system-security-view.md §4.5–§4.6 and §6):
//
//   GET    /systems/:id/security                       what it is, what it wants and why
//   PUT    /systems/:id/solution-choices/:controlId    choose a solution for an objective
//   DELETE /systems/:id/solution-choices/:controlId
//   GET    /systems/:id/builds/:buildId/apply          what applying a build would do
//   POST   /systems/:id/builds/:buildId/apply          { status, confirm_overlap?, set_pattern? } — copy it on;
//          409 pattern_mismatch when the build and the system follow different
//          patterns; set_pattern takes the build's pattern for a system with
//          none (decisions 21–22);
//          409 build_overlaps when it would answer a once-only question again
//          (a second operating system, a second place it runs) and
//          confirm_overlap is not true (decision 24, docs/system-patterns.md)
//
// Choosing and applying are edits to the system, so they take systems.write and
// the department seat (assertWriteScope) — the IAM for their own department.
//
// "Report only" is no longer the whole story: since v152 an objective's status
// on a system follows the security solution in use there, so choosing a
// solution, or applying a build (which records components with a stated
// status), can change statuses — and, through them, risk scores and
// remediation candidates — once settle_system_security() runs after the write
// (middleware/settleAfterWrite, mounted in ./index.js). GET /:id/security also
// calls settle_system_security($1) itself before reading.
//
// Tables read: systems, controls, delivery_patterns, delivery_pattern_parts,
//   delivery_pattern_objectives, control_components, system_components,
//   system_solution_choices, system_builds, system_build_components, risks,
//   control_threats, system_threats, threats, users, and the views
//   v_system_wanted_solutions, v_system_wanted_objectives,
//   v_system_control_delivery, v_component_state.
// Tables written: system_solution_choices, system_components, systems
//   (system_pattern, when a build's pattern is taken), audit_log (written here
//   directly; entity_type 'system_security', or 'system' for a pattern change).
//   All writes run in withActor.

const { query, withActor } = require('../../db/pool');
const { assertWriteScope }  = require('../../auth/scoping');
const { neededComponentsSql } = require('../../lib/neededComponents');
const { buildOverlaps, patternOf } = require('../../lib/systemPatterns');

// Checked before a UUID reaches Postgres, so a bad id is a 400, not a 500.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A build's components are copied with a status the person states (§4.4). There
// is no default: `unknown` makes every one a mandatory remediation candidate.
const APPLY_STATUSES = ['operational', 'degraded', 'missing', 'unknown'];

// Middleware: 400 'Invalid <name>.' unless each named route parameter is a UUID.
function guard(...names) {
  return (req, res, next) => {
    for (const paramName of names) {
      if (!UUID_RE.test(req.params[paramName] || '')) return res.status(400).json({ error: `Invalid ${paramName}.` });
    }
    return next();
  };
}

// Write one audit_log row about a system's security record, in the caller's
// transaction. action is the audit_action enum value ('create'/'update'/'delete').
async function audit(db, userId, systemId, label, action, narrative) {
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, human_narrative)
     VALUES ($1, $2, 'system_security', $3, $4, $5)`, [userId, action, systemId, label, narrative]);
}

// SQL fragment: a JSON array of a solution's parts with each part's state ON
// THIS SYSTEM ($1 of the enclosing query). patternExpr is the SQL expression
// for the solution's id (always a column name from our own code, never input).
// Where the part lives decides where its state is read:
//   on_system — the component's row on this system;
//   service   — the component's row on the named security-service system;
//   otherwise (organisation) — the catalogue state, the same everywhere.
const PARTS_SQL = (patternExpr) => `
  COALESCE((SELECT json_agg(json_build_object(
              'component_id', cc.id, 'component_name', cc.name, 'location', pp.location,
              'service_system_name', ss.name,
              'status', CASE pp.location
                          WHEN 'on_system' THEN (SELECT x.status::text FROM system_components x
                                                  WHERE x.system_id = $1 AND x.component_id = pp.component_id)
                          WHEN 'service'   THEN (SELECT x.status::text FROM system_components x
                                                  WHERE x.system_id = pp.service_system_id AND x.component_id = pp.component_id)
                          ELSE (SELECT st.status FROM v_component_state st WHERE st.component_id = pp.component_id)
                        END) ORDER BY pp.location, cc.name)
              FROM delivery_pattern_parts pp
              JOIN control_components cc ON cc.id = pp.component_id
              LEFT JOIN systems ss ON ss.id = pp.service_system_id
             WHERE pp.pattern_id = ${patternExpr}), '[]')`;

// Everything GET /:id/security returns: { solutions, objectives }.
//   solutions  — each security solution the system wants, with every reason
//                (architecture rule, trigger, objective), the objectives it
//                delivers and its parts' state here.
//   objectives — each objective the system wants, its state (conflict /
//                needs_solution / ...), the person's choice if any, the
//                candidate solutions and the threats on the system it counters.
async function systemSecurity(systemId) {
  // v150: a complete solution in place counts as chosen. Settled where it is
  // read, since completeness can change by many routes; writes the choice and
  // an audit row giving the reason. Idempotent.
  await query('SELECT settle_system_security($1)', [systemId]);
  // v178: the system profile is gone; what a system must record is its
  // pattern's slots, read on the system page from GET /systems/:id.
  const [solutions, objectives] = await Promise.all([
    // Each wanted solution once, with every reason it is wanted.
    query(`
      SELECT w.pattern_id, p.name AS pattern_name, p.kind,
             json_agg(json_build_object(
               'reason', w.reason, 'rule_id', w.rule_id, 'standard_name', w.standard_name,
               'trigger_component_name', w.trigger_component_name, 'trigger_pattern', w.trigger_pattern,
               'control_id', w.control_id, 'control_title', c.title, 'reference_code', c.reference_code)
               ORDER BY w.reason, w.standard_name, w.trigger_component_name) AS reasons,
             COALESCE((SELECT json_agg(json_build_object('id', oc.id, 'title', oc.title, 'reference_code', oc.reference_code)
                                       ORDER BY oc.reference_code, oc.title)
                         FROM delivery_pattern_objectives o JOIN controls oc ON oc.id = o.control_id
                        WHERE o.pattern_id = w.pattern_id), '[]') AS objectives,
             ${PARTS_SQL('w.pattern_id')} AS parts
        FROM v_system_wanted_solutions w
        JOIN delivery_patterns p ON p.id = w.pattern_id
        LEFT JOIN controls c ON c.id = w.control_id
       WHERE w.system_id = $1
       GROUP BY w.pattern_id, p.name, p.kind
       ORDER BY lower(p.name)`, [systemId]),
    // Each wanted objective: its state, the solutions that could deliver it, the
    // threats calling for it, and — a suggestion only — the solution in play.
    query(`
      SELECT w.control_id, c.title, c.reference_code, w.state, w.for_threat, w.recorded,
             w.pattern_ids, w.chosen_pattern_id,
             ch.notes AS choice_notes, ch.chosen_at, cu.full_name AS chosen_by_name, ch.source AS choice_source,
             -- The solution currently delivering it here, offered as a suggestion.
             (SELECT d.pattern_id FROM v_system_control_delivery d
               WHERE d.system_id = w.system_id AND d.control_id = w.control_id) AS suggested_pattern_id,
             COALESCE((SELECT json_agg(json_build_object('id', p.id, 'name', p.name, 'kind', p.kind) ORDER BY lower(p.name))
                         FROM delivery_pattern_objectives o JOIN delivery_patterns p ON p.id = o.pattern_id
                        WHERE o.control_id = w.control_id), '[]') AS solutions,
             COALESCE((SELECT json_agg(DISTINCT t.name)
                         FROM system_threats st
                         JOIN control_threats ct ON ct.threat_id = st.threat_id AND ct.control_id = w.control_id
                         JOIN threats t ON t.id = st.threat_id
                        WHERE st.system_id = w.system_id), '[]') AS threats
        FROM v_system_wanted_objectives w
        JOIN controls c ON c.id = w.control_id
        LEFT JOIN system_solution_choices ch ON ch.system_id = w.system_id AND ch.control_id = w.control_id
        LEFT JOIN users cu ON cu.id = ch.chosen_by
       WHERE w.system_id = $1
       -- Problems first: a conflict, then an objective with no solution.
       ORDER BY CASE w.state WHEN 'conflict' THEN 0 WHEN 'needs_solution' THEN 1 ELSE 2 END,
                c.reference_code, c.title`, [systemId]),
  ]);
  return {
    solutions: solutions.rows,
    objectives: objectives.rows,
  };
}

// What copying a build onto the system would add, and — if the copies are not
// operational — how many remediation candidates that creates on its risks.
// The build's pattern against the system's (decisions 21–23, docs/system-patterns.md):
//   match       both state the same pattern
//   mismatch    both state one and they differ: refused, a person decides which is wrong
//   offer       the build states one and the system none: offered, set only when confirmed
//   build_none  the build states none: allowed, with a warning of what is lost
function patternCheck(buildCode, systemCode) {
  // code + display name for a pattern code, or null.
  const words = (code) => (code ? { code, name: patternOf(code).name } : null);
  const state = !buildCode ? 'build_none'
    : !systemCode ? 'offer'
    : buildCode === systemCode ? 'match' : 'mismatch';
  return { state, build: words(buildCode), system: words(systemCode) };
}

// Work out what applying build buildId to system systemId would do, without
// doing it. db is either the pool-shaped { query } (preview) or a withActor
// client (apply, so the check and the write see the same data).
// Returns null if the build does not exist, else
//   { build, pattern, components, adding, overlaps, candidates_if_not_operational }.
// setPattern: whether an offered pattern is taken (decision 22). The preview
// assumes it is, so its overlaps are the ones the person will meet.
async function buildPreview(db, systemId, buildId, { setPattern = true } = {}) {
  const { rows: [build] } = await db.query('SELECT name, system_pattern FROM system_builds WHERE id = $1', [buildId]);
  if (!build) return null;
  const { rows: [sys] } = await db.query('SELECT system_pattern FROM systems WHERE id = $1', [systemId]);
  const pattern = patternCheck(build.system_pattern, sys?.system_pattern ?? null);
  const { rows: buildComponents } = await db.query(`
    SELECT cc.id, cc.name, cc.component_type, cc.instantiation, cc.roles,
           EXISTS (SELECT 1 FROM system_components x WHERE x.system_id = $1 AND x.component_id = cc.id) AS already
      FROM system_build_components bc JOIN control_components cc ON cc.id = bc.component_id
     WHERE bc.build_id = $2
     ORDER BY cc.component_type, cc.name`, [systemId, buildId]);
  // Ids of the build's components not yet on the system — the ones a copy adds.
  const adding = buildComponents.filter((c) => !c.already).map((c) => c.id);
  // Decision 24: a second build may answer a once-only question again.
  // Everything already recorded on the system (the LEFT JOINs keep the system
  // row even when it records nothing; those rows have id NULL and are dropped).
  const { rows: recorded } = await db.query(`
    SELECT cc.id, cc.name, cc.roles, x.slot_key, s.system_pattern
      FROM systems s
      LEFT JOIN system_components x ON x.system_id = s.id
      LEFT JOIN control_components cc ON cc.id = x.component_id
     WHERE s.id = $1`, [systemId]);
  // The pattern the overlap check should use: the system's own, or the
  // build's if it is about to be taken.
  const effective = sys?.system_pattern ?? (pattern.state === 'offer' && setPattern ? build.system_pattern : null);
  const overlaps = buildOverlaps(effective, recorded.filter((row) => row.id), buildComponents.filter((c) => !c.already));
  // A component that is not operational is a mandatory candidate on every active
  // risk whose threat a control needing it counters (the Build-from-gap rule).
  // Organisational components are never per-system candidates (v137).
  // pairs = distinct (risk, component) combinations, i.e. candidate items.
  const { rows: candidateCounts } = adding.length ? await db.query(`
    SELECT count(DISTINCT (r.id, n.component_id))::int AS pairs,
           count(DISTINCT r.id)::int AS risks,
           count(DISTINCT n.component_id)::int AS components
      FROM risks r
      JOIN control_threats ct ON ct.threat_id = r.threat_id
      JOIN ${neededComponentsSql('$1')} n ON n.control_id = ct.control_id
      JOIN control_components cc ON cc.id = n.component_id AND cc.instantiation IS DISTINCT FROM 'organisational'
     WHERE r.system_id = $1 AND r.is_active AND n.component_id = ANY($2::uuid[])`, [systemId, adding])
    : { rows: [{ pairs: 0, risks: 0, components: 0 }] };
  return {
    build: { id: buildId, name: build.name, system_pattern: build.system_pattern },
    pattern,
    components: buildComponents,
    adding: adding.length,
    overlaps,
    // Only if the copies are added as anything other than operational.
    candidates_if_not_operational: candidateCounts[0],
  };
}

module.exports = function mount(router, { canView, canCreate }) {
  // The system's security record (see systemSecurity above).
  // Returns: 200 { solutions, objectives }. Errors: 400 bad id, 404 no system.
  router.get('/:id/security', canView, guard('id'), async (req, res, next) => {
    try {
      const { rows } = await query('SELECT id FROM systems WHERE id = $1', [req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'System not found.' });
      res.json(await systemSecurity(req.params.id));
    } catch (err) { next(err); }
  });

  // Choose which security solution delivers an objective on this system.
  // Body: pattern_id (required, the solution), notes (optional).
  // Returns: 200 the refreshed security record (as GET /:id/security).
  // Errors: 400 no/invalid pattern_id; 400 the solution does not deliver the
  //   objective (a trigger raises hint 'choice_not_delivering'); 404 system,
  //   objective or solution not found; 403/404 seat check.
  router.put('/:id/solution-choices/:controlId', canCreate, guard('id', 'controlId'), async (req, res, next) => {
    const { pattern_id, notes } = req.body || {};
    if (!UUID_RE.test(pattern_id || '')) return res.status(400).json({ error: 'Choose a security solution.' });
    try {
      await assertWriteScope(req, { table: 'systems', id: req.params.id });
      const out = await withActor(req.user.id, async (db) => {
        // One row only if all three exist (a cross join of three single-row
        // lookups); previous = the solution chosen before, if any.
        const { rows: [ctx] } = await db.query(`
          SELECT s.name AS system_name, c.title, p.name AS pattern_name,
                 (SELECT op.name FROM system_solution_choices ch JOIN delivery_patterns op ON op.id = ch.pattern_id
                   WHERE ch.system_id = s.id AND ch.control_id = c.id) AS previous
            FROM systems s, controls c, delivery_patterns p
           WHERE s.id = $1 AND c.id = $2 AND p.id = $3`, [req.params.id, req.params.controlId, pattern_id]);
        if (!ctx) return { status: 404, error: 'System, control objective or security solution not found.' };
        await db.query(`
          INSERT INTO system_solution_choices (system_id, control_id, pattern_id, notes, chosen_by)
          VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (system_id, control_id) DO UPDATE
             SET pattern_id = EXCLUDED.pattern_id, notes = EXCLUDED.notes,
                 chosen_by = EXCLUDED.chosen_by, chosen_at = now(), source = 'person'`,
          [req.params.id, req.params.controlId, pattern_id,
           typeof notes === 'string' && notes.trim() ? notes.trim() : null, req.user.id]);
        // A person's choice replaces one counted automatically; `source` returns to
        // 'person' and the audit row below names who.
        await audit(db, req.user.id, req.params.id, ctx.system_name, ctx.previous ? 'update' : 'create',
          `${ctx.system_name}: "${ctx.pattern_name}" chosen for "${ctx.title}"`
          + (ctx.previous && ctx.previous !== ctx.pattern_name ? ` (was "${ctx.previous}")` : ''));
        return { ok: true };
      });
      if (out.error) return res.status(out.status).json({ error: out.error });
      res.json(await systemSecurity(req.params.id));
    } catch (err) {
      if (err?.hint === 'choice_not_delivering') return res.status(400).json({ error: 'That security solution does not deliver this control objective.' });
      next(err);
    }
  });

  // Withdraw a person's (or the automatic) choice for an objective on this system.
  // Returns: 200 the refreshed security record. Errors: 404 no choice recorded,
  //   403/404 seat check. If a solution is still complete in place,
  //   settle_system_security will count it as chosen again.
  router.delete('/:id/solution-choices/:controlId', canCreate, guard('id', 'controlId'), async (req, res, next) => {
    try {
      await assertWriteScope(req, { table: 'systems', id: req.params.id });
      const gone = await withActor(req.user.id, async (db) => {
        const { rows } = await db.query(`
          DELETE FROM system_solution_choices ch USING systems s, controls c, delivery_patterns p
           WHERE ch.system_id = $1 AND ch.control_id = $2 AND s.id = ch.system_id AND c.id = ch.control_id AND p.id = ch.pattern_id
           RETURNING s.name AS system_name, c.title, p.name AS pattern_name`, [req.params.id, req.params.controlId]);
        if (!rows.length) return false;
        await audit(db, req.user.id, req.params.id, rows[0].system_name, 'delete',
          `${rows[0].system_name}: choice of "${rows[0].pattern_name}" for "${rows[0].title}" withdrawn`);
        return true;
      });
      if (!gone) return res.status(404).json({ error: 'No choice is recorded for that objective.' });
      res.json(await systemSecurity(req.params.id));
    } catch (err) { next(err); }
  });

  // Preview applying a standard build. Guarded by systems.write, as only
  // someone who could apply it needs the preview; no seat check (read only).
  // Returns: 200 the preview (see buildPreview). Errors: 400 bad ids, 404 no build.
  router.get('/:id/builds/:buildId/apply', canCreate, guard('id', 'buildId'), async (req, res, next) => {
    try {
      const preview = await buildPreview({ query }, req.params.id, req.params.buildId);
      if (!preview) return res.status(404).json({ error: 'Build not found.' });
      res.json(preview);
    } catch (err) { next(err); }
  });

  // Apply a standard build: copy its components the system does not already
  // record, all with the stated status. Nothing links back to the build, so
  // changing the build later does not change the system.
  // Body: status (required, one of APPLY_STATUSES), status_reason (required
  //   for degraded, v199), confirm_overlap (true to
  //   accept a second answer to a once-only slot), set_pattern (true to take the
  //   build's pattern when the system has none).
  // Returns: 201 { added, already, system_pattern? }.
  // Errors: 400 bad status or ids; 404 build not found; 409 pattern_mismatch;
  //   409 build_overlaps (with the overlaps); 403/404 seat check.
  // Note: a system id that does not exist gets a 500 (systemRow is undefined),
  //   not a 404, for roles the seat check does not apply to.
  router.post('/:id/builds/:buildId/apply', canCreate, guard('id', 'buildId'), async (req, res, next) => {
    const { status } = req.body || {};
    if (!APPLY_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Say what state the copied components are in: operational, degraded, missing (should be here, not yet in place) or unknown. A component that is not operational becomes a remediation candidate on this system\'s risks.' });
    }
    // Degraded says why, as on PATCH /systems/:id/components/:cid (v199).
    const reason = typeof req.body.status_reason === 'string' ? req.body.status_reason.trim() : '';
    if (status === 'degraded' && !reason) {
      return res.status(400).json({ error: 'Say why the components are degraded on this system.' });
    }
    if (reason.length > 1000) return res.status(400).json({ error: 'The reason is too long (at most 1000 characters).' });
    try {
      await assertWriteScope(req, { table: 'systems', id: req.params.id });
      // out is null (no build), { mismatch }, { overlap } or the success summary.
      const out = await withActor(req.user.id, async (db) => {
        const setPattern = req.body?.set_pattern === true;
        const preview = await buildPreview(db, req.params.id, req.params.buildId, { setPattern });
        if (!preview) return null;
        if (preview.pattern.state === 'mismatch') return { mismatch: preview };
        if (preview.overlaps.length && req.body?.confirm_overlap !== true) return { overlap: preview };
        const { rows: [systemRow] } = await db.query('SELECT name FROM systems WHERE id = $1', [req.params.id]);
        // The pattern taken from the build, if any, for the response.
        let patternSet = null;
        if (preview.pattern.state === 'offer' && setPattern) {
          await db.query('UPDATE systems SET system_pattern = $2, updated_at = now() WHERE id = $1', [req.params.id, preview.pattern.build.code]);
          patternSet = preview.pattern.build.code;
          // Written as PATCH /systems/:id/pattern writes it, so the pattern's history is in one place.
          await db.query(
            `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, human_narrative)
             VALUES ($1, 'update', 'system', $2, $3, $4)`, [req.user.id, req.params.id, systemRow.name,
              `System "${systemRow.name}": pattern not stated → ${patternSet} ${preview.pattern.build.name}, from the standard build "${preview.build.name}"`]);
        }
        // Copy every component of the build; ones already recorded are skipped by
        // ON CONFLICT, and RETURNING lists only the ones actually added.
        const { rows } = await db.query(`
          INSERT INTO system_components (system_id, component_id, status, added_by, status_reason, status_set_by, status_set_at)
          SELECT $1, bc.component_id, $3::system_element_status, $4, $5, $4, now()
            FROM system_build_components bc WHERE bc.build_id = $2
          ON CONFLICT DO NOTHING
          RETURNING component_id`, [req.params.id, req.params.buildId, status, req.user.id, reason || null]);
        await audit(db, req.user.id, req.params.id, systemRow.name, 'update',
          `${systemRow.name}: build "${preview.build.name}" applied — ${rows.length} component${rows.length === 1 ? '' : 's'} added as ${status}`
          + (preview.components.length > rows.length ? `, ${preview.components.length - rows.length} already recorded` : '')
          + preview.overlaps.map((o) => `; confirmed a second answer to "${o.label}": ${o.adding.map((c) => c.name).join(', ')}`
            + ` beside ${o.recorded.map((c) => c.name).join(', ')}`).join(''));
        return { added: rows.length, already: preview.components.length - rows.length, ...(patternSet ? { system_pattern: patternSet } : {}) };
      });
      if (!out) return res.status(404).json({ error: 'Build not found.' });
      if (out.mismatch) {
        const { build, system } = out.mismatch.pattern;
        return res.status(409).json({
          error: `The standard build "${out.mismatch.build.name}" follows ${build.code} ${build.name}; this system follows `
            + `${system.code} ${system.name}. One of them is wrong. Change the system's pattern, or choose a build that follows `
            + `${system.code}, before applying it.`,
          code: 'pattern_mismatch', pattern: out.mismatch.pattern,
        });
      }
      if (out.overlap) {
        const overlaps = out.overlap.overlaps;
        return res.status(409).json({
          error: `This standard build would give the system a second answer to ${overlaps.map((x) => `"${x.label}"`).join(' and ')}. `
            + 'Confirm that the system really has both, or record it as two systems.',
          code: 'build_overlaps', overlaps: overlaps,
        });
      }
      res.status(201).json(out);
    } catch (err) { next(err); }
  });
};
