// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/BoardCharts.jsx — HeatMap, StackedBar, TrendLine and Scatter, the
// small charts of the report pages: pages/BoardSummaryPage.jsx,
// DepartmentReportPage.jsx, SystemReportPage.jsx and CisoReportPage.jsx.
// No API calls and no state: each draws what it is given.
// CLAUDE.md: the heat map is RiskGrid (THE one grid); colours come from the
// tokens via the CSS module, never a colour value in code.
import { RiskGrid } from './RiskGrid';
import styles from './BoardCharts.module.css';

// Small charts for the board summary (docs/reporting-siro.md, report 9). Plain
// SVG and HTML on the colour tokens; every chart also says its numbers in words
// (labels, legend or tooltip), so colour is never the only signal.

// ── Heat map: the shared grid (RiskGrid) over the board's counts ─────────────
// `grid[impact - 1][probability - 1]` is a count of risks.
// label is both the visible caption and the accessible name.
export function HeatMap({ grid, label }) {
  return <RiskGrid countAt={(i, p) => grid[i - 1][p - 1]} caption={label} ariaLabel={label} />;
}

// ── Stacked bar: one bar of parts with a legend in words ──────────────────────
// parts: [{ label, value, tone: 'good' | 'warn' | 'bad' | 'neutral' }]
// of — what is being counted ("risks"), for the accessible summary. Each part's
// width is its share of the total (flex-grow); an all-zero bar is drawn empty.
// The legend lists every part, zeros included, and is hidden from screen
// readers because the bar's own label already says the same.
export function StackedBar({ parts, of }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const summary = parts.filter((p) => p.value > 0).map((p) => `${p.value} ${p.label}`).join(', ');
  return (
    <div className={styles.stacked}>
      <div className={styles.bar} role="img" aria-label={total ? `${summary}${of ? ` of ${total} ${of}` : ''}` : 'Nothing to show'}>
        {total === 0 && <span className={`${styles.seg} ${styles.neutral}`} style={{ flexGrow: 1 }} />}
        {parts.filter((p) => p.value > 0).map((p) => (
          <span key={p.label} className={`${styles.seg} ${styles[p.tone]}`} style={{ flexGrow: p.value }}
                title={`${p.value} ${p.label}`} />
        ))}
      </div>
      <ul className={styles.legend} aria-hidden="true">
        {parts.map((p) => (
          <li key={p.label}><span className={`${styles.dot} ${styles[p.tone]}`} />{p.value} {p.label}</li>
        ))}
      </ul>
    </div>
  );
}

// ── Trend: lines over the monthly captures ────────────────────────────────────
// series: [{ key, label, tone: 'series1' | 'series2', points: [{ period, value }] }]
// period is 'YYYY-MM'. Every period present in any series gets a place along
// the bottom; a series missing a month simply has no point there. The y axis
// runs from 0 to the largest value (at least 1). Each series' latest value is
// written at the end of its line.
export function TrendLine({ series, height = 140 }) {
  const periods = [...new Set(series.flatMap((s) => s.points.map((p) => p.period)))].sort();
  const max = Math.max(1, ...series.flatMap((s) => s.points.map((p) => p.value)));
  // Drawing area: W×H with margins Left, Right (room for the end labels), Top,
  // Bottom (room for month names). x(i) places the i-th period (a single
  // period sits in the middle); y(v) places a value.
  const W = 520, H = height, L = 34, R = 110, T = 10, B = 24;
  const x = (i) => L + (periods.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (periods.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const month = (p) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const ticks = [0, Math.round(max / 2), max];
  return (
    <svg className={styles.trend} viewBox={`0 0 ${W} ${H}`} role="img"
         aria-label={series.map((s) => `${s.label}: ${s.points.map((p) => `${month(p.period)} ${p.value}`).join(', ')}`).join('. ')}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className={styles.grid} />
          <text x={L - 6} y={y(t)} className={styles.axis} textAnchor="end" dominantBaseline="middle">{t}</text>
        </g>
      ))}
      {periods.map((p, i) => (
        <text key={p} x={x(i)} y={H - 6} className={styles.axis} textAnchor="middle">{month(p)}</text>
      ))}
      {series.map((s) => {
        const pts = periods.map((p, i) => {
          const pt = s.points.find((q) => q.period === p);
          return pt ? { x: x(i), y: y(pt.value), v: pt.value, p } : null;
        }).filter(Boolean);
        const last = pts[pts.length - 1];
        return (
          <g key={s.key} className={styles[s.tone]}>
            {pts.length > 1 && <polyline points={pts.map((q) => `${q.x},${q.y}`).join(' ')} className={styles.line} />}
            {pts.map((q) => (
              <circle key={q.p} cx={q.x} cy={q.y} r={4} className={styles.marker}>
                <title>{`${s.label}, ${month(q.p)}: ${q.v}`}</title>
              </circle>
            ))}
            {last && <text x={last.x + 8} y={last.y} className={styles.seriesLabel} dominantBaseline="middle">{last.v} {s.label}</text>}
          </g>
        );
      })}
    </svg>
  );
}

// ── Scatter: effort against what it removes ───────────────────────────────────
// points: [{ key, x, y, label, title?, named }] (named ones carry their label); the top-left quarter (little effort,
// much removed) is shaded and named, so the eye goes there first. Points at the same place are drawn as one dot
// carrying every label (two objectives with the same gain on the same systems used to print over each other), and
// the scale runs past the largest value so no dot or label sits on the edge (the rightmost label was cut to "C").
// niceMax: a round axis maximum a little (15%) above the largest value. The
// step is 2 up to 10 and 10 up to 100 (the two 10 branches give the same
// answer); above that, half a power of ten.
const niceMax = (v) => {
  const raw = Math.max(1, v * 1.15);
  const step = raw <= 10 ? 2 : raw <= 50 ? 10 : raw <= 100 ? 10 : 10 ** Math.floor(Math.log10(raw)) / 2;
  return Math.ceil(raw / step) * step;
};

// corner — optional words for the shaded top-left quarter.
export function Scatter({ points, xLabel, yLabel, height = 220, corner }) {
  const W = 520, H = height, L = 40, R = 16, T = 12, B = 34;
  const maxX = niceMax(Math.max(...points.map((p) => p.x)));
  const maxY = niceMax(Math.max(...points.map((p) => p.y)));
  const x = (v) => L + ((W - L - R) * v) / maxX;
  const y = (v) => T + (H - T - B) * (1 - v / maxY);
  // Group points by exact position, so points in the same place draw one dot
  // with all their labels.
  const at = new Map();
  for (const p of points) {
    const k = `${p.x}|${p.y}`;
    const g = at.get(k) || { key: p.key, x: p.x, y: p.y, labels: [], titles: [], named: false };
    g.labels.push(p.label); g.titles.push(p.title || p.label); g.named = g.named || p.named;
    at.set(k, g);
  }
  const groups = [...at.values()];
  return (
    <svg className={styles.scatter} viewBox={`0 0 ${W} ${H}`} role="img"
         aria-label={`${yLabel} against ${xLabel}: ${points.map((p) => `${p.title || p.label}, ${p.x} ${xLabel}, ${p.y} ${yLabel}`).join('; ')}`}>
      <rect x={L} y={T} width={(W - L - R) / 2} height={(H - T - B) / 2} className={styles.corner} />
      {corner && <text x={L + 6} y={T + 14} className={styles.axis}>{corner}</text>}
      <line x1={L} x2={W - R} y1={H - B} y2={H - B} className={styles.grid} />
      <line x1={L} x2={L} y1={T} y2={H - B} className={styles.grid} />
      <text x={L} y={H - B + 14} className={styles.axis} textAnchor="middle">0</text>
      <text x={x(maxX / 2)} y={H - B + 14} className={styles.axis} textAnchor="middle">{maxX / 2}</text>
      <text x={W - R} y={H - B + 14} className={styles.axis} textAnchor="end">{maxX}</text>
      <text x={L - 6} y={y(maxY / 2)} className={styles.axis} textAnchor="end" dominantBaseline="middle">{maxY / 2}</text>
      <text x={L - 6} y={y(maxY)} className={styles.axis} textAnchor="end" dominantBaseline="middle">{maxY}</text>
      <text x={(L + W - R) / 2} y={H - 4} className={styles.axis} textAnchor="middle">{xLabel}</text>
      <text x={12} y={(T + H - B) / 2} className={styles.axis} textAnchor="middle" transform={`rotate(-90 12 ${(T + H - B) / 2})`}>{yLabel}</text>
      {groups.map((g) => {
        // Labels of dots in the right third go on the left of the dot, so they
        // are not cut off at the edge.
        const right = x(g.x) > W * 0.65;
        return (
          <g key={g.key}>
            {/* An invisible larger circle carries the tooltip, so it is easier to hover. */}
            <circle cx={x(g.x)} cy={y(g.y)} r={10} fill="transparent">
              <title>{`${g.titles.join('; ')}: ${g.y} ${yLabel}, ${g.x} ${xLabel}`}</title>
            </circle>
            <circle cx={x(g.x)} cy={y(g.y)} r={5} className={styles.point} pointerEvents="none" />
            {g.named && (
              <text x={x(g.x) + (right ? -9 : 9)} y={y(g.y)} textAnchor={right ? 'end' : 'start'}
                    className={styles.seriesLabel} dominantBaseline="middle">{g.labels.join(', ')}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
