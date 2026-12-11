// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { RelationDiagram } from './RelationDiagram';
import { RiskGrid } from './RiskGrid';
import { probabilityLabel, impactLabel } from '../utils/ratingScale';

// "How bad is it?" as a picture (owner, 2026-11-19; docs/relation-diagrams.md):
//
//   Threat ─┬─ objective ─┬─▶ Likelihood now ──╮
//           ├─ objective ─┤                    ▼
//           └─ objective ─┘              ┌───────────┐
//   Information asset ──────────────────▶│ the grid  │
//                                        └───────────┘
//
// The threat fans out to the objectives against it; those in place feed the
// likelihood (the one setting it drawn heavy); the likelihood drops into the
// grid's likelihood axis and the asset that sets the impact runs into its impact
// axis. Every box is a way into the record: `onGo(section, elementId)` opens the
// section beneath and scrolls to the row.
//
// `a` is GET /risks/:id/answer.
//
// Used by RiskDetailPage (the "How bad is it?" section) and SystemRisksDiagram
// (which reuses riskScoreNodes); drawn by RelationDiagram, THE box-and-stick
// diagram, with RiskGrid as the box the lines run into. No API calls.
// Props: answer (the risk answer), onGo(section, elementId).
// Only the dimension setting the score (score.driving[0]) is drawn: the score
// is the worst of C, I and A, so that is the one the reader needs.

// Words and letters for the three dimensions; MAX_SHOWN objective boxes before "n more".
const DIM = { c: 'confidentiality', i: 'integrity', a: 'availability' };
const LETTER = { c: 'C', i: 'I', a: 'A' };
const MAX_SHOWN = 5;
// Words for each objective status the API gives (see utils/objectiveStatus.js).
const STATE = {
  operational: 'in place', degraded: 'degraded', missing: 'missing', unknown: 'not checked',
  not_recorded: 'not recorded', not_applicable: 'not applicable',
};
// Statuses that count as in place, so feed the likelihood box.
const IN_PLACE = new Set(['operational', 'degraded']);
const shortRef = (ref) => (ref ? ref.replace(/^CIRKS1\./, '') : null);

// Setting first, then in place, then the rest: the reader sees what holds the
// likelihood down before what does not.
function order(objectives) {
  const rank = (o) => (o.sets ? 0 : o.status === 'operational' ? 1 : o.status === 'degraded' ? 2
    : o.status === 'not_applicable' ? 4 : 3);
  return [...objectives].sort((x, y) => rank(x) - rank(y) || x.title.localeCompare(y.title));
}

// riskScoreNodes — the boxes and lines for one risk, plus a sentence saying
// the same thing for screen readers. Returned rather than drawn so other
// diagrams can reuse it. Columns: 0 threat and asset, 1 objectives,
// 2 likelihood (and target), 3 the grid. Rows may be fractional.
export function riskScoreNodes(a, onGo = () => {}) {
  const score = a.score;
  const why = a.why;
  const dim = score.driving[0];
  const objectives = order(why.objectives || []);
  const shown = objectives.slice(0, MAX_SHOWN);
  const more = objectives.length - shown.length;
  // Rows the objective column takes; the threat and likelihood sit at its middle
  // and the asset and grid below it, clear of the column.
  const stack = Math.max(1, shown.length + (more > 0 ? 1 : 0));
  const mid = (stack - 1) / 2;
  const gridRow = Math.max(mid + 1.75, stack);
  const nodes = [];
  const links = [];

  nodes.push({
    id: 'threat', col: 0, row: mid, kind: 'threat', tag: 'Threat', title: a.threat_name,
    detail: `likelihood ${score.threat_probability} on its own`,
    onClick: () => onGo('about', 'risk-threat'),
  });

  shown.forEach((o, i) => {
    const inPlace = IN_PLACE.has(o.status);
    nodes.push({
      id: `o-${o.control_id}`, col: 1, row: i, kind: 'control',
      tone: o.sets ? 'good' : o.status === 'operational' ? 'good' : o.status === 'degraded' ? 'warn'
        : o.status === 'not_applicable' ? 'quiet' : 'bad',
      tag: [shortRef(o.ref), o.sets ? 'sets it' : STATE[o.status] || o.status].filter(Boolean).join(' · '),
      title: o.title,
      detail: inPlace ? (o.judged ? `brings it to ${o.now}` : 'effect not judged') : null,
      onClick: () => onGo('why', `risk-objective-${o.control_id}`),
    });
    links.push({ from: 'threat', to: `o-${o.control_id}`, arrow: false, dashed: !inPlace });
    if (inPlace) links.push({ from: `o-${o.control_id}`, to: 'likelihood', strong: o.sets });
  });
  // The values on the lines (owner, 2026-12-07), one chip each: the threat's own
  // likelihood where its fan-out leaves it, and the likelihood now where the
  // objectives' lines join into its box. The lines share those stretches, so the
  // chip goes on one of them only.
  const now = score.probability[dim];
  const fromThreat = links.find((l) => l.from === 'threat');
  const intoLikelihood = links.find((l) => l.to === 'likelihood');
  if (more > 0) {
    nodes.push({
      id: 'more', col: 1, row: shown.length, tone: 'quiet', tag: 'Objectives', title: `${more} more`,
      detail: 'see them all', onClick: () => onGo('why', 'why'),
    });
    links.push({ from: 'threat', to: 'more', arrow: false, dashed: true });
  }
  if (!objectives.length) {
    nodes.push({
      id: 'none', col: 1, row: 0, tone: 'bad', tag: 'Objectives', title: 'None counters this threat',
      detail: 'nothing can lower it here', onClick: () => onGo('why', 'why'),
    });
    links.push({ from: 'threat', to: 'none', arrow: false, dashed: true });
  }

  // Is the likelihood now below the threat's own? Decides the box's tone and words.
  const lowered = score.probability[dim] < score.threat_probability;
  nodes.push({
    id: 'likelihood', col: 2, row: mid, kind: 'risk', tone: lowered ? 'good' : 'bad',
    tag: `Likelihood now · ${LETTER[dim]}`, title: probabilityLabel(score.probability[dim]),
    detail: lowered ? `down from ${score.threat_probability}` : 'nothing in place lowers it',
    onClick: () => onGo('score', 'score'),
  });
  // An objective in place but not lowering it still feeds the box; with none in
  // place the threat's own likelihood runs straight through.
  if (!objectives.some((o) => IN_PLACE.has(o.status))) links.push({ from: 'threat', to: 'likelihood', dashed: true });
  const firstThreatLink = fromThreat || links.find((l) => l.from === 'threat');
  if (firstThreatLink) Object.assign(firstThreatLink, { chips: [{ value: score.threat_probability }], labelAt: 'start' });
  const joining = intoLikelihood || links.find((l) => l.to === 'likelihood');
  // A straight run from the threat already carries its chip at the start; the
  // value it brings in is the same, so it needs no second.
  if (joining && joining !== firstThreatLink) joining.chips = [{ value: now }];

  // The first asset listed is the one setting the impact on this dimension.
  const assets = score.assets || [];
  const top = assets[0];
  nodes.push(top ? {
    id: 'asset', col: 0, row: gridRow, kind: 'asset', tag: `Asset · ${LETTER[dim]} ${top[dim] ?? "–"}`,
    title: top.name, detail: assets.length > 1 ? `and ${assets.length - 1} more held` : `${DIM[dim]} impact ${impactLabel(score.impact[dim])}`,
    onClick: () => onGo('about', `risk-asset-${top.id}`),
  } : {
    id: 'asset', col: 0, row: gridRow, kind: 'asset', tone: 'bad', tag: 'Information asset',
    title: 'None linked', detail: 'impact is not rated', onClick: () => onGo('about', 'risk-assets'),
  });

  // A target box only when committed work would actually lower the score.
  const hasTarget = score.target != null && score.target < score.now;
  nodes.push({
    id: 'grid', col: 3, row: gridRow, w: 220, h: 212, framed: true,
    ariaLabel: `Score ${score.now}: likelihood ${score.probability[dim]} by impact ${score.impact[dim]} on ${DIM[dim]}. Open the score.`,
    render: () => (
      <RiskGrid size="small" marked={{ impact: score.impact[dim], likelihood: score.probability[dim] }}
        label={a.system_name} named caption={DIM[dim]} ariaLabel={`${a.system_name}: score ${score.now}`} />
    ),
    onClick: () => onGo('score', 'score'),
  });
  // The values written on the lines into the grid: what each axis is given.
  links.push({ from: 'likelihood', to: 'grid', into: 'top', label: 'likelihood', chips: [{ value: score.probability[dim] }] });
  links.push({ from: 'asset', to: 'grid', label: 'impact', chips: [{ value: score.impact[dim] }] });

  if (hasTarget) {
    nodes.push({
      id: 'target', col: 2, row: mid + 1, tone: 'quiet', tag: 'After committed work', title: `Score ${score.target}`,
      detail: 'what the open actions bring it to', onClick: () => onGo('work', 'work'),
    });
  }

  const label = `${a.threat_name} on ${a.system_name}: ${DIM[dim]} likelihood ${score.probability[dim]}`
    + `${lowered ? `, down from ${score.threat_probability}` : ', nothing in place lowers it'}; impact ${score.impact[dim]}`
    + `${top ? ` from ${top.name}` : ''}; score ${score.now}.`;
  return { nodes, links, label };
}

// RiskScoreDiagram — the picture itself.
export function RiskScoreDiagram({ answer, onGo }) {
  const { nodes, links, label } = riskScoreNodes(answer, onGo);
  return <RelationDiagram nodes={nodes} links={links} label={label} />;
}
