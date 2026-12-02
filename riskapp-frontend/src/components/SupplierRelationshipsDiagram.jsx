// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/SupplierRelationshipsDiagram.jsx — used by
// pages/SupplierDetailPage.jsx (Relationships tab) and by
// components/SupplierAssuranceDiagram.jsx, which reuses assuranceOf. Draws
// through RelationDiagram, THE box-and-stick diagram (CLAUDE.md). No API
// calls: the page passes the supplier it fetched (GET /suppliers/:id).
//
// Props: supplier (below); level, the supplier's criticality (badge on its
// box, and marks the systems that set it); active, what the page has chosen:
// 'all' (the supplier box), 'rel:<relationship id>', 'sys:<system id>' or
// 'assets' (the "N more" asset box); and click handlers onSupplier,
// onRelationship(id), onSystem(id), onAsset(id), onAssets. The page turns
// these clicks into a new `active` and the list under the picture.
import { RelationDiagram } from './RelationDiagram';
import { RatingChip } from './RatingChip';
import { departmentColour } from '../utils/departmentColour';
import { contractState } from './SystemSuppliersDiagram';
import { supplierTypeLabel } from '../utils/supplierTypes';

// A supplier's relationships as a picture (owner, 2026-11-19;
// docs/relation-diagrams.md), at the head of its Relationships tab:
//
//              ┌─ Relationship  met 11/18 ──▶ System ──┬─▶ Information asset
//   Supplier ──┼─ Relationship  met 18/18 ──▶ System ──┴─▶ Information asset
//              └─ Relationship (component) ─┬▶ System ───▶ Information asset
//                                           └▶ N more systems ─▶ N more
//
// What we have with the supplier, how well each relationship is assured, and
// which systems it reaches: the systems are what make the supplier critical.
// Each relationship wears the colour of the department contracting it, and is
// toned by its assurance (every objective met, some unmet, none evidenced).
// A relationship through a component (a product, contractors) reaches every
// system recording it; those setting its criticality are drawn, the rest
// counted. On the right, the information the supplier may reach: the assets
// held in those systems, highest rated first (owner, 2026-11-19). A chosen
// relationship lights its way to its systems and their information.
//
//   supplier  GET /suppliers/:id (name, relationships with system_id/name,
//             component_name, department, status, contract, max_impact,
//             systems_touched, criticality_systems, objectives,
//             assurance_finding; information_assets with system_ids and
//             relationship_ids)

// Per relationship, at most this many systems are drawn; the rest are counted
// in one "N more" box. Likewise at most MAX_ASSETS information assets.
const MAX_SYSTEMS = 4;
const MAX_ASSETS = 8;
// An asset's highest rating across C, I and A (0 when unrated).
const top = (a) => Math.max(a.confidentiality ?? 0, a.integrity ?? 0, a.availability ?? 0);
// Short type words for a box's tag: the full ones clip it.
const SHORT = { onshore: 'Onshore', contracted_service: 'Contracted', service_provider: 'SaaS', product: 'Product' };
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// Box titles longer than this wrap onto the detail line, so the detail is dropped.
const fitsOneLine = (t) => (t || '').length <= 24;
// The impact number as a chip, or nothing when there is no rating.
const chip = (v) => (v ? <RatingChip value={v} scale="impact" variant="number" /> : null);

// How well a relationship is assured: its objectives met, and the finding.
// Returns { tone, words, short }: the box colour, a sentence for screen
// readers and lists, and the short "met 3/5" for the box's tag. A
// relationship that is not active is greyed out whatever its evidence.
export function assuranceOf(r) {
  const objs = r.objectives || [];
  const met = objs.filter((o) => o.met).length;
  const f = r.assurance_finding;
  if (r.status && r.status !== 'active') return { tone: 'quiet', words: supplierStatusWord(r.status), short: null };
  if (!objs.length) return { tone: null, words: 'no objectives expected', short: null };
  if (f && f.accepted_until) return { tone: 'warn', words: `${met}/${objs.length} met, the rest accepted`, short: `met ${met}/${objs.length}` };
  if (!f && met === objs.length) return { tone: 'good', words: `all ${objs.length} objectives met`, short: `met ${met}/${objs.length}` };
  const tone = met === 0 || f?.reason === 'no_evidence' ? 'bad' : 'warn';
  return { tone, words: `${objs.length - met} of ${objs.length} objectives unmet`, short: `met ${met}/${objs.length}` };
}
const supplierStatusWord = (s) => (s === 'ended' ? 'ended' : s);

// The systems a relationship reaches, as far as the record says: its own
// system, or the systems setting a component's criticality.
function reached(r) {
  if (r.system_id) {
    const c = (r.criticality_systems || []).find((s) => s.id === r.system_id);
    return { systems: [{ id: r.system_id, name: r.system_name, impact: c?.impact ?? r.max_impact }], more: 0 };
  }
  const all = (r.criticality_systems || []).map((s) => ({ id: s.id, name: s.name, impact: s.impact }));
  return { systems: all, more: Math.max(0, (r.systems_touched || 0) - all.length) };
}

/**
 * Builds the picture: columns supplier, relationship, system, information
 * asset. Returns { nodes, links, label } for RelationDiagram, plus what the
 * page needs to list beneath it: the chosen relationship or system, every
 * asset the supplier may reach and the assets in scope for the current choice.
 * Exported for the tests; `today` is a parameter so they can fix the date
 * used for contract state.
 */
export function supplierRelationshipsNodes(supplier, { active = null, level = null, onRelationship = () => {}, onSystem = () => {}, onSupplier = () => {}, onAsset = () => {}, onAssets = () => {}, today = new Date() } = {}) {
  // Highest impact first, then live before ended, then by name.
  const rels = [...(supplier.relationships || [])].sort((x, y) => (y.max_impact ?? 0) - (x.max_impact ?? 0)
    || Number(x.status !== 'active') - Number(y.status !== 'active')
    || (x.system_name || x.component_name || '').localeCompare(y.system_name || y.component_name || ''));
  const chosen = rels.find((r) => active === `rel:${r.id}`) || null;
  // A chosen system (owner, 2026-11-19: "use this diagram to see what a supplier
  // has access to"): it lights the relationships reaching it and the asset
  // column shows what it holds. Opening the system is from the list below.
  const chosenSys = active?.startsWith('sys:') ? active.slice(4) : null;
  const nodes = [];
  const links = [];

  // sysNodes: system id -> the system plus the relationships reaching it;
  // relSystems: relationship id -> the system ids drawn for it and how many
  // were left out; moreTotal: how many relationships have some left out
  // (only tested for > 0, to decide whether the "N more" box is drawn).
  // The systems, each drawn once however many relationships reach it.
  const sysNodes = new Map();
  const sysOrder = [];
  const relSystems = new Map();
  let moreTotal = 0;
  for (const r of rels) {
    const { systems, more } = reached(r);
    const shown = systems.slice(0, MAX_SYSTEMS);
    const hidden = more + systems.length - shown.length;
    relSystems.set(r.id, { ids: shown.map((s) => s.id), hidden });
    for (const s of shown) {
      if (!sysNodes.has(s.id)) { sysNodes.set(s.id, { ...s, rels: [] }); sysOrder.push(s.id); }
      sysNodes.get(s.id).rels.push(r.id);
    }
    if (hidden) moreTotal += 1;
  }
  // Each system sits level with the average row of the relationships reaching
  // it, so the lines between the two columns cross as little as possible.
  const relRow = new Map(rels.map((r, k) => [r.id, k]));
  const centre = (s) => s.rels.reduce((a, id) => a + relRow.get(id), 0) / s.rels.length;
  const systems = sysOrder.map((id) => sysNodes.get(id)).sort((x, y) => centre(x) - centre(y) || x.name.localeCompare(y.name));
  const yCount = systems.length + (moreTotal ? 1 : 0);
  // The information it may reach, through its live relationships only (an
  // ended one reaches nothing now), highest rated first.
  const live = new Set(rels.filter((r) => r.status === 'active').map((r) => r.id));
  const reachable = (supplier.information_assets || []).filter((a) => (a.relationship_ids || []).some((id) => live.has(id)))
    .sort((x, y) => top(y) - top(x) || x.name.localeCompare(y.name));
  // With a relationship or a system chosen, the column is what that one reaches,
  // so none of it hides behind the "N more" of the whole supplier.
  const inScope = chosen ? reachable.filter((a) => (a.relationship_ids || []).includes(chosen.id))
    : chosenSys ? reachable.filter((a) => (a.system_ids || []).includes(chosenSys)) : reachable;
  const picking = !!(chosen || chosenSys);
  // Nine assets are drawn as nine rather than eight and "1 more".
  const assets = inScope.length <= MAX_ASSETS + 1 ? inScope : inScope.slice(0, MAX_ASSETS);
  const moreAssets = inScope.length - assets.length;
  const aCount = assets.length + (moreAssets ? 1 : 0);
  // The tallest column; the others are centred against it (the *Base rows).
  const stack = Math.max(rels.length, yCount, aCount, 1);
  const aBase = (stack - aCount) / 2;
  const rBase = (stack - rels.length) / 2;
  const yBase = (stack - yCount) / 2;
  const sysRels = chosenSys ? new Set(sysNodes.get(chosenSys)?.rels || []) : null;
  // Highlight for a relationship's lines: lit in the contracting department's
  // colour when it is the chosen one, the accent when it reaches the chosen
  // system, faded otherwise; no change when nothing is chosen.
  const litFor = (rid) => (chosen ? (rid === chosen.id ? { lit: departmentColour(chosen.department_id) } : { faded: true })
    : sysRels ? (sysRels.has(rid) ? { lit: 'var(--accent)' } : { faded: true }) : {});

  nodes.push({ id: 'supplier', col: 0, row: (stack - 1) / 2, kind: 'people', stripe: 'var(--ppitf-people)',
    selected: active === 'all', tag: 'Supplier', title: supplier.name, badge: chip(level),
    detail: fitsOneLine(supplier.name) ? plural(rels.length, 'relationship') : null,
    ariaLabel: `${supplier.name}: ${plural(rels.length, 'relationship')}${level ? `, criticality ${level}` : ''}. List them all.`,
    onClick: onSupplier });

  rels.forEach((r, k) => {
    const a = assuranceOf(r);
    const c = contractState(r, today);
    const via = r.component_name ? `${r.component_name}` : r.system_name;
    // A relationship for one system is named by its contract (the system is
    // the next box); one through a component by the component, which the
    // systems do not name.
    const title = r.component_name ? `Through ${r.component_name}` : (r.contract_ref || cap(c.word));
    const hidden = relSystems.get(r.id).hidden;
    nodes.push({ id: `r-${r.id}`, col: 1, row: rBase + k, kind: r.component_name ? 'control' : 'asset',
      stripe: departmentColour(r.department_id), tone: c.tone === 'bad' ? 'bad' : a.tone,
      selected: chosen?.id === r.id, ...((chosen && chosen.id !== r.id) || (sysRels && !sysRels.has(r.id)) ? { faded: true } : {}),
      tag: [SHORT[r.relationship_type] || 'Relationship', a.short].filter(Boolean).join(' · '),
      title, detail: fitsOneLine(title) ? r.department_name : null,
      ariaLabel: `${supplierTypeLabel(r.relationship_type)} relationship, ${via}, contracted by ${r.department_name || 'no department'}: `
        + `${a.words}; contract ${c.word}; reaches ${plural(r.systems_touched || 0, 'system')}. Show it.`,
      onClick: () => onRelationship(r.id) });
    links.push({ from: 'supplier', to: `r-${r.id}`, arrow: false, dashed: r.status !== 'active', ...(litFor(r.id).lit ? litFor(r.id) : {}) });
    for (const id of relSystems.get(r.id).ids) {
      links.push({ from: `r-${r.id}`, to: `y-${id}`, dashed: r.status !== 'active',
        ...(chosenSys ? (id === chosenSys ? { lit: 'var(--accent)' } : { faded: true }) : litFor(r.id)) });
    }
    if (hidden) links.push({ from: `r-${r.id}`, to: 'y-more', dashed: true, ...(chosenSys ? { faded: true } : litFor(r.id)) });
  });

  systems.forEach((s, k) => {
    const on = chosen && s.rels.includes(chosen.id);
    const held = reachable.filter((a) => (a.system_ids || []).includes(s.id)).length;
    nodes.push({ id: `y-${s.id}`, col: 2, row: yBase + k, kind: 'asset',
      ...(chosen ? (on ? { lit: departmentColour(chosen.department_id) } : { faded: true })
        : chosenSys ? (s.id === chosenSys ? { selected: true } : { faded: true }) : {}),
      tag: s.impact === level && level ? 'Sets criticality' : 'System', title: s.name, badge: chip(s.impact),
      detail: fitsOneLine(s.name) ? (held ? `holds ${plural(held, 'asset')}` : 'holds none') : null,
      ariaLabel: `${s.name}${s.impact ? `, impact ${s.impact}` : ''}: holds ${plural(held, 'information asset')} the supplier may reach. Show them.`,
      onClick: () => onSystem(s.id) });
  });
  if (moreTotal) {
    // The total of systems left out across all relationships.
    const n = rels.reduce((m, r) => m + relSystems.get(r.id).hidden, 0);
    nodes.push({ id: 'y-more', col: 2, row: yBase + systems.length, tone: 'quiet', ...((chosen && !relSystems.get(chosen.id).hidden) || chosenSys ? { faded: true } : {}),
      tag: 'Systems', title: `${n} more`, detail: 'recording its components' });
  }
  const chosenLit = chosen ? departmentColour(chosen.department_id) : picking ? 'var(--accent)' : null;
  assets.forEach((a, k) => {
    nodes.push({ id: `a-${a.id}`, col: 3, row: aBase + k, kind: 'asset', stripe: departmentColour(a.department_id),
      ...(picking ? { lit: chosenLit } : {}),
      tag: a.is_shared ? 'Information asset · shared' : 'Information asset', title: a.name, badge: chip(top(a)),
      detail: fitsOneLine(a.name) ? a.department_name : null,
      ariaLabel: `${a.name}, ${a.department_name || 'no department'}, impact ${top(a) || 'not rated'}: held in ${plural((a.system_ids || []).length, 'system')} the supplier reaches. Open it.`,
      onClick: () => onAsset(a.id) });
    const drawn = (a.system_ids || []).filter((id) => sysNodes.has(id));
    const lineFor = (id) => (chosenSys ? (id === chosenSys ? { lit: chosenLit } : { faded: true })
      : chosen ? (sysNodes.get(id).rels.includes(chosen.id) ? { lit: chosenLit } : { faded: true }) : {});
    const lineLit = picking ? { lit: chosenLit } : {};
    for (const id of drawn) links.push({ from: `y-${id}`, to: `a-${a.id}`, arrow: false, ...lineFor(id) });
    // An asset held only in systems that were not drawn hangs off "N more".
    if (!drawn.length && moreTotal) links.push({ from: 'y-more', to: `a-${a.id}`, arrow: false, dashed: true, ...lineLit });
  });
  if (moreAssets) {
    nodes.push({ id: 'a-more', col: 3, row: aBase + assets.length, tone: 'quiet',
      selected: active === 'assets',
      tag: 'Information assets', title: `${moreAssets} more`, detail: picking ? 'all listed below' : `list all ${inScope.length}`,
      ariaLabel: `${moreAssets} more information assets${picking ? ', all listed below the picture' : ` the supplier may reach. List all ${inScope.length}`}.`,
      ...(picking ? {} : { onClick: onAssets }) });
  }
  if (rels.length && !inScope.length) {
    nodes.push({ id: 'a-none', col: 3, row: (stack - 1) / 2, tone: 'good', tag: 'Information assets', title: 'None reached',
      detail: chosenSys ? 'this system holds none' : chosen && chosen.status !== 'active' ? 'not a live relationship' : 'its systems hold none' });
  }

  if (!rels.length) {
    nodes.push({ id: 'r-none', col: 1, row: 0, tone: 'quiet', tag: 'Relationships', title: 'None recorded',
      detail: 'record one below' });
    links.push({ from: 'supplier', to: 'r-none', dashed: true });
  }

  // The whole picture in one sentence, for screen readers.
  const label = `${supplier.name} has ${plural(rels.length, 'relationship')}: `
    + rels.map((r) => `${supplierTypeLabel(r.relationship_type)} ${r.component_name ? `through ${r.component_name}` : `for ${r.system_name}`}, `
      + `contracted by ${r.department_name || 'no department'}, ${assuranceOf(r).words}`).join('; ')
    + `. It may reach ${plural(reachable.length, 'information asset')}`
    + (reachable.length ? `: ${reachable.map((a) => a.name).join(', ')}.` : '.');
  return { nodes, links, label, chosen, chosenSys, reachable, inScope };
}

// The component: computes the picture and draws it.
export function SupplierRelationshipsDiagram({ supplier, level, active, onRelationship, onSystem, onSupplier, onAsset, onAssets }) {
  const { nodes, links, label } = supplierRelationshipsNodes(supplier, { active, level, onRelationship, onSystem, onSupplier, onAsset, onAssets });
  return <RelationDiagram nodes={nodes} links={links} label={label} />;
}
