// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { useEffect, useRef, useState } from 'react';
import { chipClass, rawColorClass } from '../utils/riskColors';
import styles from './RelationDiagram.module.css';

// THE box-and-stick diagram (owner, 2026-11-19; docs/relation-diagrams.md): boxes
// placed on a grid of columns and rows, joined by lines that run horizontally and
// vertically with rounded corners. Lines into the same box share their last
// stretch, so a fan-out (one threat to its controls) and a fan-in (the controls
// to one probability) read as a trunk with branches, not a tangle.
//
// It is the FOLDED view of a section: a picture of the record. A box with
// `onClick` is a button that opens the section beneath and goes to that record,
// where it is read in full and edited. Every box also says what it is in words,
// so colour is never the only signal, and `label` gives the whole picture to a
// screen reader.
//
//   nodes  [{ id, col, row, tag, title, detail, detailLines, tone, kind, onClick, w, h, render, ariaLabel }]
//          detailLines: 2 lets the detail wrap (for a box whose title is one line).
//          badge: a chip drawn at the end of the tag line (a risk's score chip).
//          framed: draws a custom box (render) with a visible frame, so a picture
//          screenshot on its own still says what it is (the grid named for its system).
//          stripe: a colour token (var(--…)) for the box's left trim, overriding
//          its kind: the colour a list filtered by this box wears too.
//          selected: true/false makes the box a toggle (aria-pressed), drawn
//          heavier when chosen: one of a list whose picture is shown.
//          col/row place the box (row may be fractional, to centre a box on a
//          stack); w/h override the box size; render() draws custom content
//          (the probability-impact grid) in place of tag/title/detail.
//          tone: good | warn | bad | quiet; kind: threat | asset | risk | control
//          | technology | people | process | information | facility (a stripe).
//          lit: a colour token: the box is outlined and tinted in it, one of
//          those a chosen box leads to (the solutions of a chosen objective).
//          faded: drawn faint, not one of them.
//   node.chips  [{ value, prefix }] coloured 1–5 chips in the box's tag row,
//          each with an optional word (an asset's C, I and A).
//   links  [{ from, to, into: 'left' | 'top' | 'bottom', strong, dashed, tone, label, lit, faded }]
//          lit: a colour token the line is drawn in, heavy and on top, so the
//          chosen box's lines can be followed through a shared trunk; faded: faint.
//          label: words written beside the link's last stretch (the value it
//          carries into the box, e.g. "likelihood 5"); labelAt: 'start' writes it
//          beside the first stretch, for lines that converge and share the last.
//          chips: [{ value, prefix }] coloured 1–5 chips written after the label
//          (the value a line carries, e.g. the highest of C, I and A), each
//          with an optional word before it.
//          arrow: false draws the line with no arrowhead (a fan-out that is
//          a relationship, not a flow).
//   label  one sentence describing the whole picture, for screen readers.
//   colGaps  optional: the gap after each column, in px (COL_GAP where not
//          given), to make room for chips written on the lines between them.
//
// CLAUDE.md, RelationDiagram: do not draw another diagram style. Used by the
// *Diagram components (risk score, system risks, assets, threats, objectives,
// suppliers, service systems, decisions, vulnerable components, …); each works
// out its nodes and links and hands them here. No API calls. Tested by
// RelationDiagram.test.jsx, which also uses routeOf and roundedPath.
//
// Fixed geometry, scaled to fit its column (never below MIN_SCALE; under that it
// scrolls sideways, as the pattern diagrams do on a phone).

// The geometry, in unscaled pixels. BOX_W/BOX_H are exported so callers can
// size a custom box (render) against a standard one.
export const BOX_W = 196;
export const BOX_H = 80;
const COL_GAP = 64;
const ROW_PITCH = 90;
const PAD = 12;
const RADIUS = 8;
const MIN_SCALE = 0.55;

// boxOf — where a node's box sits: its left/top corner, size and centre.
const boxOf = (n, colGaps = []) => {
  const w = n.w ?? BOX_W;
  const h = n.h ?? BOX_H;
  let x = PAD + n.col * BOX_W;
  for (let c = 0; c < n.col; c += 1) x += colGaps[c] ?? COL_GAP;
  // A box sits centred on its row's line, so boxes of different heights on the
  // same row share a centre line and a link between them runs straight.
  const cy = PAD + BOX_H / 2 + n.row * ROW_PITCH;
  return { x, y: cy - h / 2, w, h, cy, cx: x + w / 2 };
};

// The corner points of a link: out of the right side of `a`, into the left of
// `b` (turning in the gutter just before `b`, which is what makes links into one
// box share a trunk), down into the top of `b` or up into its bottom.
export function routeOf(a, b, into = 'left') {
  const start = [a.x + a.w, a.cy];
  if (into === 'top') return [start, [b.cx, a.cy], [b.cx, b.y]];
  if (into === 'bottom') return [start, [b.cx, a.cy], [b.cx, b.y + b.h]];
  const end = [b.x, b.cy];
  if (Math.abs(start[1] - end[1]) < 0.5) return [start, end];
  const mid = b.x - COL_GAP / 2;
  return [start, [mid, start[1]], [mid, end[1]], end];
}

// A polyline as an SVG path with each corner rounded (never more than half the
// shorter of its two stretches, so short jogs stay clean).
export function roundedPath(points, r = RADIUS) {
  if (points.length < 2) return '';
  let path = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [px, py] = points[i - 1];
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    const inLen = Math.hypot(x - px, y - py);
    const outLen = Math.hypot(nx - x, ny - y);
    const cut = Math.min(r, inLen / 2, outLen / 2);  // how far back from the corner the curve starts
    // (ax, ay): `cut` back along the incoming stretch; (bx, by): `cut` along the
    // outgoing one. A quadratic curve between them, pulled by the corner, rounds it.
    const ax = x - ((x - px) / (inLen || 1)) * cut;
    const ay = y - ((y - py) / (inLen || 1)) * cut;
    const bx = x + ((nx - x) / (outLen || 1)) * cut;
    const by = y + ((ny - y) / (outLen || 1)) * cut;
    path += ` L${ax},${ay} Q${x},${y} ${bx},${by}`;
  }
  const last = points[points.length - 1];
  return `${path} L${last[0]},${last[1]}`;
}

// useFitScale — shrinks the picture to fit the width of its container (never
// enlarges it, never below MIN_SCALE), and follows the container as it resizes.
// Returns [ref for the container, scale]. Without ResizeObserver (old browsers,
// some test set-ups) it stays at full size.
function useFitScale(width) {
  const ref = useRef(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      if (w > 0) setScale(Math.min(1, Math.max(MIN_SCALE, w / width)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  return [ref, scale];
}

// Where a link's label sits: beside its last stretch, to the right of a vertical
// one, centred above a horizontal one.
// `start` puts it beside the first stretch instead: for lines converging on one
// box, whose last stretch they all share.
function labelAt(points, at) {
  const [x1, y1] = at === 'start' ? points[0] : points[points.length - 2];
  const [x2, y2] = at === 'start' ? points[1] : points[points.length - 1];
  if (Math.abs(x1 - x2) < 0.5) return { left: x2 + 8, top: (y1 + y2) / 2, transform: 'translateY(-50%)' };
  return { left: (x1 + x2) / 2, top: y2 - 4, transform: 'translate(-50%, -100%)' };
}

// Box — one node: a button when it has onClick (so it is reachable by keyboard),
// otherwise a plain box. Its accessible name is its words joined up.
function Box({ node, box }) {
  const cls = [styles.box, node.tone ? styles[`tone_${node.tone}`] : '', node.kind ? styles[`kind_${node.kind}`] : '',
    node.render ? styles.custom : '', node.framed ? styles.framed : '', node.selected ? styles.selected : '',
    node.lit ? styles.lit : '', node.faded ? styles.faded : ''].join(' ');
  // A chosen box with its own colour is outlined and tinted in that colour, so it
  // and the list it filters read as a pair.
  const stripe = node.stripe ? (node.selected
    ? { borderColor: node.stripe, background: `color-mix(in srgb, ${node.stripe} 16%, var(--bg-elevated))` }
    : { borderLeftColor: node.stripe }) : {};
  const lit = node.lit ? { borderColor: node.lit, background: `color-mix(in srgb, ${node.lit} 12%, var(--bg-elevated))` } : {};
  const style = { left: box.x, top: box.y, width: box.w, height: box.h, ...stripe, ...lit };
  const content = node.render ? node.render() : (<>
    {(node.tag || node.badge || node.chips) && (
      <span className={styles.tagRow}>
        {node.tag && <span className={styles.tag}>{node.tag}</span>}
        {node.badge && <span className={styles.badge}>{node.badge}</span>}
        {node.chips && <span className={styles.boxChips}><ValueChips chips={node.chips} /></span>}
      </span>
    )}
    <b className={styles.title}>{node.title}</b>
    {node.detail && <span className={`${styles.detail} ${node.detailLines === 2 ? styles.detail2 : ''}`}>{node.detail}</span>}
  </>);
  const chipWords = node.chips && node.chips.map((c) => `${c.prefix ?? ''}${c.value ?? '–'}`).join(' ');
  const name = node.ariaLabel || [node.tag, chipWords, node.title, node.detail].filter(Boolean).join(': ');
  return node.onClick ? (
    <button type="button" className={`${cls} ${styles.clickable}`} style={style} onClick={node.onClick}
      aria-label={name} title={name} data-node={node.id}
      aria-pressed={node.selected === undefined ? undefined : node.selected}>{content}</button>
  ) : (
    <div className={cls} style={style} title={node.render ? undefined : name} data-node={node.id}>{content}</div>
  );
}

// RelationDiagram — lays out the boxes, draws the lines in one SVG under them,
// and writes the link labels on top. The whole stage is drawn at full size and
// scaled with a CSS transform; the outer figure is sized to the scaled result
// so the page flows round it correctly.
// ValueChips — coloured 1–5 chips, each after its word: on a line (the value it
// carries) or in a box's tag row (node.chips, e.g. an asset's C, I and A).
function ValueChips({ chips }) {
  return chips.filter((c) => c.value != null).map((c, i) => (
    <span key={i} className={styles.linkChip}>
      {c.prefix && <span>{c.prefix}</span>}
      <span className={`${chipClass()} ${rawColorClass(c.value)}`}>{c.value}</span>
    </span>
  ));
}

export function RelationDiagram({ nodes, links = [], label, colGaps = [] }) {
  const boxes = Object.fromEntries(nodes.map((n) => [n.id, boxOf(n, colGaps)]));
  const width = Math.max(...nodes.map((n) => boxes[n.id].x + boxes[n.id].w)) + PAD;
  const height = Math.max(...nodes.map((n) => boxes[n.id].y + boxes[n.id].h)) + PAD;
  const [ref, scale] = useFitScale(width);
  // Lit lines are drawn last, so they lie over the trunks they share; each
  // colour has its own arrowhead.
  const drawn = links.filter((l) => boxes[l.from] && boxes[l.to]);  // a link to a box not drawn is skipped
  drawn.sort((a, b) => Number(!!a.lit) - Number(!!b.lit));
  const litColours = [...new Set(drawn.filter((l) => l.lit).map((l) => l.lit))];
  const headOf = (l) => (l.lit ? `url(#rd-head-${litColours.indexOf(l.lit)})` : 'url(#rd-head)');
  return (
    <div className={styles.scroll} ref={ref}>
      <figure className={styles.host} style={{ width: width * scale, height: height * scale }} aria-label={label}>
        <div className={styles.stage} style={{ width, height, transform: `scale(${scale})` }}>
          <svg className={styles.lines} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
            <defs>
              {/* Arrowheads. The ids are page-wide, so with two diagrams on one page the second's lit arrowheads take the first's colours. */}
              <marker id="rd-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" className={styles.head} />
              </marker>
              {litColours.map((colour, i) => (
                <marker key={colour} id={`rd-head-${i}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" style={{ fill: colour }} />
                </marker>
              ))}
            </defs>
            {drawn.map((l) => (
              <path key={`${l.from}-${l.to}`} d={roundedPath(routeOf(boxes[l.from], boxes[l.to], l.into))}
                className={[styles.link, l.strong ? styles.strong : '', l.dashed ? styles.dashed : '',
                  l.tone ? styles[`link_${l.tone}`] : '', l.lit ? styles.litLink : '', l.faded ? styles.fadedLink : ''].join(' ')}
                style={l.lit ? { stroke: l.lit } : undefined}
                markerEnd={l.arrow === false ? undefined : headOf(l)} data-link={`${l.from}>${l.to}`} />
            ))}
          </svg>
          {nodes.map((n) => <Box key={n.id} node={n} box={boxes[n.id]} />)}
          {links.filter((l) => (l.label || l.chips?.length) && boxes[l.from] && boxes[l.to]).map((l) => (
            <span key={`label-${l.from}-${l.to}`} className={styles.linkLabel} aria-hidden="true"
              style={{ ...labelAt(routeOf(boxes[l.from], boxes[l.to], l.into), l.labelAt), ...(l.faded ? { opacity: 0.3 } : {}) }}>
              {l.label && <span>{l.label}</span>}
              {l.chips && <ValueChips chips={l.chips} />}
            </span>
          ))}
        </div>
      </figure>
    </div>
  );
}
