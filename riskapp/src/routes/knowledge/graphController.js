'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Walkable knowledge graph — generic one-hop neighbour resolver.
//
// GET /knowledge/graph/:type/:id returns the seed node plus its directly
// connected neighbours as a Cytoscape { nodes, edges } payload. The frontend
// seeds a canvas from a search hit and expands a node at a time ("walk the
// graph"); each click re-hits this endpoint for the tapped node.
//
// Access: gated at the route on knowledge.query (the search audience). Inside,
// the walk is scope-aware EXACTLY like searchAll — the seed must be readable by
// the caller, and each neighbour is included only if the caller holds that
// entity's read capability and (for dept-bearing types) it sits in the caller's
// department or is shared. This is the security boundary: hitting the URL
// directly can't surface anything the caller couldn't otherwise read.
//
// That boundary has gaps (see the notes at each place): a shared system's
// assets, components, controls and risks are listed with no department
// filter, so a dept-scoped reader opening a shared system sees other
// departments' asset names; and a risk's asset and actions are not filtered.
//
// Tables read: business_services, business_service_systems, information_assets,
//   systems, system_assets, system_components, system_controls, system_threats,
//   control_components, control_component_links, controls, control_threats,
//   threats, risks, security_actions, security_action_risks,
//   security_action_items.

const { query } = require('../../db/pool');
const { can, isDepartmentIsolationEnabled } = require('../../auth/permissions');
const { isDeptScoped, getUserDepartment } = require('../../auth/scoping');

// The node types a graph URL may name (:type).
const TYPES = ['service', 'asset', 'system', 'component', 'risk', 'action', 'threat', 'control'];

// read capability per node type (same caps that gate each list page)
const READ_CAP = {
  service:   'services.read',
  asset:     'assets.read',
  system:    'systems.read',
  component: 'components.read',
  risk:      'risks.read',
  action:    'actions.read',
  threat:    'threats.read',
  control:   'controls.read',
};

// Most neighbours of one kind drawn before the rest become one "+N more" node.
const PER_REL = 12; // neighbours shown per relationship before an overflow node
// controls.effectiveness (1–5) in words, for the edge label.
const MATURITY_WORDS = ['Initial', 'Developing', 'Defined', 'Managed', 'Optimising'];
const maturityLabel = (v) => (v ? MATURITY_WORDS[Math.min(Math.max(Math.round(v), 1), 5) - 1] : '');

// Cytoscape element builders. A node's id is "<type>-<uuid>" so ids from
// different tables cannot collide.
const nodeId = (type, rawId) => `${type}-${rawId}`;
const makeNode = (type, rawId, label, extra = {}) =>
  ({ data: { id: nodeId(type, rawId), rawId, type, label, ...extra } });
const makeEdge = (sourceId, targetId, kind, label = '') =>
  ({ data: { id: `e-${sourceId}__${targetId}__${kind}`, source: sourceId, target: targetId, type: kind, label } });

// ── seed fetch + access check ──────────────────────────────────────────────────
// Returns { node } | 'notfound' | 'forbidden'. deptScoped = the caller is
// confined to their department; myDept = that department.
async function fetchSeed(type, id, deptScoped, myDept) {
  switch (type) {
    case 'service': {
      const { rows } = await query(
        'SELECT id, name, department_id, is_shared FROM business_services WHERE id = $1 AND is_active = TRUE', [id]);
      if (!rows.length) return 'notfound';
      const row = rows[0];
      if (deptScoped && !(row.department_id === myDept || row.is_shared)) return 'forbidden';
      return { node: makeNode('service', row.id, row.name) };
    }
    case 'asset': {
      const { rows } = await query(
        'SELECT id, name, department_id, is_shared FROM information_assets WHERE id = $1 AND is_active = TRUE', [id]);
      if (!rows.length) return 'notfound';
      const row = rows[0];
      if (deptScoped && !(row.department_id === myDept || row.is_shared)) return 'forbidden';
      return { node: makeNode('asset', row.id, row.name) };
    }
    case 'system': {
      const { rows } = await query(
        'SELECT id, name, department_id, is_shared FROM systems WHERE id = $1 AND is_active = TRUE', [id]);
      if (!rows.length) return 'notfound';
      const row = rows[0];
      if (deptScoped && !(row.department_id === myDept || row.is_shared)) return 'forbidden';
      return { node: makeNode('system', row.id, row.name) };
    }
    case 'component': {
      const { rows } = await query(
        'SELECT id, name, component_type FROM control_components WHERE id = $1', [id]);
      if (!rows.length) return 'notfound';
      return { node: makeNode('component', rows[0].id, rows[0].name, { subtype: rows[0].component_type }) };
    }
    case 'risk': {
      const { rows } = await query(
        `SELECT r.id, r.risk_score, r.validation_status, t.name AS threat_name,
                s.name AS system_name, s.department_id, s.is_shared
         FROM risks r JOIN systems s ON s.id = r.system_id JOIN threats t ON t.id = r.threat_id
         WHERE r.id = $1 AND r.is_active = TRUE`, [id]);
      if (!rows.length) return 'notfound';
      const row = rows[0];
      if (deptScoped && !(row.department_id === myDept || row.is_shared)) return 'forbidden';
      return { node: makeNode('risk', row.id, `${row.threat_name} on ${row.system_name}`,
        { risk_score: row.risk_score, status: row.validation_status }) };
    }
    case 'action': {
      const { rows } = await query('SELECT id, title, status FROM security_actions WHERE id = $1', [id]);
      if (!rows.length) return 'notfound';
      if (deptScoped) {
        const inDept = await query(
          `SELECT 1 FROM security_action_risks sar
             JOIN risks r2   ON r2.id = sar.risk_id AND r2.is_active = TRUE
             JOIN systems s2 ON s2.id = r2.system_id
            WHERE sar.action_id = $1 AND (s2.department_id = $2 OR s2.is_shared = TRUE) LIMIT 1`, [id, myDept]);
        if (!inDept.rows.length) return 'forbidden';
      }
      return { node: makeNode('action', rows[0].id, rows[0].title, { status: rows[0].status }) };
    }
    case 'threat': {
      const { rows } = await query('SELECT id, name FROM threats WHERE id = $1 AND is_active = TRUE', [id]);
      if (!rows.length) return 'notfound';
      return { node: makeNode('threat', rows[0].id, rows[0].name) };
    }
    case 'control': {
      // Note: controls.status was dropped in 0124 (an objective's status is now
      // derived, v_control_status), so this query fails and a control seed
      // always comes back as a 500.
      const { rows } = await query('SELECT id, title, status FROM controls WHERE id = $1', [id]);
      if (!rows.length) return 'notfound';
      return { node: makeNode('control', rows[0].id, rows[0].title, { status: rows[0].status }) };
    }
    default:
      return 'notfound';
  }
}

// ── expansion ──────────────────────────────────────────────────────────────────
// ctx = { deptScoped, myDept, has, seedId, nodes, edges }. Adds the seed's
// neighbours to ctx.nodes / ctx.edges.
async function expand(type, id, ctx) {
  const { deptScoped, myDept, has, seedId, nodes, edges } = ctx;

  // Run one relationship: gate on cap, query (already LIMITed via PER_REL + window
  // count), push neighbour nodes + edges + an overflow node when truncated.
  // Each relationship's SQL must select the neighbour's id AS nid, plus
  // totalCountCol so the overflow count is known.
  async function addNeighbours({ cap, neighbourType, kind, sql, params, label, edgeLabel, extra }) {
    if (!has(cap)) return;
    const { rows } = await query(sql, params);
    for (const row of rows) {
      nodes.push(makeNode(neighbourType, row.nid, label(row), extra ? extra(row) : {}));
      edges.push(makeEdge(seedId, nodeId(neighbourType, row.nid), kind, edgeLabel ? edgeLabel(row) : ''));
    }
    // total_count comes from COUNT(*) OVER() — every matching row before LIMIT.
    // Where the SQL also says DISTINCT, it counts the rows before duplicates are
    // removed, so the "+N more" figure can be too high.
    const total = rows[0]?.total_count ?? rows.length;
    if (total > rows.length) {
      const overflowId = `overflow-${seedId}-${kind}`;
      nodes.push({ data: { id: overflowId, rawId: null, type: 'overflow', label: `+${total - rows.length} more ${kind}` } });
      edges.push(makeEdge(seedId, overflowId, kind));
    }
  }

  // dept fragment + params for a dept-bearing neighbour on its own table alias
  const deptFrag = (alias) => (deptScoped ? ` AND (${alias}.department_id = $2 OR ${alias}.is_shared = TRUE)` : '');
  // $1 = the seed id; $2 = the reader's department when scoped.
  const deptParams = deptScoped ? [id, myDept] : [id];
  // dept fragment for an action neighbour (dept derived from its linked risks' systems)
  const actionDeptFrag = (saAlias) => (deptScoped
    ? ` AND EXISTS (SELECT 1 FROM security_action_risks sar2
         JOIN risks r2 ON r2.id = sar2.risk_id AND r2.is_active = TRUE
         JOIN systems s2 ON s2.id = r2.system_id
         WHERE sar2.action_id = ${saAlias}.id AND (s2.department_id = $2 OR s2.is_shared = TRUE))`
    : '');

  // A column that counts every matching row before LIMIT (a window function).
  const totalCountCol = 'COUNT(*) OVER()::int AS total_count';
  const riskLabel = (r) => `${r.threat_name} on ${r.system_name}`;

  switch (type) {
    case 'service':
      await addNeighbours({ cap: 'assets.read', neighbourType: 'asset', kind: 'asset',
        sql: `SELECT ia.id AS nid, ia.name AS name, ${totalCountCol}
              FROM business_service_systems bss
              -- The service's assets: those its own department holds in its systems.
              JOIN business_services bsx ON bsx.id = bss.service_id
              JOIN system_assets sa ON sa.system_id = bss.system_id
              JOIN information_assets ia ON ia.id = sa.asset_id AND ia.is_active = TRUE
              WHERE bss.service_id = $1 AND (ia.department_id = bsx.department_id OR ia.is_shared)${deptFrag('ia')}
              ORDER BY ia.name LIMIT ${PER_REL}`, params: deptParams, label: (r) => r.name });
      break;

    case 'asset':
      await addNeighbours({ cap: 'services.read', neighbourType: 'service', kind: 'service',
        sql: `SELECT bs.id AS nid, bs.name AS name, ${totalCountCol}
              FROM system_assets sa
              JOIN business_service_systems bss ON bss.system_id = sa.system_id
              JOIN business_services bs ON bs.id = bss.service_id AND bs.is_active = TRUE
              JOIN information_assets iax ON iax.id = sa.asset_id
              WHERE sa.asset_id = $1 AND (iax.department_id = bs.department_id OR iax.is_shared)${deptFrag('bs')}
              ORDER BY bs.name LIMIT ${PER_REL}`, params: deptParams, label: (r) => r.name });
      await addNeighbours({ cap: 'systems.read', neighbourType: 'system', kind: 'system',
        sql: `SELECT s.id AS nid, s.name AS name, ${totalCountCol}
              FROM system_assets sa JOIN systems s ON s.id = sa.system_id AND s.is_active = TRUE
              WHERE sa.asset_id = $1${deptFrag('s')}
              ORDER BY s.name LIMIT ${PER_REL}`, params: deptParams, label: (r) => r.name });
      await addNeighbours({ cap: 'risks.read', neighbourType: 'risk', kind: 'risk',
        sql: `SELECT r.id AS nid, t.name AS threat_name, s.name AS system_name, r.risk_score, ${totalCountCol}
              FROM risks r JOIN systems s ON s.id = r.system_id JOIN threats t ON t.id = r.threat_id
              WHERE r.asset_id = $1 AND r.is_active = TRUE${deptFrag('s')}
              ORDER BY r.risk_score DESC NULLS LAST LIMIT ${PER_REL}`, params: deptParams,
        label: riskLabel, extra: (r) => ({ risk_score: r.risk_score }) });
      break;

    case 'system':
      // A system's assets, components, risks and controls are not filtered by
      // department: for a shared system a dept-scoped reader sees them all.
      await addNeighbours({ cap: 'assets.read', neighbourType: 'asset', kind: 'asset',
        sql: `SELECT ia.id AS nid, ia.name AS name, ${totalCountCol}
              FROM system_assets sa JOIN information_assets ia ON ia.id = sa.asset_id AND ia.is_active = TRUE
              WHERE sa.system_id = $1 ORDER BY ia.name LIMIT ${PER_REL}`, params: [id], label: (r) => r.name });
      await addNeighbours({ cap: 'components.read', neighbourType: 'component', kind: 'component',
        sql: `SELECT cc.id AS nid, cc.name AS name, cc.component_type AS subtype, ${totalCountCol}
              FROM system_components sc JOIN control_components cc ON cc.id = sc.component_id
              WHERE sc.system_id = $1 ORDER BY cc.name LIMIT ${PER_REL}`, params: [id],
        label: (r) => r.name, extra: (r) => ({ subtype: r.subtype }) });
      await addNeighbours({ cap: 'risks.read', neighbourType: 'risk', kind: 'risk',
        sql: `SELECT r.id AS nid, t.name AS threat_name, s.name AS system_name, r.risk_score, ${totalCountCol}
              FROM risks r JOIN systems s ON s.id = r.system_id JOIN threats t ON t.id = r.threat_id
              WHERE r.system_id = $1 AND r.is_active = TRUE
              ORDER BY r.risk_score DESC NULLS LAST LIMIT ${PER_REL}`, params: [id],
        label: riskLabel, extra: (r) => ({ risk_score: r.risk_score }) });
      await addNeighbours({ cap: 'controls.read', neighbourType: 'control', kind: 'control',
        sql: `SELECT c.id AS nid, c.title AS title, c.effectiveness AS maturity, ${totalCountCol}
              FROM system_controls sc JOIN controls c ON c.id = sc.control_id
              WHERE sc.system_id = $1 ORDER BY c.title LIMIT ${PER_REL}`, params: [id],
        label: (r) => r.title, edgeLabel: (r) => maturityLabel(r.maturity), extra: (r) => ({ maturity: r.maturity }) });
      await addNeighbours({ cap: 'threats.read', neighbourType: 'threat', kind: 'threat',
        sql: `SELECT t.id AS nid, t.name AS name, ${totalCountCol}
              FROM system_threats st JOIN threats t ON t.id = st.threat_id AND t.is_active = TRUE
              WHERE st.system_id = $1 ORDER BY t.name LIMIT ${PER_REL}`, params: [id], label: (r) => r.name });
      break;

    case 'component':
      await addNeighbours({ cap: 'controls.read', neighbourType: 'control', kind: 'control',
        sql: `SELECT c.id AS nid, c.title AS title, ccl.role AS role, ${totalCountCol}
              FROM control_component_links ccl JOIN controls c ON c.id = ccl.control_id
              WHERE ccl.component_id = $1 ORDER BY c.title LIMIT ${PER_REL}`, params: [id],
        label: (r) => r.title, edgeLabel: (r) => r.role || '' });
      await addNeighbours({ cap: 'systems.read', neighbourType: 'system', kind: 'system',
        sql: `SELECT s.id AS nid, s.name AS name, ${totalCountCol}
              FROM system_components sc JOIN systems s ON s.id = sc.system_id AND s.is_active = TRUE
              WHERE sc.component_id = $1${deptFrag('s')}
              ORDER BY s.name LIMIT ${PER_REL}`, params: deptParams, label: (r) => r.name });
      await addNeighbours({ cap: 'actions.read', neighbourType: 'action', kind: 'action',
        sql: `SELECT DISTINCT sa.id AS nid, sa.title AS title, ${totalCountCol}
              FROM security_action_items sai JOIN security_actions sa ON sa.id = sai.action_id
              WHERE sai.component_id = $1${actionDeptFrag('sa')}
              ORDER BY sa.title LIMIT ${PER_REL}`, params: deptParams, label: (r) => r.title });
      break;

    case 'risk':
      await addNeighbours({ cap: 'systems.read', neighbourType: 'system', kind: 'system',
        sql: `SELECT s.id AS nid, s.name AS name, ${totalCountCol}
              FROM risks r JOIN systems s ON s.id = r.system_id WHERE r.id = $1 LIMIT ${PER_REL}`,
        params: [id], label: (r) => r.name });
      await addNeighbours({ cap: 'threats.read', neighbourType: 'threat', kind: 'threat',
        sql: `SELECT t.id AS nid, t.name AS name, ${totalCountCol}
              FROM risks r JOIN threats t ON t.id = r.threat_id WHERE r.id = $1 LIMIT ${PER_REL}`,
        params: [id], label: (r) => r.name });
      await addNeighbours({ cap: 'assets.read', neighbourType: 'asset', kind: 'asset',
        sql: `SELECT ia.id AS nid, ia.name AS name, ${totalCountCol}
              FROM risks r JOIN information_assets ia ON ia.id = r.asset_id AND ia.is_active = TRUE
              WHERE r.id = $1 LIMIT ${PER_REL}`, params: [id], label: (r) => r.name });
      await addNeighbours({ cap: 'actions.read', neighbourType: 'action', kind: 'action',
        sql: `SELECT sa.id AS nid, sa.title AS title, ${totalCountCol}
              FROM security_action_risks sar JOIN security_actions sa ON sa.id = sar.action_id
              WHERE sar.risk_id = $1 ORDER BY sa.title LIMIT ${PER_REL}`, params: [id], label: (r) => r.title });
      break;

    case 'action':
      await addNeighbours({ cap: 'risks.read', neighbourType: 'risk', kind: 'risk',
        sql: `SELECT r.id AS nid, t.name AS threat_name, s.name AS system_name, r.risk_score, ${totalCountCol}
              FROM security_action_risks sar
              JOIN risks r   ON r.id = sar.risk_id AND r.is_active = TRUE
              JOIN systems s ON s.id = r.system_id
              JOIN threats t ON t.id = r.threat_id
              WHERE sar.action_id = $1${deptFrag('s')}
              ORDER BY r.risk_score DESC NULLS LAST LIMIT ${PER_REL}`, params: deptParams,
        label: riskLabel, extra: (r) => ({ risk_score: r.risk_score }) });
      await addNeighbours({ cap: 'controls.read', neighbourType: 'control', kind: 'control',
        sql: `SELECT DISTINCT c.id AS nid, c.title AS title, c.effectiveness AS maturity, ${totalCountCol}
              FROM security_action_items sai JOIN controls c ON c.id = sai.control_id
              WHERE sai.action_id = $1 ORDER BY c.title LIMIT ${PER_REL}`, params: [id],
        label: (r) => r.title, edgeLabel: (r) => maturityLabel(r.maturity), extra: (r) => ({ maturity: r.maturity }) });
      await addNeighbours({ cap: 'components.read', neighbourType: 'component', kind: 'component',
        sql: `SELECT DISTINCT cc.id AS nid, cc.name AS name, cc.component_type AS subtype, ${totalCountCol}
              FROM security_action_items sai JOIN control_components cc ON cc.id = sai.component_id
              WHERE sai.action_id = $1 ORDER BY cc.name LIMIT ${PER_REL}`, params: [id],
        label: (r) => r.name, extra: (r) => ({ subtype: r.subtype }) });
      break;

    case 'threat':
      await addNeighbours({ cap: 'risks.read', neighbourType: 'risk', kind: 'risk',
        sql: `SELECT r.id AS nid, t.name AS threat_name, s.name AS system_name, r.risk_score, ${totalCountCol}
              FROM risks r JOIN systems s ON s.id = r.system_id JOIN threats t ON t.id = r.threat_id
              WHERE r.threat_id = $1 AND r.is_active = TRUE${deptFrag('s')}
              ORDER BY r.risk_score DESC NULLS LAST LIMIT ${PER_REL}`, params: deptParams,
        label: riskLabel, extra: (r) => ({ risk_score: r.risk_score }) });
      await addNeighbours({ cap: 'controls.read', neighbourType: 'control', kind: 'control',
        sql: `SELECT c.id AS nid, c.title AS title, ${totalCountCol}
              FROM control_threats ct JOIN controls c ON c.id = ct.control_id
              WHERE ct.threat_id = $1 ORDER BY c.title LIMIT ${PER_REL}`, params: [id], label: (r) => r.title });
      await addNeighbours({ cap: 'systems.read', neighbourType: 'system', kind: 'system',
        sql: `SELECT s.id AS nid, s.name AS name, ${totalCountCol}
              FROM system_threats st JOIN systems s ON s.id = st.system_id AND s.is_active = TRUE
              WHERE st.threat_id = $1${deptFrag('s')}
              ORDER BY s.name LIMIT ${PER_REL}`, params: deptParams, label: (r) => r.name });
      break;

    case 'control':
      await addNeighbours({ cap: 'components.read', neighbourType: 'component', kind: 'component',
        sql: `SELECT cc.id AS nid, cc.name AS name, cc.component_type AS subtype, ccl.role AS role, ${totalCountCol}
              FROM control_component_links ccl JOIN control_components cc ON cc.id = ccl.component_id
              WHERE ccl.control_id = $1 ORDER BY cc.name LIMIT ${PER_REL}`, params: [id],
        label: (r) => r.name, edgeLabel: (r) => r.role || '', extra: (r) => ({ subtype: r.subtype }) });
      await addNeighbours({ cap: 'threats.read', neighbourType: 'threat', kind: 'threat',
        sql: `SELECT t.id AS nid, t.name AS name, ${totalCountCol}
              FROM control_threats ct JOIN threats t ON t.id = ct.threat_id AND t.is_active = TRUE
              WHERE ct.control_id = $1 ORDER BY t.name LIMIT ${PER_REL}`, params: [id], label: (r) => r.name });
      await addNeighbours({ cap: 'systems.read', neighbourType: 'system', kind: 'system',
        sql: `SELECT s.id AS nid, s.name AS name, (SELECT effectiveness FROM controls WHERE id = $1) AS maturity, ${totalCountCol}
              FROM system_controls sc JOIN systems s ON s.id = sc.system_id AND s.is_active = TRUE
              WHERE sc.control_id = $1${deptFrag('s')}
              ORDER BY s.name LIMIT ${PER_REL}`, params: deptParams,
        label: (r) => r.name, edgeLabel: (r) => maturityLabel(r.maturity) });
      await addNeighbours({ cap: 'actions.read', neighbourType: 'action', kind: 'action',
        sql: `SELECT DISTINCT sa.id AS nid, sa.title AS title, ${totalCountCol}
              FROM security_action_items sai JOIN security_actions sa ON sa.id = sai.action_id
              WHERE sai.control_id = $1${actionDeptFrag('sa')}
              ORDER BY sa.title LIMIT ${PER_REL}`, params: deptParams, label: (r) => r.title });
      break;
  }
}

// GET /knowledge/graph/:type/:id
// Params: type (one of TYPES), id (the record's UUID).
// Returns: 200 { root: { type, id }, nodes, edges }.
// Errors: 400 unknown type; 403 no department (when scoped), no read
//   capability for the type, or the seed is outside the department;
//   404 not found. A malformed id is a 400 (the error handler's
//   database-input net, app.js, H-07).
async function neighbors(req, res, next) {
  const { type, id } = req.params;
  if (!TYPES.includes(type)) return res.status(400).json({ error: `Unknown entity type "${type}".` });

  try {
    const { role, id: userId } = req.user;
    const deptScoped = isDeptScoped(role) && isDepartmentIsolationEnabled();
    const myDept = deptScoped ? await getUserDepartment(userId) : null;
    if (deptScoped && !myDept) return res.status(403).json({ error: 'No department assigned.' });

    const has = (cap) => can(role, cap).allowed;
    if (!has(READ_CAP[type])) return res.status(403).json({ error: 'Forbidden.' });

    const seed = await fetchSeed(type, id, deptScoped, myDept);
    if (seed === 'notfound') return res.status(404).json({ error: 'Not found.' });
    if (seed === 'forbidden') return res.status(403).json({ error: 'Outside your department.' });

    const nodes = [seed.node];
    const edges = [];
    await expand(type, id, { deptScoped, myDept, has, seedId: seed.node.data.id, nodes, edges });

    // de-dupe nodes/edges by id (a neighbour can be reached more than one way)
    const uniq = (arr) => {
      const seen = new Set();
      return arr.filter((e) => (seen.has(e.data.id) ? false : seen.add(e.data.id)));
    };
    res.json({ root: { type, id }, nodes: uniq(nodes), edges: uniq(edges) });
  } catch (err) {
    next(err);
  }
}

module.exports = { neighbors, TYPES };
