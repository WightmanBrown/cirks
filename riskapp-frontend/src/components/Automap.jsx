// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/Automap.jsx — the CIRKS model as navigation (docs/automap.md).
//
// The owner's drawing of the model, shown above every signed-in page (Shell),
// with the page's own box highlighted and its first neighbours. Each box opens
// its main page, exactly as its menu entry does, so whichever way a person
// moves round CIRKS the same picture keeps showing where they are.
//
// Views: Zoomed drawing (the drawing, zoomed to the box and its neighbours, the
// rest dimmed; first, because the same layout every time is what fixes the
// model in the mind), Neighbours (the box and its neighbours pulled in close)
// and Whole map. A page with no box shows the whole drawing, nothing highlighted.
// A box the person's role cannot open is faint, in its place, with its lines;
// choosing it says so in the side bar. A box is never left out.
//
// Beside the picture, in every view, a side bar says what the page is for and
// lists its lines in and out, each with a pip: what the other thing is, and
// why it matters here (help keys automap.<box> and automap.<from>.<to>, so an
// administrator can reword them in the help editor).
//
// Props: view, setView — kept by useAutomap in Shell, so the choice holds
// across pages. Data: automap/drawing.json (from the drawing, never edited by
// hand) and automap/boxes.js (page and capability per box). No API calls.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useHelp } from '../context/HelpContext';
import { HELP_DEFAULTS } from '../help/defaults';
import { HelpDot } from './HelpDot';
import { roundedPath } from './RelationDiagram';
import drawing from '../automap/drawing.json';
import { BOXES, boxForPath } from '../automap/boxes';
import styles from './Automap.module.css';

const { boxes: N, lines: E } = drawing;
const colour = (c) => `var(--${c})`;
const PAD = 24;

// The whole drawing's extent, with a margin.
const WHOLE = (() => {
  const all = Object.values(N);
  const x0 = Math.min(...all.map((n) => n.x)) - 8;
  const y0 = Math.min(...all.map((n) => n.y)) - 8;
  return [x0, y0, Math.max(...all.map((n) => n.x + n.w)) + 8 - x0, Math.max(...all.map((n) => n.y + n.h)) + 8 - y0];
})();

// The boxes joined to id by a line, either way.
export function neighbours(id) {
  const s = new Set();
  E.forEach((e) => { if (e.from === id) s.add(e.to); if (e.to === id) s.add(e.from); });
  return s;
}

// The part of the drawing that holds the box and its neighbours, never smaller
// than 360 × 240 so a box with one neighbour is not blown up.
function zoomTo(id) {
  if (!id) return WHOLE;
  const s = [id, ...neighbours(id)].map((i) => N[i]);
  const x0 = Math.min(...s.map((n) => n.x)) - PAD, y0 = Math.min(...s.map((n) => n.y)) - PAD;
  const x1 = Math.max(...s.map((n) => n.x + n.w)) + PAD, y1 = Math.max(...s.map((n) => n.y + n.h)) + PAD;
  const w = Math.max(x1 - x0, 360), h = Math.max(y1 - y0, 240);
  return [(x0 + x1 - w) / 2, (y0 + y1 - h) / 2, w, h];
}

// A box's name broken into lines that fit its width.
function wrap(text, width, size) {
  const max = Math.max(4, Math.floor((width - 8) / (size * 0.54)));
  const out = [];
  text.split(' ').forEach((w) => {
    const last = out.length - 1;
    if (out.length && (out[last] + ' ' + w).length <= max) out[last] += ' ' + w;
    else out.push(w);
  });
  return out;
}

// One box. Open boxes are links to their page; a closed one is a button that
// shows in the side bar why it is closed. `here` = the page's own box.
function Box({ id, x, y, w, h, here, dim, size, locked, onOpen, onPick }) {
  const n = N[id];
  const lines = wrap(n.name, w, size);
  const label = `${n.name}${here ? ', you are here' : ''}${locked ? ', your role does not open this page' : ''}`;
  const cls = [styles.box, here && styles.here, dim && styles.dim, locked && styles.locked].filter(Boolean).join(' ');
  const body = (
    <>
      <rect x={x} y={y} width={w} height={h} rx="9" style={{ stroke: here ? undefined : colour(n.colour) }}
        strokeDasharray={n.dashed ? '4 3' : undefined} />
      {lines.map((l, i) => (
        <text key={i} x={x + w / 2} y={y + h / 2 + size * 0.35 + (i - (lines.length - 1) / 2) * size * 1.2} fontSize={size}>{l}</text>
      ))}
    </>
  );
  if (locked) {
    return (
      <g className={cls} role="button" tabIndex={0} aria-label={label} data-box={id}
        onClick={() => onPick(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(id); } }}>
        {body}
      </g>
    );
  }
  const path = BOXES[id].path;
  return (
    <a href={path} className={cls} aria-label={label} aria-current={here ? 'page' : undefined} data-box={id}
      onClick={(e) => { e.preventDefault(); onOpen(path); }}>
      {body}
    </a>
  );
}

// The drawing itself: every line and box in place, `focus` highlighted and,
// when `dimRest`, everything not joined to it dimmed.
function Drawing({ focus, dimRest, box }) {
  const near = focus ? neighbours(focus) : null;
  return (
    <>
      {E.map((e, i) => {
        const lit = focus && (e.from === focus || e.to === focus);
        return (
          <g key={i} transform="translate(.5 .5)" className={dimRest && focus && !lit ? styles.dim : undefined} aria-hidden="true">
            <path className={styles.line} d={e.d} style={{ stroke: colour(e.colour), strokeWidth: lit ? 2.6 : undefined }}
              strokeDasharray={e.dashed ? '4 3' : undefined} />
            <path d={e.head} style={{ fill: colour(e.colour), stroke: colour(e.colour) }} strokeWidth={lit ? 2.4 : 1} />
          </g>
        );
      })}
      {Object.entries(N).map(([id, n]) => box(id, n.x, n.y, n.w, n.h, {
        here: id === focus, dim: dimRest && focus && id !== focus && !near.has(id), size: 14.5,
      }))}
    </>
  );
}

// Neighbours: the box in the middle, each neighbour on the side where its line
// meets the box in the drawing (so moving a line's end in the drawing moves
// the neighbour here). Returns { height, svg }.
function closeUp(focus, box) {
  const f = N[focus];
  const side = { top: [], bottom: [], left: [], right: [] };
  neighbours(focus).forEach((o) => {
    const e = E.find((l) => (l.from === focus && l.to === o) || (l.to === focus && l.from === o));
    const q = e.d.match(/-?[\d.]+/g).map(Number);
    const [x, y] = e.from === focus ? q.slice(0, 2) : q.slice(-2);
    const d = { top: Math.abs(y - f.y), bottom: Math.abs(y - f.y - f.h), left: Math.abs(x - f.x), right: Math.abs(x - f.x - f.w) };
    side[Object.keys(d).sort((a, b) => d[a] - d[b])[0]].push([o, e]);
  });
  ['top', 'bottom'].forEach((s) => side[s].sort((a, b) => N[a[0]].x - N[b[0]].x));
  ['left', 'right'].forEach((s) => side[s].sort((a, b) => N[a[0]].y - N[b[0]].y));

  const W = 1000, bw = 170, bh = 46, fw = 230, gap = 36;
  const rows = Math.max(1, side.left.length, side.right.length), fh = Math.max(60, rows * 58 - 12);
  const yT = 14, fy = yT + (side.top.length ? bh + gap : 0), yB = fy + fh + gap;
  const H = (side.bottom.length ? yB + bh : fy + fh) + 14, cx = W / 2, fx = cx - fw / 2;
  const parts = [];
  const arrow = (x, y, dx, dy, c, k) => (
    <path key={k} d={`M${x} ${y}L${x - dx * 9 - dy * 5} ${y - dy * 9 - dx * 5}L${x - dx * 9 + dy * 5} ${y - dy * 9 + dx * 5}Z`} style={{ fill: colour(c) }} />
  );
  const line = (d, e, k) => (
    <path key={k} className={styles.line} d={d} style={{ stroke: colour(e.colour), strokeWidth: 2.2 }} strokeDasharray={e.dashed ? '5 4' : undefined} />
  );
  const boxesOut = [];
  for (const s of ['top', 'bottom']) {
    const k = side[s].length;
    side[s].forEach(([o, e], i) => {
      const ox = cx + (i - (k - 1) / 2) * (bw + 24), px = fx + fw * (i + 1) / (k + 1), up = s === 'top';
      const oy = up ? yT : yB, oe = up ? yT + bh : yB, fe = up ? fy : fy + fh, mid = (oe + fe) / 2;
      parts.push(line(roundedPath([[ox, oe], [ox, mid], [px, mid], [px, fe]]), e, `l${o}`));
      if (e.both || e.to === focus) parts.push(arrow(px, fe, 0, up ? 1 : -1, e.colour, `a${o}`));
      if (e.both || e.from === focus) parts.push(arrow(ox, oe, 0, up ? -1 : 1, e.colour, `b${o}`));
      boxesOut.push(box(o, ox - bw / 2, oy, bw, bh, { size: 14 }));
    });
  }
  for (const s of ['left', 'right']) {
    const k = side[s].length;
    side[s].forEach(([o, e], i) => {
      const l = s === 'left';
      const y = fy + fh * (i + 1) / (k + 1) + (k > 1 ? (i - (k - 1) / 2) * (58 - fh / (k + 1)) : 0);
      const ox = l ? fx - 90 - bw : fx + fw + 90, oe = l ? ox + bw : ox, fe = l ? fx : fx + fw;
      parts.push(line(`M${oe} ${y}H${fe}`, e, `l${o}`));
      if (e.both || e.to === focus) parts.push(arrow(fe, y, l ? 1 : -1, 0, e.colour, `a${o}`));
      if (e.both || e.from === focus) parts.push(arrow(oe, y, l ? -1 : 1, 0, e.colour, `b${o}`));
      boxesOut.push(box(o, ox, y - bh / 2, bw, bh, { size: 14 }));
    });
  }
  return { height: H, svg: <>{parts}{boxesOut}{box(focus, fx, fy, fw, fh, { here: true, size: 16 })}</> };
}

// Moves the drawing's viewBox to `to`, smoothly unless the reader asks for
// reduced motion. Keeps where it was between pages, so the zoom travels.
let lastBox = WHOLE;
function useZoom(ref, to) {
  useEffect(() => {
    const svg = ref.current;
    if (!svg) return undefined;
    const from = lastBox;
    lastBox = to;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || from.every((v, i) => v === to[i]) || typeof requestAnimationFrame !== 'function') {
      svg.setAttribute('viewBox', to.join(' '));
      return undefined;
    }
    const t0 = performance.now();
    let frame;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 650);
      const ease = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      svg.setAttribute('viewBox', from.map((v, i) => v + (to[i] - v) * ease).join(' '));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    svg.setAttribute('viewBox', from.join(' '));
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [ref, to]);
}

// The side bar: what the box's page is for, and its lines with a pip each.
function SideBar({ id, here, locked }) {
  const { help, drafts } = useHelp();
  const text = (k) => help(k)?.body || (drafts ? HELP_DEFAULTS[k]?.body : '') || '';
  const navigate = useNavigate();
  const n = N[id];
  const inn = E.filter((e) => e.to === id && !e.both);
  const out = E.filter((e) => e.from === id && !e.both);
  const both = E.filter((e) => e.both && (e.from === id || e.to === id));
  const item = (e) => {
    const other = e.from === id ? e.to : e.from;
    const open = !locked(other);
    return (
      <li key={other}>
        <span className={styles.dot} style={{ background: colour(N[other].colour) }} aria-hidden="true" />
        {open
          ? <a href={BOXES[other].path} onClick={(ev) => { ev.preventDefault(); navigate(BOXES[other].path); }}>{N[other].name}</a>
          : <span className={styles.closedName}>{N[other].name}</span>}
        <HelpDot k={`automap.${e.from}.${e.to}`} lead={`automap.${other}`} heading={`Why it matters to ${n.name}`}
          placement="left" label={`About ${N[other].name} and its link to ${n.name}`} />
      </li>
    );
  };
  const list = (title, ls) => ls.length > 0 && (<><h4>{title}</h4><ul>{ls.map(item)}</ul></>);
  return (
    <aside className={styles.side} aria-label={`${n.name}: what it is and what it connects to`}>
      <h3>{n.name}{!here && !locked(id) && <> · <a href={BOXES[id].path} onClick={(ev) => { ev.preventDefault(); navigate(BOXES[id].path); }}>open</a></>}</h3>
      <p>{text(`automap.${id}`)}</p>
      {locked(id)
        ? <p className={styles.closedNote}>Your role does not open this page.</p>
        : <p className={styles.menu}>Menu: {BOXES[id].menu}</p>}
      {list('Lines in from', inn)}
      {list('Lines out to', out)}
      {list('Lines both ways', both)}
    </aside>
  );
}

export function Automap({ view, setView }) {
  const { hasCapability } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const current = boxForPath(location.pathname);
  // The box shown in the side bar: the page's own, until a closed box is chosen.
  const [picked, setPicked] = useState(null);
  useEffect(() => { setPicked(null); }, [current]);
  const locked = (id) => { const c = BOXES[id]?.cap; return !!c && !hasCapability(c); };
  const box = (id, x, y, w, h, o = {}) => (
    <Box key={`${id}-${x}-${y}`} id={id} x={x} y={y} w={w} h={h} here={o.here} dim={o.dim} size={o.size}
      locked={locked(id)} onOpen={(p) => navigate(p)} onPick={setPicked} />
  );

  // A page with no box shows the whole drawing; so does Whole map.
  const shown = !current ? 'whole' : view;
  const svgRef = useRef(null);
  const target = useMemo(() => (shown === 'drawn' ? zoomTo(current) : WHOLE), [shown, current]);
  useZoom(svgRef, target);
  const side = picked || current;

  return (
    <section id="automap" className={styles.panel} aria-label="Automap">
      <div className={styles.head}>
        <h2>
          Automap <HelpDot k="automap.title" />
          <span>{current ? `${N[current].name} and what it connects to` : 'The CIRKS model'}</span>
        </h2>
        {current && (
          <div className={styles.seg} role="group" aria-label="How Automap is shown">
            <button type="button" aria-pressed={view === 'drawn'} onClick={() => setView('drawn')}>Zoomed drawing</button>
            <button type="button" aria-pressed={view === 'neighbours'} onClick={() => setView('neighbours')}>Neighbours</button>
            <button type="button" aria-pressed={view === 'whole'} onClick={() => setView('whole')}>Whole map</button>
          </div>
        )}
      </div>
      <div className={styles.body}>
        <div className={styles.picture}>
          {shown === 'neighbours'
            ? (() => { const c = closeUp(current, box); return (
              <svg viewBox={`0 0 1000 ${c.height}`} className={styles.svg} style={{ maxHeight: c.height }} role="img" aria-label={`${N[current].name} and its neighbours`}>{c.svg}</svg>
            ); })()
            : (
              <svg ref={svgRef} viewBox={target.join(' ')} className={`${styles.svg} ${styles.drawn}`} role="img"
                aria-label={current ? `The CIRKS model, ${N[current].name} highlighted` : 'The CIRKS model'}>
                <Drawing focus={current} dimRest={shown === 'drawn'} box={box} />
              </svg>
            )}
        </div>
        {side
          ? <SideBar id={side} here={side === current} locked={locked} />
          : (
            <aside className={styles.side}>
              <h3>The CIRKS model</h3>
              <p>This page has no box of its own. Choose a box to open its page.</p>
            </aside>
          )}
      </div>
    </section>
  );
}

// Whether Automap is folded and which view is chosen, remembered in the browser
// for the person signed in, so folding it on one page folds it on all.
// Unfolded at first, because it is there to teach the model; folded at first
// for the meeting secretary, to whom most boxes are closed (owner, 2026-12-01).
export function useAutomap(user) {
  const key = user?.id ? `cirks.automap.${user.id}` : null;
  const read = () => {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
  };
  const [state, setState] = useState(() => (key ? read() : {}));
  useEffect(() => { if (key) setState(read()); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- re-read when the person changes
  const save = (patch) => setState((s) => {
    const next = { ...s, ...patch };
    try { if (key) localStorage.setItem(key, JSON.stringify(next)); } catch { /* private browsing: kept for this page only */ }
    return next;
  });
  return {
    folded: state.folded ?? user?.role === 'meeting_secretary',
    view: ['drawn', 'neighbours', 'whole'].includes(state.view) ? state.view : 'drawn',
    setFolded: (folded) => save({ folded }),
    setView: (view) => save({ view }),
  };
}
