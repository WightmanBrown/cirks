'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Security solutions (v145 delivery patterns, shared since v147 —
// docs/control-delivery-patterns.md, docs/system-security-view.md): the valid
// ways of delivering control objectives. A solution is either a set of PARTS —
// each on the system itself, on a named security service (a system), or once for
// the organisation — or "provided by the supplier", met by the supplier's
// evidence. Alternatives are between solutions, never within one.
//
// One solution delivers one or more objectives (delivery_pattern_objectives), so
// these routes, which hang off an objective, link and unlink solutions; renaming a
// solution or changing its parts changes it for every objective it delivers.
//
// Written by the security team (controls.write), like the rest of the library.
// Since v152 they are no longer report only: for an objective delivered on each
// system, settle_system_security() (run by the settleAfterWrite middleware after
// every successful write here) sets the objective's status on each system from
// its solution, and that status feeds the risk probabilities. The solution
// PATTERN fit (pattern_fit, P1–P8) is still report only.
//
// Routes, two ways in to the same tables:
//   from an objective (/controls/:id/patterns...):
//     POST   /controls/:id/patterns                        createPattern
//     POST   /controls/:id/patterns/cirks                  useCirks
//     PATCH  /controls/:id/patterns/:patternId             updatePattern
//     DELETE /controls/:id/patterns/:patternId             deletePattern
//     POST   /controls/:id/patterns/:patternId/parts       addPart
//     DELETE /controls/:id/patterns/:patternId/parts/:partId  removePart
//   from the solution's own page (/controls/solutions...):
//     GET    /controls/solution-patterns                   listSolutionPatterns
//     GET    /controls/solutions                           listSolutions
//     GET    /controls/solutions/recorded-on               recordedOn
//     GET    /controls/solutions/:patternId                getSolution
//     POST   /controls/solutions                           createSolution
//     PATCH  /controls/solutions/:patternId                updateSolution
//     DELETE /controls/solutions/:patternId                deleteSolution
//     POST   /controls/solutions/:patternId/objectives     addSolutionObjective
//     DELETE /controls/solutions/:patternId/objectives/:controlId  removeSolutionObjective
//     POST   /controls/solutions/:patternId/parts          addSolutionPart
//     PATCH  /controls/solutions/:patternId/parts/:partId  setSolutionPartSlot
//     DELETE /controls/solutions/:patternId/parts/:partId  removeSolutionPart
//   and two helpers used by GET /controls/:id: patternsFor, deliveryFor.
// Guards (index.js): GETs controls.read; writes controls.write (default roles:
// admin, ciso, risk_analyst).
//
// Tables: delivery_patterns (a solution; "pattern" is the old name kept in the
// schema), delivery_pattern_parts (its parts: a component and where it must be),
// delivery_pattern_objectives (which objectives it delivers), control_components,
// controls, systems, system_components; views v_delivery_pattern_state (per
// system and objective: is the solution in play, complete, degraded) and
// v_system_control_delivery.
// Every write runs in withActor and writes its own audit_log row
// (entity_type 'delivery_pattern'). Triggers that fire: trg_dpp_parts_pattern_only
// (0145, a "supplier" solution cannot have parts), trg_part_marks_security_system
// (0155, a part placed on a security system marks that system as one), and
// trg_withdraw_orphaned_choices (0148, when an objective stops being delivered
// by a solution, systems' choices of that solution for it are deleted from
// system_solution_choices).
//
// A handler's transaction callback returns { status, error } to refuse. withActor
// COMMITS whatever the callback did before returning, so a refusal after a write
// does not undo that write (see useCirks).

const { query, withActor } = require('../../db/pool');
const { CIRKS_NAME, CIRKS_COMPONENT_DESCRIPTION, CIRKS_SOLUTION_NOTES, cirksReasonFor } = require('../../lib/cirksDelivers');
const { PATTERNS, patternOf, slotOf, fitOf } = require('../../lib/solutionPatterns');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Where a part must be: on each system itself, on a named security system
// ("service", stored with service_system_id), or once for the organisation.
const LOCATIONS = ['on_system', 'service', 'organisation'];
// What a cost or effort estimate is for: bought/done once, or for each system.
const COST_BASES = ['organisation', 'per_system'];

// "5000 one-off, 1200 a year, per system" — or "not known".
function describeCost(cost) {
  if (!cost) return 'not known';
  const parts = [];
  if (cost.oneOff != null) parts.push(`${cost.oneOff} one-off`);
  if (cost.annual != null) parts.push(`${cost.annual} a year`);
  return `${parts.join(', ')}, ${cost.basis === 'per_system' ? 'per system' : 'for the organisation'}`;
}

// "8 hours a month, per system" — or "not known".
function describeEffort(effort) {
  if (!effort) return 'not known';
  return `${effort.hours} hour${Number(effort.hours) === 1 ? '' : 's'} a month, ${effort.basis === 'per_system' ? 'per system' : 'for the organisation'}`;
}

// Reads the optional estimates from a solution PATCH body into SET clauses.
// It APPENDS to the caller's `sets` and `params` arrays (it does not return
// them). Returns { error } on bad input, else { costChange, effortChange } —
// each null when that estimate was not in the body — for the audit narrative.
// The estimated cost (v170): { cost_one_off, cost_annual, cost_basis, cost_note }.
// The estimated effort to operate (v173, docs/reporting-iam.md decision 3):
// { effort_hours_month, effort_basis, effort_note }. Each is given or cleared
// as a whole, records who set it and when, and is never defaulted.
function estimateSets(body, userId, sets, params) {
  const amount = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  let costChange = null, effortChange = null;
  if ('cost_basis' in body || 'cost_one_off' in body || 'cost_annual' in body) {
    const oneOff = amount(body.cost_one_off), annual = amount(body.cost_annual);
    for (const v of [oneOff, annual]) {
      if (v !== null && (!Number.isInteger(v) || v < 0)) return { error: 'A cost is a whole number, 0 or more.' };
    }
    const basis = body.cost_basis || null;
    if (oneOff === null && annual === null) {
      if (basis) return { error: 'Give a one-off or an annual cost, or clear the estimate.' };
    } else if (!COST_BASES.includes(basis)) {
      return { error: 'Say what the cost is for: "organisation" (bought once) or "per_system" (for each system it is put on).' };
    }
    const note = typeof body.cost_note === 'string' && body.cost_note.trim() && basis ? body.cost_note.trim() : null;
    costChange = { oneOff, annual, basis };
    for (const [col, v] of [['cost_one_off', oneOff], ['cost_annual', annual], ['cost_basis', basis], ['cost_note', note]]) {
      params.push(v); sets.push(`${col} = $${params.length}`);
    }
    params.push(basis ? userId : null); sets.push(`cost_set_by = $${params.length}`);
    sets.push(basis ? 'cost_set_at = now()' : 'cost_set_at = NULL');
  }
  if ('effort_basis' in body || 'effort_hours_month' in body) {
    const hours = amount(body.effort_hours_month);
    // Math.round(hours * 10) === hours * 10 means at most one decimal place.
    if (hours !== null && (!Number.isFinite(hours) || hours < 0 || Math.round(hours * 10) !== hours * 10)) {
      return { error: 'Effort is hours a month, 0 or more, to one decimal place.' };
    }
    const basis = body.effort_basis || null;
    if (hours === null) {
      if (basis) return { error: 'Give the hours a month, or clear the estimate.' };
    } else if (!COST_BASES.includes(basis)) {
      return { error: 'Say what the effort is for: "organisation" (once for everyone) or "per_system" (for each system it is on).' };
    }
    const note = typeof body.effort_note === 'string' && body.effort_note.trim() && basis ? body.effort_note.trim() : null;
    effortChange = { hours, basis };
    for (const [col, v] of [['effort_hours_month', hours], ['effort_basis', basis], ['effort_note', note]]) {
      params.push(v); sets.push(`${col} = $${params.length}`);
    }
    params.push(basis ? userId : null); sets.push(`effort_set_by = $${params.length}`);
    sets.push(basis ? 'effort_set_at = now()' : 'effort_set_at = NULL');
  }
  return { costChange, effortChange };
}

// Audit row for a change made from an OBJECTIVE's page: entity_type is
// 'delivery_pattern' but entity_id is the OBJECTIVE's id. solutionAudit (below)
// uses the same entity_type with the SOLUTION's id.
async function audit(db, userId, action, controlId, label, narrative) {
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, human_narrative)
     VALUES ($1, $2, 'delivery_pattern', $3, $4, $5)`, [userId, action, controlId, label, narrative]);
}

// A solution with its parts and every objective it delivers.
// Callers append their own WHERE / ORDER BY (the table is aliased p).
// `parts` is a JSON array; each part's `status` is the component's state
// from v_component_state. Costs come back as floats, not strings.
const SOLUTION_SQL = `
  SELECT p.id, p.name, p.kind, p.notes, p.solution_pattern, p.slots_not_needed,
         p.cost_one_off::float AS cost_one_off, p.cost_annual::float AS cost_annual, p.cost_basis, p.cost_note,
         p.cost_set_at, (SELECT full_name FROM users WHERE id = p.cost_set_by) AS cost_set_by_name,
         p.effort_hours_month::float AS effort_hours_month, p.effort_basis, p.effort_note,
         p.effort_set_at, (SELECT full_name FROM users WHERE id = p.effort_set_by) AS effort_set_by_name,
         COALESCE((SELECT json_agg(json_build_object(
                    'id', pp.id, 'component_id', cc.id, 'component_name', cc.name, 'component_type', cc.component_type,
                    'location', pp.location, 'service_system_id', pp.service_system_id, 'service_system_name', s.name,
                    'slot_key', pp.slot_key, 'document_kind', cc.document_kind, 'status', vs.status::text)
                    ORDER BY pp.location, cc.name)
                     FROM delivery_pattern_parts pp
                     JOIN control_components cc ON cc.id = pp.component_id
                     LEFT JOIN v_component_state vs ON vs.component_id = cc.id
                     LEFT JOIN systems s ON s.id = pp.service_system_id
                    WHERE pp.pattern_id = p.id), '[]') AS parts,
         -- The objective's code: its own, else its first standard mapping (DE.CM-09).
         COALESCE((SELECT json_agg(json_build_object('id', c.id, 'title', c.title, 'reference_code',
                      COALESCE(c.reference_code,
                               (SELECT sc.ref_code FROM control_mappings cm
                                  JOIN standard_controls sc ON sc.id = cm.standard_control_id
                                  JOIN standards st ON st.id = sc.standard_id
                                 WHERE cm.control_id = c.id ORDER BY st.sort_index, sc.sort_index LIMIT 1)))
                    ORDER BY c.title)
                     FROM delivery_pattern_objectives o JOIN controls c ON c.id = o.control_id
                    WHERE o.pattern_id = p.id), '[]') AS objectives
    FROM delivery_patterns p`;

// How each solution measures up to its security solution pattern (v176, report
// only). A part on each system counts as degraded where it is degraded on any
// system the solution is in play on, so that is read once for all of them.
// Adds to each solution row (in place): part.degraded_on = how many systems the
// part is degraded on, and pattern_fit from lib/solutionPatterns fitOf().
async function withFit(rows) {
  if (!rows.length) return rows;
  // One row per (solution, degraded part name) with the count of systems,
  // across all systems where the solution is in play. unnest() turns each
  // view row's degraded_parts array into one row per part name.
  const { rows: degradedRows } = await query(`
    SELECT q.pattern_id, x AS part_name, count(DISTINCT q.system_id)::int AS systems
      FROM v_delivery_pattern_state q, unnest(q.degraded_parts) x
     WHERE q.in_play AND q.pattern_id = ANY($1::uuid[])
     GROUP BY 1, 2`, [rows.map((r) => r.id)]);
  // Keyed "solutionId|partName". Parts are matched by component NAME here.
  const degradedOn = new Map(degradedRows.map((d) => [`${d.pattern_id}|${d.part_name}`, d.systems]));
  for (const r of rows) {
    for (const part of r.parts) part.degraded_on = degradedOn.get(`${r.id}|${part.component_name}`) || 0;
    r.pattern_fit = fitOf(r);
  }
  return rows;
}

// Where a solution reaches (owner, 2026-12-08): per_system is true when any
// objective it delivers is delivered on each system (or how is not yet stated,
// which the per-system views also treat as per system); otherwise it is
// delivered once for the organisation (or a group), and a count of systems
// means nothing. systems_needing is the systems where an objective it delivers
// applies per system (v_delivery_pattern_state's rows), systems_in_place those
// where this solution is in play. delivery_unstated: no objective it delivers
// is per system and at least one has no delivery stated in the SoA yet. Adds
// the four to each row.
async function withReach(rows) {
  if (!rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const { rows: reach } = await query(`
    SELECT o.pattern_id AS id,
           bool_or(COALESCE(c.delivery, '') IN ('system', '')) AS per_system,
           NOT bool_or(c.delivery = 'system') AND bool_or(c.delivery IS NULL) AS delivery_unstated
      FROM delivery_pattern_objectives o JOIN controls c ON c.id = o.control_id
     WHERE o.pattern_id = ANY($1) GROUP BY o.pattern_id`, [ids]);
  const { rows: counts } = await query(`
    SELECT pattern_id AS id, count(DISTINCT system_id)::int AS needing,
           count(DISTINCT system_id) FILTER (WHERE in_play)::int AS in_place
      FROM v_delivery_pattern_state WHERE pattern_id = ANY($1) GROUP BY pattern_id`, [ids]);
  const perSystem = new Map(reach.map((r) => [r.id, r.per_system]));
  const unstated = new Map(reach.map((r) => [r.id, r.delivery_unstated]));
  const count = new Map(counts.map((c) => [c.id, c]));
  for (const r of rows) {
    r.per_system = perSystem.get(r.id) ?? false;
    r.delivery_unstated = unstated.get(r.id) ?? false;
    r.systems_needing = count.get(r.id)?.needing ?? 0;
    r.systems_in_place = count.get(r.id)?.in_place ?? 0;
  }
  return rows;
}

/** The solutions delivering one objective. Used by GET /controls/:id. */
async function patternsFor(controlId) {
  const { rows } = await query(`${SOLUTION_SQL}
     WHERE EXISTS (SELECT 1 FROM delivery_pattern_objectives o WHERE o.pattern_id = p.id AND o.control_id = $1)
     ORDER BY p.kind, lower(p.name)`, [controlId]);
  return withFit(rows);
}

// GET /controls/solution-patterns — the eight patterns, each with its slots and
// how many solutions say they implement it.
// The patterns themselves are code (lib/solutionPatterns.js PATTERNS), not
// data; only the counts come from the database.
// Returns 200 { patterns: [{ ...pattern, solutions }] }.
async function listSolutionPatterns(req, res, next) {
  try {
    const { rows } = await query(
      `SELECT solution_pattern, count(*)::int AS n FROM delivery_patterns WHERE solution_pattern IS NOT NULL GROUP BY 1`);
    const solutionsPerPattern = Object.fromEntries(rows.map((r) => [r.solution_pattern, r.n]));
    res.json({ patterns: PATTERNS.map((p) => ({ ...p, solutions: solutionsPerPattern[p.code] || 0 })) });
  } catch (err) { next(err); }
}

// GET /controls/solutions — the library of security solutions, for choosing one.
// Returns 200 { solutions: [...] }, each a SOLUTION_SQL row plus pattern_fit
// and its reach (withReach: per_system, systems_needing, systems_in_place).
async function listSolutions(req, res, next) {
  try {
    const { rows } = await query(`${SOLUTION_SQL} ORDER BY p.kind, lower(p.name)`);
    await withReach(rows);
    res.json({ solutions: await withFit(rows) });
  } catch (err) { next(err); }
}

// GET /controls/solutions/recorded-on?component_id= — the systems a component is
// recorded on, for placing a solution's part "on a security system". A part there
// takes its state from that record (v145), so a system that does not record the
// component could only ever read as missing. Systems already used as a security
// system come first.
// Query: component_id (UUID, required). Returns 200 { systems: [{ id, name,
// status, is_security_system }] } for active systems only; 400 without a valid id.
async function recordedOn(req, res, next) {
  const id = req.query.component_id;
  if (!UUID_RE.test(id || '')) return res.status(400).json({ error: 'component_id is required.' });
  try {
    const { rows } = await query(`
      SELECT s.id, s.name, x.status::text AS status,
             s.is_security_system
        FROM system_components x JOIN systems s ON s.id = x.system_id AND s.is_active
       WHERE x.component_id = $1
       -- 4 = the 4th column, is_security_system: true sorts first under DESC.
       ORDER BY 4 DESC, lower(s.name)`, [id]);
    res.json({ systems: rows });
  } catch (err) { next(err); }
}


// Where a part can be follows from the component's scope (v137), and a part on a
// security system can only go where the component is recorded (v145). Returns a
// refusal { status, error }, or null when the part may be added. One check for
// both ways in (from an objective, and from the solution's own page).
// Component instantiation values: 'per_system' (one per system, e.g. an agent)
// or 'organisational' (one for everyone, e.g. a SIEM); null = not yet stated.
async function checkPart(db, { component_id, location, service_system_id }) {
  // A component that exists once per system is on the system; one that exists
  // once for the organisation is either once for the organisation or on the
  // security system that runs it. Unstated, it has to be stated first.
  const comp = (await db.query('SELECT name, instantiation FROM control_components WHERE id = $1', [component_id])).rows[0];
  if (!comp) return { status: 400, error: 'The component does not exist.' };
  if (!comp.instantiation) {
    return { status: 400, error: `Say first whether "${comp.name}" exists once for the organisation or once per system — that decides where it can be.` };
  }
  if (comp.instantiation === 'per_system' && location !== 'on_system') {
    return { status: 400, error: `"${comp.name}" exists once per system, so in a security solution it is on the system itself.` };
  }
  if (comp.instantiation === 'organisational' && location === 'on_system') {
    return { status: 400, error: `"${comp.name}" exists once for the organisation, so it is either once for the organisation or on the security system that runs it — not on each system.` };
  }
  if (location === 'service') {
    const rec = await db.query(
      `SELECT s.name, EXISTS (SELECT 1 FROM system_components x WHERE x.system_id = s.id AND x.component_id = $2) AS recorded
         FROM systems s WHERE s.id = $1`, [service_system_id, component_id]);
    if (!rec.rows.length) return { status: 400, error: 'The security system does not exist.' };
    if (!rec.rows[0].recorded) {
      return { status: 400, error: `"${comp.name}" is not recorded on ${rec.rows[0].name}, so it would always read as missing there. Record it on that system first.` };
    }
  }
  return null;
}

/** The solution, if it delivers this objective; else null.
 *  Returns { name, objectives } — objectives = how many objectives it delivers
 *  in total, so a change can say "(shared by N objectives)". */
async function linked(db, patternId, controlId) {
  const { rows } = await db.query(
    `SELECT p.name, (SELECT count(*)::int FROM delivery_pattern_objectives x WHERE x.pattern_id = p.id) AS objectives
       FROM delivery_patterns p JOIN delivery_pattern_objectives o ON o.pattern_id = p.id AND o.control_id = $2
      WHERE p.id = $1`, [patternId, controlId]);
  return rows[0] || null;
}

// "shared by 6 objectives" — said wherever a change reaches beyond this objective.
const sharedNote = (n) => (n > 1 ? ` (shared by ${n} objectives)` : '');

/** How the objective is delivered on each system it is deployed on.
 *  One row per system (rows with no delivery are left out): the status marked
 *  there, the solution and its kind, its degraded and missing parts, and
 *  `disagreement` (text, e.g. "marked operational, but a part it relies on is
 *  degraded", when the marked status and the solution's state disagree; null
 *  otherwise). */
async function deliveryFor(controlId) {
  const { rows } = await query(`
    SELECT d.system_id, s.name AS system_name, d.marked_status, d.pattern_name, d.pattern_kind, d.delivery,
           d.degraded_parts, d.missing_parts, d.disagreement
      FROM v_system_control_delivery d JOIN systems s ON s.id = d.system_id
     WHERE d.control_id = $1 AND d.delivery IS NOT NULL
     ORDER BY lower(s.name)`, [controlId]);
  return rows;
}

// Turns a database error into [httpStatus, message] for the errors a user can
// cause, or null for anything else (then passed on as a 500):
//   23505 unique violation — a solution name already used, or a part already in it
//   23514 check violation from the 0145 trigger — parts on a "supplier" solution
//   23503 foreign key violation — the component or service system does not exist
function refusal(err) {
  if (err?.code === '23505') {
    if (/uq_delivery_pattern_name/.test(err.constraint || '')) return [409, 'A security solution with that name already exists. Add it from the list instead, or choose another name.'];
    if (/uq_delivery_pattern_part/.test(err.constraint || '')) return [409, 'That part is already in this security solution.'];
  }
  if (err?.code === '23514' && err.hint === 'supplier_pattern_parts') return [400, 'A "provided by the supplier" solution has no parts: it is met by the supplier\'s evidence.'];
  if (err?.code === '23503') return [400, 'The component or service system does not exist.'];
  return null;
}

// POST /controls/:id/patterns — add a security solution to this objective:
//   { pattern_id }               an existing solution, now delivering this objective too;
//   { name, kind?, notes? }      a new solution. kind "supplier" reuses the one
//                                "provided by the supplier" solution if it exists.
// Responses:
//   201 { id, patterns } — the solution's id and the objective's solutions afterwards
//   400 bad pattern_id, kind or name (or see refusal())
//   404 objective or solution not found
//   409 the solution already delivers this objective, or the name is taken
async function createPattern(req, res, next) {
  const { pattern_id, name, kind = 'parts', notes } = req.body || {};
  if (pattern_id !== undefined && !UUID_RE.test(pattern_id || '')) return res.status(400).json({ error: 'Choose a security solution.' });
  if (pattern_id === undefined) {
    if (!['parts', 'supplier'].includes(kind)) return res.status(400).json({ error: 'kind is "parts" or "supplier".' });
    if (kind === 'parts' && (typeof name !== 'string' || !name.trim())) return res.status(400).json({ error: 'Give the security solution a name, e.g. "CrowdStrike EDR".' });
  }
  try {
    const out = await withActor(req.user.id, async (db) => {
      const objective = await db.query('SELECT title FROM controls WHERE id = $1', [req.params.id]);
      if (!objective.rows.length) return { status: 404, error: 'Control objective not found.' };
      let id = pattern_id;
      let label;
      if (id) {
        const existing = await db.query('SELECT name FROM delivery_patterns WHERE id = $1', [id]);
        if (!existing.rows.length) return { status: 404, error: 'Security solution not found.' };
        label = existing.rows[0].name;
      } else if (kind === 'supplier') {
        // There is at most one "supplier" solution (unique index uq_delivery_pattern_supplier).
        const existing = await db.query(`SELECT id, name FROM delivery_patterns WHERE kind = 'supplier'`);
        if (existing.rows.length) { id = existing.rows[0].id; label = existing.rows[0].name; }
      }
      if (!id) {
        label = kind === 'supplier' ? (typeof name === 'string' && name.trim() ? name.trim() : 'Provided by the supplier') : name.trim();
        const { rows } = await db.query(
          `INSERT INTO delivery_patterns (name, kind, notes, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
          [label, kind, typeof notes === 'string' && notes.trim() ? notes.trim() : null, req.user.id]);
        id = rows[0].id;
      }
      // ON CONFLICT DO NOTHING + rowCount 0 = the link was already there.
      const ins = await db.query(
        `INSERT INTO delivery_pattern_objectives (pattern_id, control_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, req.params.id]);
      if (!ins.rowCount) return { status: 409, error: `"${label}" already delivers this objective.` };
      await audit(db, req.user.id, 'create', req.params.id, objective.rows[0].title,
        `Security solution "${label}" now delivers "${objective.rows[0].title}"`);
      return { id };
    });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.status(201).json({ id: out.id, patterns: await patternsFor(req.params.id) });
  } catch (err) {
    const refused = refusal(err); if (refused) return res.status(refused[0]).json({ error: refused[1] });
    next(err);
  }
}

// PATCH /controls/:id/patterns/:patternId — { name?, notes? }, plus the cost and
// effort estimate fields (see estimateSets). Changes the solution for EVERY
// objective it delivers, not just this one.
// Responses: 200 { patterns }; 400 bad input or nothing to change;
// 404 the solution does not deliver this objective; 409 name taken.
async function updatePattern(req, res, next) {
  const body = req.body || {};
  const sets = []; const params = [req.params.patternId];
  if ('name' in body) {
    if (typeof body.name !== 'string' || !body.name.trim()) return res.status(400).json({ error: 'A security solution needs a name.' });
    params.push(body.name.trim()); sets.push(`name = $${params.length}`);
  }
  if ('notes' in body) { params.push(typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null); sets.push(`notes = $${params.length}`); }
  // The estimates (v170 cost, v173 effort): each set together, all null to
  // clear it. Never defaulted.
  const est = estimateSets(body, req.user.id, sets, params);
  if (est.error) return res.status(400).json({ error: est.error });
  if (!sets.length) return res.status(400).json({ error: 'Nothing to change.' });
  try {
    const done = await withActor(req.user.id, async (db) => {
      const link = await linked(db, req.params.patternId, req.params.id);
      if (!link) return false;
      const { rows } = await db.query(
        `UPDATE delivery_patterns SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING name`, params);
      await audit(db, req.user.id, 'update', req.params.id, rows[0].name,
        `Security solution "${link.name}" changed${link.name !== rows[0].name ? ` — now "${rows[0].name}"` : ''}${sharedNote(link.objectives)}`);
      return true;
    });
    if (!done) return res.status(404).json({ error: 'Security solution not found on this objective.' });
    res.json({ patterns: await patternsFor(req.params.id) });
  } catch (err) {
    const refused = refusal(err); if (refused) return res.status(refused[0]).json({ error: refused[1] });
    next(err);
  }
}

// DELETE /controls/:id/patterns/:patternId — this objective no longer uses the
// solution. A solution left delivering nothing is removed from the library.
// Responses: 200 { patterns }; 404 the solution does not deliver this objective.
// Unlike DELETE /controls/solutions/:patternId/objectives/:controlId, which
// leaves an unused solution in the library.
async function deletePattern(req, res, next) {
  try {
    const gone = await withActor(req.user.id, async (db) => {
      // DELETE ... USING joins the solution and the objective so RETURNING can
      // give their names for the audit row.
      const { rows } = await db.query(
        `DELETE FROM delivery_pattern_objectives o USING delivery_patterns p, controls c
          WHERE o.pattern_id = $1 AND o.control_id = $2 AND p.id = o.pattern_id AND c.id = o.control_id
          RETURNING p.name, c.title`, [req.params.patternId, req.params.id]);
      if (!rows.length) return false;
      // Left delivering nothing, it leaves the library — unless the security
      // architecture still requires it (v148): the rule stays, and says so.
      const left = await db.query(
        `DELETE FROM delivery_patterns p WHERE p.id = $1
            AND NOT EXISTS (SELECT 1 FROM delivery_pattern_objectives o WHERE o.pattern_id = p.id)
            AND NOT EXISTS (SELECT 1 FROM architecture_rules r WHERE r.pattern_id = p.id) RETURNING id`, [req.params.patternId]);
      await audit(db, req.user.id, 'delete', req.params.id, rows[0].name,
        `Security solution "${rows[0].name}" no longer delivers "${rows[0].title}"${left.rowCount ? ' — it delivered nothing else and was removed' : ''}`);
      return true;
    });
    if (!gone) return res.status(404).json({ error: 'Security solution not found on this objective.' });
    res.json({ patterns: await patternsFor(req.params.id) });
  } catch (err) { next(err); }
}

// POST /controls/:id/patterns/:patternId/parts — { component_id, location, service_system_id? }
// service_system_id is needed (and only kept) when location is 'service'.
// Responses: 201 { patterns }; 400 bad input or checkPart's refusal;
// 404 the solution does not deliver this objective; 409 part already there.
async function addPart(req, res, next) {
  const { component_id, location, service_system_id } = req.body || {};
  if (!UUID_RE.test(component_id || '')) return res.status(400).json({ error: 'Choose a component.' });
  if (!LOCATIONS.includes(location)) return res.status(400).json({ error: 'Say where the part must be: on the system, on a security system, or once for the organisation.' });
  if (location === 'service' && !UUID_RE.test(service_system_id || '')) return res.status(400).json({ error: 'Choose the security system this part is on.' });
  try {
    const out = await withActor(req.user.id, async (db) => {
      const link = await linked(db, req.params.patternId, req.params.id);
      if (!link) return null;
      const bad = await checkPart(db, { component_id, location, service_system_id });
      if (bad) return bad;
      await db.query(
        `INSERT INTO delivery_pattern_parts (pattern_id, component_id, location, service_system_id) VALUES ($1, $2, $3, $4)`,
        [req.params.patternId, component_id, location, location === 'service' ? service_system_id : null]);
      const cc = await db.query('SELECT name FROM control_components WHERE id = $1', [component_id]);
      await audit(db, req.user.id, 'update', req.params.id, link.name,
        `Part "${cc.rows[0]?.name}" (${location.replace('_', ' ')}) added to security solution "${link.name}"${sharedNote(link.objectives)}`);
      return true;
    });
    if (!out) return res.status(404).json({ error: 'Security solution not found on this objective.' });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.status(201).json({ patterns: await patternsFor(req.params.id) });
  } catch (err) {
    const refused = refusal(err); if (refused) return res.status(refused[0]).json({ error: refused[1] });
    next(err);
  }
}

// DELETE /controls/:id/patterns/:patternId/parts/:partId
// The part must belong to that solution AND the solution must deliver this
// objective. Responses: 200 { patterns }; 404 part not found that way.
async function removePart(req, res, next) {
  try {
    const gone = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `DELETE FROM delivery_pattern_parts pp USING delivery_patterns p, delivery_pattern_objectives o, control_components cc
          WHERE pp.id = $1 AND p.id = pp.pattern_id AND p.id = $2 AND o.pattern_id = p.id AND o.control_id = $3 AND cc.id = pp.component_id
          RETURNING p.name, cc.name AS component,
                    (SELECT count(*)::int FROM delivery_pattern_objectives x WHERE x.pattern_id = p.id) AS objectives`,
        [req.params.partId, req.params.patternId, req.params.id]);
      if (rows.length) await audit(db, req.user.id, 'update', req.params.id, rows[0].name,
        `Part "${rows[0].component}" removed from security solution "${rows[0].name}"${sharedNote(rows[0].objectives)}`);
      return rows.length > 0;
    });
    if (!gone) return res.status(404).json({ error: 'Part not found.' });
    res.json({ patterns: await patternsFor(req.params.id) });
  } catch (err) { next(err); }
}

// ── The solution's own page (/security-solutions) ────────────────────────────
// The same library seen from the other side: one solution, every objective it
// delivers, its parts, and where it is in place.

// Audit row for a change made from the SOLUTION's page: entity_id = the solution's id.
const solutionAudit = (db, userId, action, patternId, label, narrative) => db.query(
  `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, human_narrative)
   VALUES ($1, $2, 'delivery_pattern', $3, $4, $5)`, [userId, action, patternId, label, narrative]);

// Per system: is the solution in place there, and how complete is it? A parts
// solution reads the same for every objective; a supplier one differs by
// objective (evidence covers some), so the worst state is shown.
// One row per system where the solution is in play (HAVING bool_or(in_play)),
// with the worst state across its objectives: the array_agg ... ORDER BY
// [1] picks 'incomplete' over 'degraded' over anything else. Unlike
// NEED_WITHOUT_SQL it does not filter out inactive systems.
const SYSTEMS_SQL = `
  SELECT ps.system_id, s.name AS system_name, d.name AS department_name,
         bool_or(ps.in_play) AS in_play,
         (array_agg(ps.state ORDER BY CASE ps.state WHEN 'incomplete' THEN 0 WHEN 'degraded' THEN 1 ELSE 2 END))[1] AS state,
         count(DISTINCT ps.control_id)::int AS objectives,
         (SELECT array_agg(DISTINCT x) FROM v_delivery_pattern_state q, unnest(q.missing_parts) x
           WHERE q.pattern_id = ps.pattern_id AND q.system_id = ps.system_id) AS missing_parts,
         (SELECT array_agg(DISTINCT x) FROM v_delivery_pattern_state q, unnest(q.degraded_parts) x
           WHERE q.pattern_id = ps.pattern_id AND q.system_id = ps.system_id) AS degraded_parts
    FROM v_delivery_pattern_state ps
    JOIN systems s ON s.id = ps.system_id
    LEFT JOIN departments d ON d.id = s.department_id
   WHERE ps.pattern_id = $1
   GROUP BY ps.system_id, ps.pattern_id, s.name, d.name
  HAVING bool_or(ps.in_play)
   ORDER BY lower(s.name)`;

// Systems that need an objective the solution delivers and have no solution in
// place for it: where this one could go next. "Need" = the objective is
// recorded on the system with status 'missing'.
const NEED_WITHOUT_SQL = `
  SELECT s.id, s.name
    FROM system_controls sc
    JOIN systems s ON s.id = sc.system_id AND s.is_active
   WHERE sc.control_id IN (SELECT control_id FROM delivery_pattern_objectives WHERE pattern_id = $1)
     AND sc.status = 'missing'
     AND NOT EXISTS (SELECT 1 FROM v_delivery_pattern_state q
                      WHERE q.system_id = sc.system_id AND q.control_id = sc.control_id AND q.in_play)
   GROUP BY s.id, s.name
   ORDER BY lower(s.name)`;

// One solution with its fit, the systems it is in place on and need_without;
// null if there is no such solution. Used by every /controls/solutions/:patternId
// response.
async function solutionById(id) {
  const { rows } = await query(`${SOLUTION_SQL} WHERE p.id = $1`, [id]);
  if (!rows.length) return null;
  await withFit(rows);
  await withReach(rows);
  const { rows: systems } = await query(SYSTEMS_SQL, [id]);
  const { rows: needWithout } = await query(NEED_WITHOUT_SQL, [id]);
  return { ...rows[0], systems, need_without: needWithout };
}

// GET /controls/solutions/:patternId
// Responses: 200 { solution }; 404 no such solution.
async function getSolution(req, res, next) {
  try {
    const s = await solutionById(req.params.patternId);
    if (!s) return res.status(404).json({ error: 'Security solution not found.' });
    res.json({ solution: s });
  } catch (err) { next(err); }
}

// POST /controls/solutions — { name, kind?, notes? }. Delivers nothing until an
// objective is added to it.
// kind 'supplier' needs no name ("Provided by the supplier" is used).
// Responses: 201 { solution }; 400 bad kind or no name; 409 name taken, or a
// second "supplier" solution (only one is allowed).
async function createSolution(req, res, next) {
  const { kind = 'parts', notes } = req.body || {};
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!['parts', 'supplier'].includes(kind)) return res.status(400).json({ error: 'kind is "parts" or "supplier".' });
  if (kind === 'parts' && !name) return res.status(400).json({ error: 'Give the security solution a name, e.g. "CrowdStrike EDR".' });
  try {
    const id = await withActor(req.user.id, async (db) => {
      const label = name || 'Provided by the supplier';
      const { rows: [created] } = await db.query(
        `INSERT INTO delivery_patterns (name, kind, notes, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
        [label, kind, typeof notes === 'string' && notes.trim() ? notes.trim() : null, req.user.id]);
      await solutionAudit(db, req.user.id, 'create', created.id, label, `Security solution "${label}" created`);
      return created.id;
    });
    res.status(201).json({ solution: await solutionById(id) });
  } catch (err) {
    if (err?.code === '23505' && /uq_delivery_pattern_supplier/.test(err.constraint || '')) {
      return res.status(409).json({ error: 'There is already a "provided by the supplier" solution — add objectives to it instead.' });
    }
    const refused = refusal(err); if (refused) return res.status(refused[0]).json({ error: refused[1] });
    next(err);
  }
}

// PATCH /controls/solutions/:patternId — { name?, notes? }
// Also: the cost and effort estimates (see estimateSets); solution_pattern
// (a P1–P8 code from lib/solutionPatterns, or null); slots_not_needed (slot
// keys of that pattern). Setting solution_pattern alone resets
// slots_not_needed to empty. The parts' own slot_key values are left as they
// are when the pattern changes.
// Responses: 200 { solution }; 400 bad input, unknown slot, or nothing to
// change; 404 no such solution; 409 name taken.
async function updateSolution(req, res, next) {
  const body = req.body || {};
  const sets = []; const params = [req.params.patternId];
  if ('name' in body) {
    if (typeof body.name !== 'string' || !body.name.trim()) return res.status(400).json({ error: 'A security solution needs a name.' });
    params.push(body.name.trim()); sets.push(`name = $${params.length}`);
  }
  if ('notes' in body) { params.push(typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null); sets.push(`notes = $${params.length}`); }
  // The estimates (v170 cost, v173 effort): each set together, all null to
  // clear it. Never defaulted.
  const est = estimateSets(body, req.user.id, sets, params);
  if (est.error) return res.status(400).json({ error: est.error });
  const { costChange, effortChange } = est;
  // The security solution pattern it implements (v176): a code, or null for not
  // stated. A new pattern starts with every slot needed unless told otherwise.
  if ('solution_pattern' in body) {
    if (body.solution_pattern !== null && !patternOf(body.solution_pattern)) {
      return res.status(400).json({ error: `solution_pattern is one of ${PATTERNS.map((x) => x.code).join(', ')}, or null.` });
    }
    params.push(body.solution_pattern); sets.push(`solution_pattern = $${params.length}`);
    if (!('slots_not_needed' in body)) sets.push(`slots_not_needed = '{}'`);
  }
  if ('slots_not_needed' in body) {
    const list = body.slots_not_needed;
    if (!Array.isArray(list) || list.some((k) => typeof k !== 'string')) return res.status(400).json({ error: 'slots_not_needed is a list of slot keys.' });
    params.push([...new Set(list)]); sets.push(`slots_not_needed = $${params.length}::text[]`);
  }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to change.' });
  try {
    const found = await withActor(req.user.id, async (db) => {
      // The values before the change, for the audit narrative ("was → now").
      const before = await db.query(
        `SELECT name, cost_one_off::float AS one_off, cost_annual::float AS annual, cost_basis AS basis,
                effort_hours_month::float AS hours, effort_basis, solution_pattern
           FROM delivery_patterns WHERE id = $1`, [req.params.patternId]);
      if (!before.rows.length) return false;
      // Slots not needed must be slots of the pattern it implements.
      if ('slots_not_needed' in body) {
        const code = 'solution_pattern' in body ? body.solution_pattern : before.rows[0].solution_pattern;
        const bad = body.slots_not_needed.filter((k) => !slotOf(code, k));
        if (bad.length) {
          return { status: 400, error: code ? `${patternOf(code).name} has no slot ${bad.join(', ')}.` : 'Choose the pattern before saying which of its slots are not needed.' };
        }
      }
      const { rows: [updated] } = await db.query(
        `UPDATE delivery_patterns SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING name`, params);
      const was = before.rows[0];
      // Each piece of the narrative is '' unless that thing was in the request.
      // `x.basis && {...}` passes false (→ "not known") when there is no estimate.
      const cost = costChange
        ? `; estimated cost ${describeCost(was.basis && { oneOff: was.one_off, annual: was.annual, basis: was.basis })} → ${describeCost(costChange.basis && costChange)}`
        : '';
      const effort = effortChange
        ? `; estimated effort ${describeEffort(was.effort_basis && { hours: was.hours, basis: was.effort_basis })} → ${describeEffort(effortChange.basis && effortChange)}`
        : '';
      const label = (code) => (code ? `${code} ${patternOf(code).name}` : 'not stated');
      const pattern = 'solution_pattern' in body && was.solution_pattern !== body.solution_pattern
        ? `; pattern ${label(was.solution_pattern)} → ${label(body.solution_pattern)}` : '';
      const notNeeded = 'slots_not_needed' in body
        ? `; slots not needed: ${body.slots_not_needed.length ? body.slots_not_needed.join(', ') : 'none'}` : '';
      await solutionAudit(db, req.user.id, 'update', req.params.patternId, updated.name,
        `Security solution "${was.name}" changed${was.name !== updated.name ? ` — now "${updated.name}"` : ''}${cost}${effort}${pattern}${notNeeded}`);
      return true;
    });
    if (found && found.error) return res.status(found.status).json({ error: found.error });
    if (!found) return res.status(404).json({ error: 'Security solution not found.' });
    res.json({ solution: await solutionById(req.params.patternId) });
  } catch (err) {
    const refused = refusal(err); if (refused) return res.status(refused[0]).json({ error: refused[1] });
    next(err);
  }
}

// DELETE /controls/solutions/:patternId — out of the library, and so off every
// objective it delivered. Refused while anything else still depends on it.
// Its delivery_pattern_objectives and parts go with it (by the schema's
// cascade); an architecture rule or a system's choice that still points at it
// blocks the delete with a foreign key error, answered as 409.
// Responses: 204 deleted; 404 no such solution; 409 still depended on.
async function deleteSolution(req, res, next) {
  try {
    const gone = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `SELECT p.name, (SELECT count(*)::int FROM delivery_pattern_objectives o WHERE o.pattern_id = p.id) AS objectives
           FROM delivery_patterns p WHERE p.id = $1`, [req.params.patternId]);
      if (!rows.length) return false;
      await db.query('DELETE FROM delivery_patterns WHERE id = $1', [req.params.patternId]);
      await solutionAudit(db, req.user.id, 'delete', req.params.patternId, rows[0].name,
        `Security solution "${rows[0].name}" removed from the library${rows[0].objectives ? ` — it delivered ${rows[0].objectives} objective${rows[0].objectives === 1 ? '' : 's'}` : ''}`);
      return true;
    });
    if (!gone) return res.status(404).json({ error: 'Security solution not found.' });
    res.status(204).end();
  } catch (err) {
    if (err?.code === '23503') return res.status(409).json({ error: 'Something still depends on this security solution (an architecture rule, or a choice made on a system). Remove that first.' });
    next(err);
  }
}

// POST /controls/solutions/:patternId/objectives — { control_id }
// Responses: 201 { solution }; 400 control_id not a UUID; 404 the solution or
// the objective does not exist; 409 it already delivers that objective.
async function addSolutionObjective(req, res, next) {
  const { control_id } = req.body || {};
  if (!UUID_RE.test(control_id || '')) return res.status(400).json({ error: 'Choose a control objective.' });
  try {
    const out = await withActor(req.user.id, async (db) => {
      // Cross join of two single-row lookups: a row only when both exist.
      const { rows: [ctx] } = await db.query(
        `SELECT p.name, c.title FROM delivery_patterns p, controls c WHERE p.id = $1 AND c.id = $2`, [req.params.patternId, control_id]);
      if (!ctx) return { status: 404, error: 'Security solution or control objective not found.' };
      const ins = await db.query(
        `INSERT INTO delivery_pattern_objectives (pattern_id, control_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [req.params.patternId, control_id]);
      if (!ins.rowCount) return { status: 409, error: `"${ctx.name}" already delivers that objective.` };
      await solutionAudit(db, req.user.id, 'update', req.params.patternId, ctx.name, `Security solution "${ctx.name}" now delivers "${ctx.title}"`);
      return {};
    });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.status(201).json({ solution: await solutionById(req.params.patternId) });
  } catch (err) { next(err); }
}

// DELETE /controls/solutions/:patternId/objectives/:controlId — the solution
// stays in the library, delivering its other objectives (or none, for now).
// Responses: 200 { solution }; 400 controlId not a UUID; 404 not linked.
async function removeSolutionObjective(req, res, next) {
  if (!UUID_RE.test(req.params.controlId || '')) return res.status(400).json({ error: 'Invalid controlId.' });
  try {
    const gone = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `DELETE FROM delivery_pattern_objectives o USING delivery_patterns p, controls c
          WHERE o.pattern_id = $1 AND o.control_id = $2 AND p.id = o.pattern_id AND c.id = o.control_id
          RETURNING p.name, c.title`, [req.params.patternId, req.params.controlId]);
      if (!rows.length) return false;
      await solutionAudit(db, req.user.id, 'update', req.params.patternId, rows[0].name,
        `Security solution "${rows[0].name}" no longer delivers "${rows[0].title}"`);
      return true;
    });
    if (!gone) return res.status(404).json({ error: 'The solution does not deliver that objective.' });
    res.json({ solution: await solutionById(req.params.patternId) });
  } catch (err) { next(err); }
}

// POST /controls/solutions/:patternId/parts — { component_id, location, service_system_id?, slot_key? }
// As addPart, plus an optional slot_key, which must be a slot of the
// solution's pattern.
// Responses: 201 { solution }; 400 bad input, unknown slot or checkPart's
// refusal; 404 no such solution; 409 the part is already there.
async function addSolutionPart(req, res, next) {
  const { component_id, location, service_system_id } = req.body || {};
  const slotKey = req.body?.slot_key || null;
  if (!UUID_RE.test(component_id || '')) return res.status(400).json({ error: 'Choose a component.' });
  if (!LOCATIONS.includes(location)) return res.status(400).json({ error: 'Say where the part must be: on the system, on a security system, or once for the organisation.' });
  if (location === 'service' && !UUID_RE.test(service_system_id || '')) return res.status(400).json({ error: 'Choose the security system this part is on.' });
  try {
    const out = await withActor(req.user.id, async (db) => {
      const { rows: [solution] } = await db.query(`SELECT name, kind, solution_pattern FROM delivery_patterns WHERE id = $1`, [req.params.patternId]);
      if (!solution) return { status: 404, error: 'Security solution not found.' };
      if (slotKey && !slotOf(solution.solution_pattern, slotKey)) return { status: 400, error: `"${solution.name}" has no pattern slot ${slotKey}.` };
      const bad = await checkPart(db, { component_id, location, service_system_id });
      if (bad) return bad;
      await db.query(
        `INSERT INTO delivery_pattern_parts (pattern_id, component_id, location, service_system_id, slot_key) VALUES ($1, $2, $3, $4, $5)`,
        [req.params.patternId, component_id, location, location === 'service' ? service_system_id : null, slotKey]);
      const cc = await db.query('SELECT name FROM control_components WHERE id = $1', [component_id]);
      await solutionAudit(db, req.user.id, 'update', req.params.patternId, solution.name,
        `Part "${cc.rows[0]?.name}" (${location.replace('_', ' ')}) added to security solution "${solution.name}"`);
      return {};
    });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.status(201).json({ solution: await solutionById(req.params.patternId) });
  } catch (err) {
    const refused = refusal(err); if (refused) return res.status(refused[0]).json({ error: refused[1] });
    next(err);
  }
}

// PATCH /controls/solutions/:patternId/parts/:partId — { slot_key } (v176): the
// pattern slot this part fills, or null to let it be matched by its type and place.
// Responses: 200 { solution }; 400 no slot_key in the body, or not a slot of the
// solution's pattern (or the solution has no pattern); 404 no such part on it.
async function setSolutionPartSlot(req, res, next) {
  const body = req.body || {};
  if (!('slot_key' in body)) return res.status(400).json({ error: 'Say which slot the part fills: slot_key, or null.' });
  try {
    const out = await withActor(req.user.id, async (db) => {
      const { rows: [part] } = await db.query(
        `SELECT p.name, p.solution_pattern, cc.name AS component
           FROM delivery_pattern_parts pp
           JOIN delivery_patterns p ON p.id = pp.pattern_id
           JOIN control_components cc ON cc.id = pp.component_id
          WHERE pp.id = $1 AND pp.pattern_id = $2`, [req.params.partId, req.params.patternId]);
      if (!part) return { status: 404, error: 'Part not found.' };
      const slot = body.slot_key === null ? null : slotOf(part.solution_pattern, body.slot_key);
      if (body.slot_key !== null && !slot) {
        return { status: 400, error: part.solution_pattern ? `${patternOf(part.solution_pattern).name} has no slot ${body.slot_key}.` : 'Choose the solution\'s pattern first.' };
      }
      await db.query('UPDATE delivery_pattern_parts SET slot_key = $1 WHERE id = $2', [body.slot_key, req.params.partId]);
      await solutionAudit(db, req.user.id, 'update', req.params.patternId, part.name,
        `Part "${part.component}" of security solution "${part.name}" ${slot ? `fills "${slot.label}"` : 'is matched to its pattern by type and place'}`);
      return {};
    });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.json({ solution: await solutionById(req.params.patternId) });
  } catch (err) { next(err); }
}

// DELETE /controls/solutions/:patternId/parts/:partId
// Responses: 200 { solution }; 404 no such part on this solution.
async function removeSolutionPart(req, res, next) {
  try {
    const gone = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `DELETE FROM delivery_pattern_parts pp USING delivery_patterns p, control_components cc
          WHERE pp.id = $1 AND pp.pattern_id = $2 AND p.id = pp.pattern_id AND cc.id = pp.component_id
          RETURNING p.name, cc.name AS component`, [req.params.partId, req.params.patternId]);
      if (!rows.length) return false;
      await solutionAudit(db, req.user.id, 'update', req.params.patternId, rows[0].name,
        `Part "${rows[0].component}" removed from security solution "${rows[0].name}"`);
      return true;
    });
    if (!gone) return res.status(404).json({ error: 'Part not found.' });
    res.json({ solution: await solutionById(req.params.patternId) });
  } catch (err) { next(err); }
}

// POST /controls/:id/patterns/cirks — choose CIRKS itself as a security solution
// for this objective (owner, 2026-10-23; lib/cirksDelivers.js says which objectives
// it can deliver, and why). The first choice creates the CIRKS component and
// solution, as the person choosing; every choice is audited with the reason.
// Choosing it says HOW the objective is delivered; whether it is implemented is
// still the SoA's to say.
// The component and the solution are found by NAME (CIRKS_NAME, ignoring case
// and surrounding spaces), so one someone created by hand is reused.
// Responses:
//   201 { id, patterns } — the CIRKS solution's id and the objective's solutions
//   400 CIRKS cannot deliver this objective (not listed in lib/cirksDelivers.js)
//   404 no such objective
//   409 a same-named component is not organisation-wide, a same-named solution
//       is not made of parts, or CIRKS already delivers this objective
async function useCirks(req, res, next) {
  try {
    const out = await withActor(req.user.id, async (db) => {
      const objective = await db.query(
        `SELECT c.title, c.reference_code,
                COALESCE((SELECT json_agg(json_build_object('standard', s.code, 'ref', sc.ref_code))
                            FROM control_mappings cm
                            JOIN standard_controls sc ON sc.id = cm.standard_control_id
                            JOIN standards s ON s.id = sc.standard_id
                           WHERE cm.control_id = c.id), '[]'::json) AS refs
           FROM controls c WHERE c.id = $1`, [req.params.id]);
      if (!objective.rows.length) return { status: 404, error: 'Control objective not found.' };
      const why = cirksReasonFor(objective.rows[0].refs, objective.rows[0].reference_code);
      if (!why) return { status: 400, error: 'CIRKS does not deliver this control objective. Choose or create the security solution that does.' };

      // The component: CIRKS, once for the organisation. Created operational: the
      // person choosing it is using it, so it is demonstrably running.
      let comp = (await db.query(
        `SELECT id, instantiation FROM control_components
          WHERE component_type = 'technology' AND lower(btrim(name)) = lower($1)`, [CIRKS_NAME])).rows[0];
      if (!comp) {
        comp = (await db.query(
          `INSERT INTO control_components (component_type, name, description, instantiation, status, last_verified_at, created_by)
           VALUES ('technology', $1, $2, 'organisational', 'operational', now(), $3) RETURNING id, instantiation`,
          [CIRKS_NAME, CIRKS_COMPONENT_DESCRIPTION, req.user.id])).rows[0];
      } else if (comp.instantiation !== 'organisational') {
        return { status: 409, error: `A technology component called "${CIRKS_NAME}" exists, but is not recorded as existing once for the organisation. Say that on the component first.` };
      }

      // The solution: CIRKS, with that component as its one part, organisation-wide.
      let sol = (await db.query(
        `SELECT id, kind FROM delivery_patterns WHERE lower(btrim(name)) = lower($1)`, [CIRKS_NAME])).rows[0];
      if (!sol) {
        sol = (await db.query(
          `INSERT INTO delivery_patterns (name, kind, notes, created_by) VALUES ($1, 'parts', $2, $3) RETURNING id, kind`,
          [CIRKS_NAME, CIRKS_SOLUTION_NOTES, req.user.id])).rows[0];
        await db.query(
          `INSERT INTO delivery_pattern_parts (pattern_id, component_id, location) VALUES ($1, $2, 'organisation')`,
          [sol.id, comp.id]);
        await solutionAudit(db, req.user.id, 'create', sol.id, CIRKS_NAME,
          `Security solution "${CIRKS_NAME}" created, with CIRKS itself as its part, once for the organisation`);
      } else if (sol.kind !== 'parts') {
        return { status: 409, error: `A security solution called "${CIRKS_NAME}" exists and is not made of parts. Rename it first.` };
      }

      const ins = await db.query(
        `INSERT INTO delivery_pattern_objectives (pattern_id, control_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [sol.id, req.params.id]);
      if (!ins.rowCount) return { status: 409, error: `"${CIRKS_NAME}" already delivers this objective.` };
      await audit(db, req.user.id, 'create', req.params.id, objective.rows[0].title,
        `Security solution "${CIRKS_NAME}" chosen for "${objective.rows[0].title}" (${why.ref}): ${why.reason}`);
      return { id: sol.id };
    });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.status(201).json({ id: out.id, patterns: await patternsFor(req.params.id) });
  } catch (err) {
    const refused = refusal(err); if (refused) return res.status(refused[0]).json({ error: refused[1] });
    next(err);
  }
}

module.exports = { listSolutionPatterns, setSolutionPartSlot, useCirks, getSolution, createSolution, updateSolution, deleteSolution, addSolutionObjective,
  removeSolutionObjective, addSolutionPart, removeSolutionPart, patternsFor, deliveryFor, listSolutions, recordedOn, createPattern, updatePattern, deletePattern, addPart, removePart };
