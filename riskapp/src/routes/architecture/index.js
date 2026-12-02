'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The security architecture library (v148, docs/system-security-view.md §4.2–§4.4):
//
//   rules     a security solution required of every system recording ANY of the
//             rule's trigger components ("Windows Server 2025 → CrowdStrike EDR");
//   roles     which system pattern slots each component can answer (v178:
//             "Windows 11 can answer: Operating system"); the system profile
//             groups that held this until v177 are retired;
//   builds    a set of components applied to a system as a COPY.
//
// Rules cite the published document they come from (a policy, standard or
// procedure in Policies & documents), so they inherit its owner, approval and
// review date. A rule's trigger is a component, or since v178 a system pattern.
// Rules are written by the security team (controls.write: admin, ciso,
// risk_analyst); builds and component roles by an architect
// (architecture.write: admin, ciso, risk_analyst, security_architect; v155).
// Reading needs controls.read. Nothing here sets a status or a score directly,
// but every successful write is followed by settle_system_security()
// (settleAfterWrite), which brings each system's objectives up to date with
// the rules — so adding a rule can change what systems are recorded as wanting.
//
// Routes:
//   GET    /architecture                               the whole library
//   GET    /architecture/system-patterns               patterns + systems + roles
//   POST   /architecture/rules                         create a rule
//   PATCH  /architecture/rules/:id                     change its document / notes
//   DELETE /architecture/rules/:id                     remove a rule
//   POST   /architecture/rules/:id/triggers            add a trigger component
//   DELETE /architecture/rules/:id/triggers/:componentId
//   POST   /architecture/rules/:id/patterns            add a system-pattern trigger
//   DELETE /architecture/rules/:id/patterns/:code
//   POST   /architecture/builds                        create a build
//   PATCH  /architecture/builds/:id                    rename / notes / pattern
//   DELETE /architecture/builds/:id
//   POST   /architecture/builds/:id/components         add a component to a build
//   DELETE /architecture/builds/:id/components/:componentId
//   GET    /architecture/components/:componentId/roles preview a roles change
//   PUT    /architecture/components/:componentId/roles save it
//
// Tables: writes architecture_rules, architecture_rule_triggers,
// architecture_rule_pattern_triggers, system_builds, system_build_components,
// control_components.roles; every write also writes its own audit_log row
// inside the same withActor transaction. Reads delivery_patterns (security
// solutions), control_components, systems, system_components, departments,
// v_component_state, v_system_wanted_solutions, v_system_slot_gaps.

const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const uuidParam    = require('../../middleware/uuidParam');
const { requireCapability, isDepartmentIsolationEnabled } = require('../../auth/permissions');
const { query, withActor, withRollback } = require('../../db/pool');
const systemPatterns = require('../../lib/systemPatterns');
const { systemFits } = require('../systems/pattern');

const router = Router();
router.use(authenticate);
// v152: a write here can change what a security solution delivers.
router.use(require('../../middleware/settleAfterWrite'));
for (const [name, guard] of uuidParam('id', 'componentId')) router.param(name, guard);

const canView  = requireCapability('controls.read');
const canWrite = requireCapability('controls.write');
// v155: component roles (the template, v178) and the patterns (builds) are an
// architect's work; the rules that REQUIRE a security solution stay with the
// security team.
const canArchitect = requireCapability('architecture.write');
const guardFor = (path) => (path === 'rules' ? canWrite : canArchitect);

// Shape check for ids that arrive in the body (:id params use uuidParam).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A trimmed non-empty string, or null for anything else (blank, not a string).
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// One audit_log row, written on the caller's transaction client.
async function audit(db, userId, entityType, id, label, action, narrative) {
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, human_narrative)
     VALUES ($1, $2, $3, $4, $5, $6)`, [userId, action, entityType, id, label, narrative]);
}

// Map a database error to [status, message] for the caller, or null if it is
// not one we explain. 'architecture_document' is the hint a trigger raises when
// a rule cites something that is not a policy, standard or procedure.
// 23505 = unique violation; 23503 = foreign key violation.
function refusal(err) {
  if (err?.hint === 'architecture_document') return [400, 'Cite a policy, standard or procedure from Policies & documents. A guideline is advisory and cannot require anything.'];
  if (err?.code === '23505') {
    if (/uq_architecture_rule/.test(err.constraint || '')) return [409, 'That document already requires this security solution. Add triggers to the existing rule instead.'];
    if (/uq_system_build_name/.test(err.constraint || '')) return [409, 'A build with that name already exists.'];
    return [409, 'That is already there.'];
  }
  if (err?.code === '23503') return [400, 'The component, document or security solution does not exist.'];
  return null;
}
// fail(res, next)(err): answer with refusal()'s status, or pass err on (500).
const fail = (res, next) => (err) => {
  const refused = refusal(err);
  if (refused) return res.status(refused[0]).json({ error: refused[1] });
  return next(err);
};

// SQL fragment: a JSON array of the components in a link table (`table`,
// whose `key` column points at the parent aliased o), each with how many
// active systems record it. table/key are fixed names from this file.
const componentList = (table, key) => `
  COALESCE((SELECT json_agg(json_build_object('id', cc.id, 'name', cc.name, 'component_type', cc.component_type,
                                              'systems', (SELECT count(*)::int FROM system_components x
                                                            JOIN systems s ON s.id = x.system_id AND s.is_active
                                                           WHERE x.component_id = cc.id))
                            ORDER BY cc.name)
              FROM ${table} t JOIN control_components cc ON cc.id = t.component_id
             WHERE t.${key} = o.id), '[]')`;

// Every rule with its solution (p), cited document (doc), trigger components,
// system-pattern triggers, and how many systems it currently applies to.
// Callers append WHERE / ORDER BY.
const RULES_SQL = `
  SELECT o.id, o.notes, o.pattern_id, p.name AS pattern_name,
         o.standard_id, doc.name AS standard_name, doc.document_kind AS standard_kind,
         ${componentList('architecture_rule_triggers', 'rule_id')} AS triggers,
         COALESCE((SELECT array_agg(pt.system_pattern ORDER BY pt.system_pattern)
                     FROM architecture_rule_pattern_triggers pt WHERE pt.rule_id = o.id), '{}') AS pattern_triggers,
         (SELECT count(DISTINCT w.system_id)::int FROM v_system_wanted_solutions w WHERE w.rule_id = o.id) AS systems
    FROM architecture_rules o
    JOIN delivery_patterns p    ON p.id = o.pattern_id
    JOIN control_components doc ON doc.id = o.standard_id`;

// The roles a component can play (v178), each with the components that can
// play it, for the System patterns page and the system creation wizard.
async function rolesWithMembers() {
  const { rows } = await query(`
    SELECT r AS role, json_agg(json_build_object('id', cc.id, 'name', cc.name, 'component_type', cc.component_type,
                                                 'roles', cc.roles, 'instantiation', cc.instantiation) ORDER BY lower(cc.name)) AS members
      FROM control_components cc, unnest(cc.roles) r
     GROUP BY r`);
  // unnest(cc.roles) gives one row per (component, role) it can play; grouped
  // by role. Roles no component plays are added with an empty member list.
  const membersByRole = Object.fromEntries(rows.map((row) => [row.role, row.members]));
  return systemPatterns.ROLES.map((role) => ({ ...role, members: membersByRole[role.key] || [] }));
}

// Every build with its components. Callers append WHERE / ORDER BY.
const BUILDS_SQL = `
  SELECT o.id, o.name, o.notes, o.system_pattern,
         ${componentList('system_build_components', 'build_id')} AS components
    FROM system_builds o`;

// A build's system pattern (v182): one of the patterns, or null (not stated,
// allowed with a warning). Returns { value } or { error }.
function buildPattern(v) {
  if (v === null || v === '') return { value: null };
  if (systemPatterns.patternOf(v)) return { value: v };
  return { error: `system_pattern is one of ${systemPatterns.PATTERNS.map((p) => p.code).join(', ')}, or null.` };
}
// "S2 Software as a service (SaaS)"-style words for the audit narrative.
const patternWords = (code) => (code ? `${code} ${systemPatterns.patternOf(code).name}` : 'no pattern');

// ── GET /architecture ─────────────────────────────────────────────────────────
// The whole library in one read: it is small, and the page shows all three.
// Returns { rules, roles, builds, documents (policies/standards/procedures a
// rule may cite, with their state), active_systems }.
router.get('/', canView, async (req, res, next) => {
  try {
    const [rules, roles, builds, documents, systems] = await Promise.all([
      query(`${RULES_SQL} ORDER BY lower(p.name), lower(doc.name)`),
      rolesWithMembers(),
      query(`${BUILDS_SQL} ORDER BY lower(o.name)`),
      // The documents a rule can cite (v139): not guidelines.
      query(`SELECT st.component_id AS id, cc.name, cc.document_kind, st.status
               FROM control_components cc JOIN v_component_state st ON st.component_id = cc.id
              WHERE cc.component_type = 'information' AND cc.document_kind IN ('policy', 'standard', 'procedure')
              ORDER BY lower(cc.name)`),
      query(`SELECT count(*)::int AS n FROM systems WHERE is_active`),
    ]);
    res.json({
      rules: rules.rows, roles, builds: builds.rows,
      documents: documents.rows, active_systems: systems.rows[0].n,
    });
  } catch (err) { next(err); }
});

// ── GET /architecture/system-patterns ─────────────────────────────────────────
// The eight system patterns (v177; S7, S8 v181), each with the active systems that follow it
// and how they measure up, and the systems whose pattern is not stated (each with
// the components it records and their roles). The
// systems are scoped as GET /systems scopes them: with department isolation on,
// an IAM or IAO sees their own department's systems and shared ones.
// Returns { patterns: [pattern + count of systems following it], systems:
// [system + pattern_fit, and for one with no pattern, recorded: its
// components], roles }.
const DEPT_SCOPED = new Set(['information_asset_manager', 'information_asset_owner']);
router.get('/system-patterns', canView, async (req, res, next) => {
  try {
    const scoped = isDepartmentIsolationEnabled() && DEPT_SCOPED.has(req.user.role);
    const { rows } = await query(`
      SELECT s.id, s.name, s.system_pattern, s.is_security_system, d.name AS department_name
        FROM systems s LEFT JOIN departments d ON d.id = s.department_id
       WHERE s.is_active
         AND (NOT $1::boolean
              OR s.is_shared
              OR s.department_id = (SELECT department_id FROM users WHERE id = $2))
       ORDER BY lower(s.name)`, [scoped, req.user.id]);
    // fits: system id -> how well the system matches its stated pattern.
    const fits = await systemFits(rows.map((system) => system.id));
    // A system with no pattern carries what it records, with each component's
    // roles, so an architect can see which pattern it is closest to, or that
    // none fits and a new one may be needed (owner, 2026-11-17).
    const unstated = rows.filter((system) => !system.system_pattern).map((system) => system.id);
    // recorded: system id -> its components, for the systems with no pattern.
    const recorded = new Map(unstated.map((id) => [id, []]));
    if (unstated.length) {
      const { rows: comps } = await query(`
        SELECT x.system_id, cc.id, cc.name, cc.component_type, cc.roles
          FROM system_components x JOIN control_components cc ON cc.id = x.component_id
         WHERE x.system_id = ANY($1::uuid[])
         ORDER BY lower(cc.name)`, [unstated]);
      for (const comp of comps) recorded.get(comp.system_id).push({ id: comp.id, name: comp.name, component_type: comp.component_type, roles: comp.roles || [] });
    }
    const systems = rows.map((system) => ({
      ...system, pattern_fit: fits.get(system.id),
      ...(system.system_pattern ? {} : { recorded: recorded.get(system.id) }),
    }));
    res.json({
      patterns: systemPatterns.PATTERNS.map((pattern) => ({ ...pattern, systems: systems.filter((system) => system.system_pattern === pattern.code).length })),
      systems,
      roles: await rolesWithMembers(),
    });
  } catch (err) { next(err); }
});

// ── Generic member lists (triggers, members, build components) ────────────────
// One shape for every "this thing has a list of components" table.
// Registers two routes for a parent kind (rules -> triggers, builds -> components):
//   POST   /<path>/:id/<segment>               body { component_id }
//          201 { ok: true }; 400 bad/unknown component; 404 unknown parent;
//          409 already in the list
//   DELETE /<path>/:id/<segment>/:componentId  204; 404 when not in the list
// Options: table/key = the link table and its parent-id column; parent = the
// parent table; parentLabel = SQL for the parent's display name (alias o);
// entityType = audit_log entity_type; noun = words for messages.
function componentListRoutes(path, { table, key, parent, parentLabel, entityType, noun }) {
  router.post(`/${path}/:id/${noun.segment}`, guardFor(path), async (req, res, next) => {
    const { component_id } = req.body || {};
    if (!UUID_RE.test(component_id || '')) return res.status(400).json({ error: 'Choose a component.' });
    try {
      const out = await withActor(req.user.id, async (db) => {
        const parentRow = await db.query(`SELECT ${parentLabel} AS label FROM ${parent} o WHERE o.id = $1`, [req.params.id]);
        if (!parentRow.rows.length) return { status: 404, error: 'Not found.' };
        const componentRow = await db.query('SELECT name FROM control_components WHERE id = $1', [component_id]);
        if (!componentRow.rows.length) return { status: 400, error: 'The component does not exist.' };
        const ins = await db.query(
          `INSERT INTO ${table} (${key}, component_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [req.params.id, component_id]);
        if (!ins.rowCount) return { status: 409, error: `"${componentRow.rows[0].name}" is already ${noun.already}.` };
        await audit(db, req.user.id, entityType, req.params.id, parentRow.rows[0].label, 'update',
          `${noun.title} "${componentRow.rows[0].name}" added to ${entityType.replace(/_/g, ' ')} "${parentRow.rows[0].label}"`);
        return { ok: true };
      });
      if (out.error) return res.status(out.status).json({ error: out.error });
      res.status(201).json({ ok: true });
    } catch (err) { fail(res, next)(err); }
  });

  router.delete(`/${path}/:id/${noun.segment}/:componentId`, guardFor(path), async (req, res, next) => {
    try {
      // The USING joins are there to RETURN the names for the audit row.
      const gone = await withActor(req.user.id, async (db) => {
        const { rows } = await db.query(
          `DELETE FROM ${table} t USING control_components cc, ${parent} o
            WHERE t.${key} = $1 AND t.component_id = $2 AND cc.id = t.component_id AND o.id = t.${key}
            RETURNING cc.name, ${parentLabel} AS label`, [req.params.id, req.params.componentId]);
        if (!rows.length) return false;
        await audit(db, req.user.id, entityType, req.params.id, rows[0].label, 'update',
          `${noun.title} "${rows[0].name}" removed from ${entityType.replace(/_/g, ' ')} "${rows[0].label}"`);
        return true;
      });
      if (!gone) return res.status(404).json({ error: 'Not found.' });
      res.status(204).end();
    } catch (err) { next(err); }
  });
}

// A rule is named for what it requires and where it comes from.
const RULE_LABEL = `(SELECT p.name || ' — ' || d.name FROM delivery_patterns p, control_components d
                      WHERE p.id = o.pattern_id AND d.id = o.standard_id)`;

componentListRoutes('rules', {
  table: 'architecture_rule_triggers', key: 'rule_id', parent: 'architecture_rules',
  parentLabel: RULE_LABEL, entityType: 'architecture_rule',
  noun: { segment: 'triggers', title: 'Trigger', already: 'a trigger of this rule' },
});
componentListRoutes('builds', {
  table: 'system_build_components', key: 'build_id', parent: 'system_builds',
  parentLabel: 'o.name', entityType: 'system_build',
  noun: { segment: 'components', title: 'Component', already: 'in this build' },
});

// ── Rules ─────────────────────────────────────────────────────────────────────
// POST /architecture/rules — { pattern_id, standard_id, notes?, trigger_ids? }
// pattern_id = the security solution required; standard_id = the document
// (a control_components row) the requirement comes from. Returns 201 { rule }.
// 400 bad ids, or a document that is not a policy/standard/procedure, or an
// unknown id; 409 that document already requires that solution.
router.post('/rules', canWrite, async (req, res, next) => {
  const { pattern_id, standard_id, trigger_ids = [] } = req.body || {};
  if (!UUID_RE.test(pattern_id || '')) return res.status(400).json({ error: 'Choose the security solution the rule requires.' });
  if (!UUID_RE.test(standard_id || '')) return res.status(400).json({ error: 'Choose the document the rule comes from.' });
  if (!Array.isArray(trigger_ids) || !trigger_ids.every((triggerId) => UUID_RE.test(triggerId))) {
    return res.status(400).json({ error: 'trigger_ids must be a list of component ids.' });
  }
  try {
    const id = await withActor(req.user.id, async (db) => {
      const { rows: [rule] } = await db.query(
        `INSERT INTO architecture_rules (pattern_id, standard_id, notes, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
        [pattern_id, standard_id, text(req.body.notes), req.user.id]);
      for (const triggerId of trigger_ids) {
        await db.query(`INSERT INTO architecture_rule_triggers (rule_id, component_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [rule.id, triggerId]);
      }
      const { rows: [labelRow] } = await db.query(`SELECT ${RULE_LABEL} AS label FROM architecture_rules o WHERE o.id = $1`, [rule.id]);
      await audit(db, req.user.id, 'architecture_rule', rule.id, labelRow.label, 'create', `Architecture rule created: ${labelRow.label}`);
      return rule.id;
    });
    const { rows } = await query(`${RULES_SQL} WHERE o.id = $1`, [id]);
    res.status(201).json({ rule: rows[0] });
  } catch (err) { fail(res, next)(err); }
});

// PATCH /architecture/rules/:id — { standard_id?, notes? }. The solution is what
// the rule IS; to require a different one, write a different rule.
// Returns { rule }. 400 when pattern_id is sent, a bad standard_id, or nothing
// to change; 404 unknown rule.
router.patch('/rules/:id', canWrite, async (req, res, next) => {
  const body = req.body || {};
  if ('pattern_id' in body) return res.status(400).json({ error: 'A rule\'s security solution cannot change — write a new rule for the other solution.' });
  // sets: the "column = $n" pieces for the fields sent; $1 is the rule id.
  const sets = []; const params = [req.params.id];
  if ('standard_id' in body) {
    if (!UUID_RE.test(body.standard_id || '')) return res.status(400).json({ error: 'Choose the document the rule comes from.' });
    params.push(body.standard_id); sets.push(`standard_id = $${params.length}`);
  }
  if ('notes' in body) { params.push(text(body.notes)); sets.push(`notes = $${params.length}`); }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to change.' });
  try {
    const found = await withActor(req.user.id, async (db) => {
      const { rowCount } = await db.query(`UPDATE architecture_rules SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
      if (!rowCount) return false;
      const { rows: [labelRow] } = await db.query(`SELECT ${RULE_LABEL} AS label FROM architecture_rules o WHERE o.id = $1`, [req.params.id]);
      await audit(db, req.user.id, 'architecture_rule', req.params.id, labelRow.label, 'update', `Architecture rule changed: ${labelRow.label}`);
      return true;
    });
    if (!found) return res.status(404).json({ error: 'Rule not found.' });
    const { rows } = await query(`${RULES_SQL} WHERE o.id = $1`, [req.params.id]);
    res.json({ rule: rows[0] });
  } catch (err) { fail(res, next)(err); }
});

// DELETE /architecture/rules/:id — 204; 404 unknown rule. Its triggers go with
// it (foreign keys).
router.delete('/rules/:id', canWrite, async (req, res, next) => {
  try {
    const gone = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(`SELECT ${RULE_LABEL} AS label FROM architecture_rules o WHERE o.id = $1`, [req.params.id]);
      if (!rows.length) return false;
      await db.query('DELETE FROM architecture_rules WHERE id = $1', [req.params.id]);
      await audit(db, req.user.id, 'architecture_rule', req.params.id, rows[0].label, 'delete', `Architecture rule removed: ${rows[0].label}`);
      return true;
    });
    if (!gone) return res.status(404).json({ error: 'Rule not found.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

// ── Builds: name + notes ──────────────────────────────────────────────────────
// Registers create / edit / delete for a named library item (today only builds):
//   POST   /<path>      { name, notes?, system_pattern? } -> 201 { build }
//   PATCH  /<path>/:id  any of { name, notes, system_pattern } -> { build }
//   DELETE /<path>/:id  -> 204
// 400 missing name / bad pattern / nothing to change; 404 unknown; 409 a build
// with that name exists. The reply key is the last word of entityType
// ('system_build' -> 'build').
function namedRoutes(path, { table, entityType, noun, sql }) {
  router.post(`/${path}`, guardFor(path), async (req, res, next) => {
    const body = req.body || {};
    const name = text(body.name);
    if (!name) return res.status(400).json({ error: `Give the ${noun} a name.` });
    const pat = 'system_pattern' in body ? buildPattern(body.system_pattern) : { value: null };
    if (pat.error) return res.status(400).json({ error: pat.error });
    try {
      const id = await withActor(req.user.id, async (db) => {
        const cols = ['name', 'notes', 'created_by', 'system_pattern']; const vals = [name, text(body.notes), req.user.id, pat.value];
        const { rows: [created] } = await db.query(
          `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, vals);
        await audit(db, req.user.id, entityType, created.id, name, 'create', `${noun[0].toUpperCase()}${noun.slice(1)} "${name}" created, following ${patternWords(pat.value)}`);
        return created.id;
      });
      const { rows } = await query(`${sql} WHERE o.id = $1`, [id]);
      res.status(201).json({ [entityType.split('_').pop()]: rows[0] });
    } catch (err) { fail(res, next)(err); }
  });

  router.patch(`/${path}/:id`, guardFor(path), async (req, res, next) => {
    const body = req.body || {};
    const sets = []; const params = [req.params.id];
    if ('name' in body) {
      if (!text(body.name)) return res.status(400).json({ error: `A ${noun} needs a name.` });
      params.push(text(body.name)); sets.push(`name = $${params.length}`);
    }
    if ('notes' in body) { params.push(text(body.notes)); sets.push(`notes = $${params.length}`); }
    if ('system_pattern' in body) {
      const pat = buildPattern(body.system_pattern);
      if (pat.error) return res.status(400).json({ error: pat.error });
      params.push(pat.value); sets.push(`system_pattern = $${params.length}`);
    }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to change.' });
    try {
      const found = await withActor(req.user.id, async (db) => {
        const { rows } = await db.query(
          `UPDATE ${table} SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING name, system_pattern`, params);
        if (!rows.length) return false;
        const what = 'system_pattern' in body ? `now follows ${patternWords(rows[0].system_pattern)}` : 'changed';
        await audit(db, req.user.id, entityType, req.params.id, rows[0].name, 'update', `${noun[0].toUpperCase()}${noun.slice(1)} "${rows[0].name}" ${what}`);
        return true;
      });
      if (!found) return res.status(404).json({ error: 'Not found.' });
      const { rows } = await query(`${sql} WHERE o.id = $1`, [req.params.id]);
      res.json({ [entityType.split('_').pop()]: rows[0] });
    } catch (err) { fail(res, next)(err); }
  });

  router.delete(`/${path}/:id`, guardFor(path), async (req, res, next) => {
    try {
      const gone = await withActor(req.user.id, async (db) => {
        const { rows } = await db.query(`DELETE FROM ${table} WHERE id = $1 RETURNING name`, [req.params.id]);
        if (!rows.length) return false;
        await audit(db, req.user.id, entityType, req.params.id, rows[0].name, 'delete', `${noun[0].toUpperCase()}${noun.slice(1)} "${rows[0].name}" removed`);
        return true;
      });
      if (!gone) return res.status(404).json({ error: 'Not found.' });
      res.status(204).end();
    } catch (err) { next(err); }
  });
}

namedRoutes('builds', { table: 'system_builds', entityType: 'system_build', noun: 'build', sql: BUILDS_SQL });

// ── A rule's system pattern triggers (v178) ───────────────────────────────────
// POST /architecture/rules/:id/patterns { system_pattern }; DELETE …/patterns/:code.
// "Every supplier-run service needs Provided by the supplier": a system pattern
// as a trigger, beside the rule's trigger components. The security team's, as
// the rest of the rule.
// POST: 201 { ok: true }; 400 not a pattern code; 404 unknown rule; 409
// already a trigger. DELETE: 204; 404 when it was not a trigger.
router.post('/rules/:id/patterns', canWrite, async (req, res, next) => {
  const code = (req.body || {}).system_pattern;
  if (!systemPatterns.patternOf(code)) {
    return res.status(400).json({ error: `system_pattern is one of ${systemPatterns.PATTERNS.map((p) => p.code).join(', ')}.` });
  }
  try {
    const out = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(`SELECT ${RULE_LABEL} AS label FROM architecture_rules o WHERE o.id = $1`, [req.params.id]);
      if (!rows.length) return { status: 404, error: 'Rule not found.' };
      const ins = await db.query(
        'INSERT INTO architecture_rule_pattern_triggers (rule_id, system_pattern) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [req.params.id, code]);
      if (!ins.rowCount) return { status: 409, error: 'That system pattern is already a trigger of this rule.' };
      await audit(db, req.user.id, 'architecture_rule', req.params.id, rows[0].label, 'update',
        `System pattern ${code} ${systemPatterns.patternOf(code).name} added as a trigger of "${rows[0].label}"`);
      return { ok: true };
    });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

router.delete('/rules/:id/patterns/:code', canWrite, async (req, res, next) => {
  try {
    const gone = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `DELETE FROM architecture_rule_pattern_triggers t USING architecture_rules o
          WHERE t.rule_id = $1 AND t.system_pattern = $2 AND o.id = t.rule_id RETURNING ${RULE_LABEL} AS label`,
        [req.params.id, req.params.code]);
      if (!rows.length) return false;
      await audit(db, req.user.id, 'architecture_rule', req.params.id, rows[0].label, 'update',
        `System pattern ${req.params.code} removed as a trigger of "${rows[0].label}"`);
      return true;
    });
    if (!gone) return res.status(404).json({ error: 'Not found.' });
    res.status(204).end();
  } catch (err) { next(err); }
});

// ── A component's roles (v178) ────────────────────────────────────────────────
// GET /architecture/components/:componentId/roles?roles=a,b  what changing them would do
// PUT /architecture/components/:componentId/roles  { roles, confirm_gaps? }
//
// Changing what a component can answer ripples through every system recording
// it: a slot it answered may be left empty. The preview runs the real change and
// rolls it back (withRollback), so it cannot disagree with saving. A change that
// leaves a system with a new gap is refused (409, with the preview) unless the
// caller says they know (confirm_gaps). It changes no security solution: the
// triggers follow components, not roles. Audited with the systems it touched.
//
// parseRoles: accepts an array, or a comma-separated string (the GET query);
// returns { roles: sorted, de-duplicated } or { error }.
function parseRoles(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',').filter(Boolean) : null;
  if (!list) return { error: 'roles is a list of roles.' };
  const keys = systemPatterns.ROLES.map((role) => role.key);
  const bad = list.filter((key) => !keys.includes(key));
  if (bad.length) return { error: `Not a role: ${bad.join(', ')}. Roles are ${keys.join(', ')}.` };
  return { roles: [...new Set(list)].sort() };
}

// Make the roles change on db (a transaction the caller commits or rolls back)
// and report its effect: for each active system recording the component, the
// slot gaps (v_system_slot_gaps) it gains and loses. Returns null when the
// component does not exist, else { component (with its OLD roles), roles (the
// new ones), systems: [{ id, name, system_pattern, new_gaps, closed_gaps }],
// gaps_created (how many systems gain a gap) }.
async function roleChange(db, componentId, roles) {
  const { rows: [current] } = await db.query('SELECT name, roles FROM control_components WHERE id = $1', [componentId]);
  if (!current) return null;
  const gapsSql = `
    SELECT s.id, s.name, s.system_pattern,
           COALESCE((SELECT array_agg(g.label ORDER BY g.sort_index) FROM v_system_slot_gaps g WHERE g.system_id = s.id), '{}') AS gaps
      FROM systems s JOIN system_components x ON x.system_id = s.id AND x.component_id = $1
     WHERE s.is_active ORDER BY lower(s.name)`;
  const before = (await db.query(gapsSql, [componentId])).rows;
  await db.query('UPDATE control_components SET roles = $2 WHERE id = $1', [componentId, roles]);
  // after: system id -> its gaps once the change is made.
  const after = new Map((await db.query(gapsSql, [componentId])).rows.map((row) => [row.id, row.gaps]));
  const systems = before.map((row) => {
    const now = after.get(row.id) || [];
    return { id: row.id, name: row.name, system_pattern: row.system_pattern,
      new_gaps: now.filter((gap) => !row.gaps.includes(gap)), closed_gaps: row.gaps.filter((gap) => !now.includes(gap)) };
  });
  return { component: { id: componentId, name: current.name, roles: current.roles }, roles, systems,
    gaps_created: systems.filter((sys) => sys.new_gaps.length).length };
}

// A role key's display label, for the audit narrative.
const roleLabel = (key) => systemPatterns.ROLES.find((role) => role.key === key)?.labels[0] || key;

// GET preview: ?roles=a,b (empty = no roles). Runs the change inside a
// transaction that is always rolled back (withRollback), and returns
// roleChange()'s report. 400 unknown role; 404 unknown component.
router.get('/components/:componentId/roles', canArchitect, async (req, res, next) => {
  const parsed = parseRoles(req.query.roles ?? '');
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const preview = await withRollback(req.user.id, (db) => roleChange(db, req.params.componentId, parsed.roles));
    if (!preview) return res.status(404).json({ error: 'Component not found.' });
    res.json(preview);
  } catch (err) { next(err); }
});

// PUT: body { roles: [...], confirm_gaps?: true }. Returns 200 with the same
// report as the preview. 409 { code: 'role_change_leaves_gaps', error, preview }
// when a system would gain a gap and confirm_gaps was not true (nothing saved);
// 400 unknown role; 404 unknown component.
router.put('/components/:componentId/roles', canArchitect, async (req, res, next) => {
  const body = req.body || {};
  const parsed = parseRoles(body.roles);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const out = await withActor(req.user.id, async (db) => {
      const change = await roleChange(db, req.params.componentId, parsed.roles);
      if (!change) return { status: 404, body: { error: 'Component not found.' } };
      if (change.gaps_created && body.confirm_gaps !== true) {
        // Thrown so withActor rolls the change back.
        const refusalError = new Error('gaps'); refusalError.refusal = { status: 409, body: { code: 'role_change_leaves_gaps',
          error: `This leaves ${change.gaps_created} system${change.gaps_created === 1 ? '' : 's'} with a gap. Confirm to go ahead.`, preview: change } };
        throw refusalError;
      }
      const was = change.component.roles.map(roleLabel).join(', ') || 'none';
      const now = change.roles.map(roleLabel).join(', ') || 'none';
      const touched = change.systems.filter((sys) => sys.new_gaps.length || sys.closed_gaps.length);
      await audit(db, req.user.id, 'control_components', req.params.componentId, change.component.name, 'update',
        `"${change.component.name}" can answer: ${was} → ${now}. ${change.systems.length} system${change.systems.length === 1 ? '' : 's'} record it`
        + (touched.length ? `; ${touched.map((sys) => `${sys.name}${sys.new_gaps.length ? ` now lacks ${sys.new_gaps.join(', ')}` : ''}${sys.closed_gaps.length ? ` now has ${sys.closed_gaps.join(', ')}` : ''}`).join('; ')}` : '; no slot changes'));
      return { status: 200, body: change };
    });
    res.status(out.status).json(out.body);
  } catch (err) {
    if (err.refusal) return res.status(err.refusal.status).json(err.refusal.body);
    next(err);
  }
});

module.exports = router;
