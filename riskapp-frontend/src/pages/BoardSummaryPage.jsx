// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/BoardSummaryPage.jsx — the board summary: the information-risk position
// on one printable page, in pictures.
//
// URL: /reporting/board (reached from the Insights hub, /reporting). App.jsx
// lets any signed-in user reach the address; the page itself shows a
// CapabilityGate unless the user has reports.read (by default CISO, SIRO, risk
// analyst, admin). Read-only except for one thing: users with
// reports.tolerances (by default SIRO and admin) can set or clear the
// green/amber tolerance on each headline tile. The API checks both
// capabilities again; the checks here only decide what to show.
//
// API calls (../api):
//   getBoardSummary()          GET    /reports/board   — every figure on the page
//   setTolerance(key, body)    PUT    /reports/tolerances/:key
//   clearTolerance(key)        DELETE /reports/tolerances/:key
//
// Built from: Shell, CompletenessRing (ring charts), HeatMap / StackedBar /
// TrendLine (components/BoardCharts), PanelQuestions (the "questions this
// raises" links to the /reporting/* question pages), SortableTh + useTableSort
// (department table), HelpDot, CapabilityGate.
//
// The summary object is called `b` throughout and passed as the `b` prop to
// the small section components below; its shape is whatever GET /reports/board
// returns (see BoardSummaryPage.test.jsx for a full example).
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getBoardSummary, setTolerance, clearTolerance } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { CapabilityGate } from '../components/CapabilityGate';
import { CompletenessRing } from '../components/CompletenessRing';
import { PanelQuestions } from '../components/PanelQuestions';
import { SortableTh } from '../components/SortableTh';
import { useTableSort } from '../hooks/useTableSort';
import { HeatMap, StackedBar, TrendLine } from '../components/BoardCharts';
import styles from './BoardSummaryPage.module.css';

// The board summary (docs/reporting-siro.md, report 9): the position on one
// page, in pictures, for a board that will not read the lists. The SIRO report
// holds the detail behind every figure here.

// Whole-number percentage of n out of d, rounded down; null when d is 0 so the
// caller can show a dash rather than "NaN%".
const pct = (n, d) => (d ? Math.floor((100 * n) / d) : null);
// 'YYYY-MM' period → "November 2026". Built in UTC so a month never slips
// back a day (and so a month) in time zones west of Greenwich.
const month = (p) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// One titled box in the page's grid. `helpKey` is the help entry for the
// title's HelpDot; `wide` makes the box span the full width of the grid.
function Panel({ title, helpKey, wide, children }) {
  return (
    <section className={`${styles.panel} ${wide ? styles.wide : ''}`}>
      <h2 className={styles.panelTitle}>{title} <HelpDot k={helpKey} placement="bottom" /></h2>
      {children}
    </section>
  );
}

// The words shown beside a tile's colour, keyed by the `rag` the API works out
// from the tile's value and its tolerance.
const RAG_WORD = { green: 'Within tolerance', amber: 'Near the limit', red: 'Outside tolerance' };

// A tolerance the SIRO sets for one tile (v169): green up to one number, amber
// up to another, red above, with the reason. Clearing it returns the tile to
// "no tolerance set".
// Props: tile (one entry of b.tiles: key, value, tolerance or null), label (the
// tile's wording, shown so the SIRO knows which figure this is), onClose,
// onSaved (the page closes the dialog and reloads the summary, because the API
// re-rates the tile). The form fields start from the existing tolerance, if
// any. API errors show inside the dialog and leave it open.
function ToleranceDialog({ tile, label, onClose, onSaved }) {
  const existing = tile.tolerance;
  const [green, setGreen] = useState(existing ? String(existing.green_max) : '');
  const [amber, setAmber] = useState(existing ? String(existing.amber_max) : '');
  const [reason, setReason] = useState(existing?.reason || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // No check here that green is below amber: the API decides what is valid and
  // its error message is shown.
  async function save(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await setTolerance(tile.key, { green_max: Number(green), amber_max: Number(amber), reason });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'The tolerance was not saved.');
      setBusy(false);
    }
  }
  async function clear() {
    if (!window.confirm('Clear this tolerance? The figure will no longer be rated.')) return;
    setBusy(true); setError('');
    try { await clearTolerance(tile.key); onSaved(); }
    catch (err) { setError(err.response?.data?.error || 'The tolerance was not cleared.'); setBusy(false); }
  }

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Set tolerance">
        <h2 className={styles.modalTitle}>Tolerance <HelpDot k="board.tolerance" placement="bottom" /></h2>
        <p className={styles.note}>For: {label}. Today: <strong>{tile.value}</strong>.</p>
        <form onSubmit={save} className={styles.form}>
          <label className={styles.field}>Green up to
            <input type="number" min="0" step="1" required value={green} onChange={(e) => setGreen(e.target.value)} />
          </label>
          <label className={styles.field}>Amber up to
            <input type="number" min="0" step="1" required value={amber} onChange={(e) => setAmber(e.target.value)} />
          </label>
          <p className={styles.note}>Above the amber limit the figure is red.</p>
          <label className={styles.field}>Why this tolerance
            <textarea rows={3} required value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {error && <p className={styles.errorText} role="alert">{error}</p>}
          <div className={styles.modalActions}>
            {existing && <button type="button" className={styles.danger} onClick={clear} disabled={busy}>Clear tolerance</button>}
            <button type="button" className={styles.secondary} onClick={onClose}>Cancel</button>
            <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// One headline figure. Props: tile (key, value, tolerance, rag from the API),
// of (an optional total shown as "value / of"), label (the wording),
// previous (last month's value, or null/undefined when there is no earlier
// monthly capture), canSet (show the tolerance button), onSet (open the
// tolerance dialog).
// `to`: the question page listing what the tile counts (the tile is a link to it).
function Tile({ tile, of, label, previous, canSet, onSet, to }) {
  const { value, tolerance, rag } = tile;
  // Direction of travel against the previous monthly capture, when there is one.
  const delta = previous == null ? null : value - previous;
  return (
    <div className={`${styles.tile} ${rag ? styles[rag] : ''}`}>
      <Link className={styles.tileLink} to={to}>
        <span className={styles.tileValue}>{value}{of != null && <span className={styles.tileOf}> / {of}</span>}</span>
        <span className={styles.tileLabel}>{label} →</span>
      </Link>
      {rag
        ? <span className={`${styles.rag} ${styles[`rag_${rag}`]}`}>{RAG_WORD[rag]}</span>
        : <span className={styles.tileDelta}>No tolerance set</span>}
      {tolerance && <span className={styles.tileDelta}>Green up to {tolerance.green_max}, amber up to {tolerance.amber_max}</span>}
      {delta != null && (
        <span className={styles.tileDelta}>
          {delta === 0 ? 'no change' : `${delta > 0 ? '▲' : '▼'} ${Math.abs(delta)}`} since last month
        </span>
      )}
      {canSet && (
        <button type="button" className={styles.linkBtn} onClick={onSet} data-print="hide">
          {tolerance ? 'Change tolerance' : 'Set tolerance'}
        </button>
      )}
      {tolerance && <span className={styles.setBy}>Set by {tolerance.set_by_name}, {new Date(tolerance.set_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
    </div>
  );
}

// The wording of each headline tile, keyed by the tile key the API sends. Each
// takes b.thresholds ({ action, owner_max }: the organisation's risk-score
// thresholds), since the wording quotes them. A tile key the API sends that is
// missing here would crash the page (TILE_LABEL[key] is undefined).
const TILE_LABEL = {
  'exposure.at_or_above_action': (thresholds) => `risks scoring ${thresholds.action} or higher, which must be treated`,
  'exposure.above_owner_max': (thresholds) => `above ${thresholds.owner_max}: only the CISO, SIRO or admin may accept`,
  'exposure.decided_not_delivered': () => 'treatment decided, but no security action',
  'exposure.acceptances_expired': () => 'exceptions expired with the risk still open',
};

// Where each headline tile leads: the list of what it counts. "Above owner_max"
// means a score of owner_max + 1 or more, hence the + 1.
const TILE_LINK = {
  'exposure.at_or_above_action': (thresholds) => `/reporting/exposure?by=risks&min=${thresholds.action}`,
  'exposure.above_owner_max': (thresholds) => `/reporting/exposure?by=risks&min=${thresholds.owner_max + 1}`,
  'exposure.decided_not_delivered': () => '/reporting/exposure?by=risks&only=decided_not_delivered',
  'exposure.acceptances_expired': () => '/reporting/decisions?by=expiring',
};

// The row of headline tiles. Props: b (the summary), prev (last month's stored
// summary, or undefined), canSet (may set tolerances), onSet(tile, label).
function Headline({ b, prev, canSet, onSet }) {
  return (
    <div className={styles.tiles}>
      {b.tiles.map((tile) => {
        // 'exposure.above_owner_max' → 'above_owner_max': the same name is the
        // field in b.exposure and in last month's summary.exposure.
        const field = tile.key.split('.')[1];
        const label = TILE_LABEL[tile.key](b.thresholds);
        return (
          <Tile key={tile.key} tile={tile} label={label} to={TILE_LINK[tile.key](b.thresholds)}
                of={field === 'at_or_above_action' ? b.exposure.total : null}
                previous={prev?.exposure?.[field]}
                canSet={canSet} onSet={() => onSet(tile, label)} />
        );
      })}
    </div>
  );
}

// The two-line exposure trend. b.trend holds one stored summary per month
// ({ period: 'YYYY-MM', summary }); `e` on each point is that month's exposure
// figures. When this month has not been captured yet, today's live figures are
// added as the last point so the line always reaches now. With fewer than two
// points there is no line to draw, so a sentence explains when it will appear.
function Trend({ b }) {
  const points = b.trend.map((s) => ({ period: s.period, e: s.summary.exposure }));
  const now = b.generated_at.slice(0, 7); // 'YYYY-MM' of when the summary was produced
  if (!points.some((p) => p.period === now)) points.push({ period: now, e: b.exposure });
  if (points.length < 2) {
    return (
      <p className={styles.note}>
        The trend starts in {month(points[0].period)}: CIRKS keeps the board's figures once a month,
        and a line appears from the second month. Today: {b.exposure.at_or_above_action} risks scoring{' '}
        {b.thresholds.action} or higher, {b.exposure.above_owner_max} above {b.thresholds.owner_max}.
      </p>
    );
  }
  return (
    <TrendLine series={[
      { key: 'at', label: `scoring ${b.thresholds.action} or higher`, tone: 'series1', points: points.map((p) => ({ period: p.period, value: p.e.at_or_above_action })) },
      { key: 'above', label: `above ${b.thresholds.owner_max}`, tone: 'series2', points: points.map((p) => ({ period: p.period, value: p.e.above_owner_max })) },
    ]} />
  );
}

/**
 * The page. State: b (the summary from the API; null while loading), error
 * (shown as a banner when the summary cannot be loaded), editing ({ tile,
 * label } of the tile whose tolerance dialog is open, or null).
 */
export function BoardSummaryPage() {
  const { hasCapability } = useAuth();
  const [b, setB] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const allowed = hasCapability('reports.read');
  const canSet = hasCapability('reports.tolerances');

  // Also called after a tolerance is saved, to fetch the re-rated tiles. A
  // failure shows one fixed message; the API's own error text is not shown.
  const load = () => getBoardSummary().then(setB).catch(() => setError('The summary could not be produced.'));
  useEffect(() => { if (allowed) load(); }, [allowed]); // eslint-disable-line react-hooks/exhaustive-deps -- load once per permission

  if (!allowed) return <CapabilityGate capability="reports.read" feature="read the board summary" />;

  // Last month's stored summary (the latest capture before this month), used
  // for each tile's "since last month" change. Undefined in the first month.
  const prev = b?.trend?.filter((s) => s.period < b.generated_at.slice(0, 7)).slice(-1)[0]?.summary;

  return (
    <Shell>
      <div className={styles.page}>
        <div data-print="hide"><BackButton /></div>
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Board summary <HelpDot k="board.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              Information risk on one page.
              {b && <> As at {new Date(b.generated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, from the live register. </>}
              <Link to="/reporting/siro" data-print="hide">The detail behind every figure is in the SIRO report →</Link>
            </p>
          </div>
          <div data-print="hide">
            <button type="button" className={styles.secondary} onClick={() => window.print()} disabled={!b}>Print</button>
          </div>
        </div>

        {error && <div className={styles.error} role="alert">{error}</div>}
        {!b && !error && <p className={styles.note}>Producing the summary…</p>}
        {b && <>
          <Headline b={b} prev={prev} canSet={canSet} onSet={(tile, label) => setEditing({ tile, label })} />
          {editing && (
            <ToleranceDialog tile={editing.tile} label={editing.label} onClose={() => setEditing(null)}
                             onSaved={() => { setEditing(null); load(); }} />
          )}

          <div className={styles.grid}>
            <Panel title="Today's risk picture" helpKey="board.heat" wide>
              <div className={styles.heats}>
                <HeatMap grid={b.heat_map.current} label="Today" />
                <HeatMap grid={b.heat_map.target} label="Once the agreed security work is done" />
              </div>
              <p className={styles.note}>
                Each square counts risks by likelihood and impact; colour is the risk band. The first grid is where the risks sit today;
                the second is where they will sit once the security actions already accepted are complete, so the difference is what that work is worth.
              </p>
              <PanelQuestions questions={[
                { label: 'Which departments carry the most risk?', to: `/reporting/exposure?by=department&min=${b.thresholds.action}` },
                { label: 'Which systems concentrate it?', to: `/reporting/exposure?by=system&min=${b.thresholds.action}` },
                { label: 'Which threats recur?', to: `/reporting/exposure?by=threat&min=${b.thresholds.action}` },
                { label: `Which risks score ${b.thresholds.action} or higher, and why?`, to: `/reporting/exposure?by=risks&min=${b.thresholds.action}` },
              ]} />
            </Panel>

            <Panel title={`Does every risk scoring ${b.thresholds.action} or higher have a security action planned or formal acceptance?`} helpKey="board.answered">
              <CompletenessRing size={96}
                complete={b.exposure.answered_by_action} partial={b.exposure.answered_by_acceptance} missing={b.exposure.unanswered}
                labels={{ complete: 'security action planned', partial: 'formally accepted', missing: 'neither' }} of={`risks scoring ${b.thresholds.action} or higher`} />
              <PanelQuestions questions={[
                { label: `Which risks scoring ${b.thresholds.action} or higher are awaiting decision, and from whom?`, to: '/reporting/decisions' },
                { label: 'Which exceptions run out soon?', to: '/reporting/decisions?by=expiring' },
              ]} />
            </Panel>

            <Panel title="Risk trend" helpKey="board.trend">
              <Trend b={b} />
              <PanelQuestions questions={[
                { label: 'Which risk scores changed, and why?', to: '/reporting/changes' },
              ]} />
            </Panel>

            <Panel title="Compliance with standards" helpKey="board.compliance">
              {b.compliance.length === 0 && (
                <p className={styles.note}>No standard is switched on under Objectives &amp; Standards.</p>
              )}
              {b.compliance.map((s) => {
                if (!s.loaded) {
                  return (
                    <div key={s.code} className={styles.std}>
                      <div className={styles.stdHead}>
                        <span className={styles.stdName}>{s.name}</span>
                        <span className={styles.stdPct}>—</span>
                      </div>
                      <p className={styles.note}>
                        Switched on, but its requirements are not loaded, so compliance cannot be measured yet.
                        Upload them under Objectives &amp; Standards.
                      </p>
                    </div>
                  );
                }
                const counted = s.requirements - s.excluded;
                return (
                  <div key={s.code} className={styles.std}>
                    <div className={styles.stdHead}>
                      <span className={styles.stdName}>{s.name}</span>
                      <span className={styles.stdPct}>{pct(s.covered, counted) ?? '—'}%</span>
                    </div>
                    <StackedBar of="requirements" parts={[
                      { label: 'met', value: s.covered, tone: 'good' },
                      { label: 'partly met', value: s.partial, tone: 'warn' },
                      { label: 'not met', value: s.gap, tone: 'bad' },
                    ]} />
                    {s.excluded > 0 && <p className={styles.note}>{s.excluded} excluded as not applicable.</p>}
                  </div>
                );
              })}
              <PanelQuestions questions={b.compliance.filter((s) => s.loaded).map((s) => (
                { label: `Which ${s.name} requirements are not met, and what holds them back?`, to: `/reporting/standard?standard=${s.code}` }))} />
            </Panel>

            <Panel title="Statement of Applicability" helpKey="board.soa">
              <CompletenessRing size={96}
                complete={b.controls.soa.implemented} partial={b.controls.soa.under_way} missing={b.controls.soa.not_implemented}
                labels={{ complete: 'implemented', partial: 'under way', missing: 'not implemented' }} of="applicable control objectives" />
              {b.controls.soa.not_decided > 0 && (
                <p className={styles.note}>{b.controls.soa.not_decided} control objectives have no applicability decision yet.</p>
              )}
            </Panel>

            <Panel title="Control coverage on systems" helpKey="board.coverage">
              <CompletenessRing size={96}
                complete={b.controls.on_systems.operational} partial={b.controls.on_systems.degraded} missing={b.controls.on_systems.missing}
                labels={{ complete: 'in place', partial: 'degraded', missing: 'not in place' }} of="control objectives on systems" />
              {b.controls.findings.objective_without_solution > 0 && (
                <p className={styles.note}>{b.controls.findings.objective_without_solution} control objectives have no security solution to deliver them.</p>
              )}
              <PanelQuestions questions={[
                { label: 'Which control objectives are best and worst covered?', to: '/reporting/coverage?by=objective' },
                { label: 'Which systems are best and worst covered?', to: '/reporting/coverage?by=system' },
                { label: 'How does each department compare?', to: '/reporting/coverage?by=department' },
                { label: 'Which degraded controls should be fixed first?', to: '/reporting/coverage?by=degraded' },
              ]} />
            </Panel>

            <Panel title="Control quality" helpKey="board.quality">
              <StackedBar of="applicable control objectives" parts={[
                { label: 'resist expert or state-level attackers', value: b.controls.effectiveness[3] + b.controls.effectiveness[4], tone: 'good' },
                { label: 'resist advanced attackers', value: b.controls.effectiveness[2], tone: 'warn' },
                { label: 'resist only minimal or intermediate attackers', value: b.controls.effectiveness[0] + b.controls.effectiveness[1], tone: 'bad' },
                { label: 'supporting', value: b.controls.effectiveness_supporting ?? 0, tone: 'neutral' },
                { label: 'not rated', value: b.controls.effectiveness_not_rated, tone: 'neutral' },
              ]} />
              <ul className={styles.facts}>
                <li><strong>{b.controls.findings.component_record}</strong> systems with an incomplete component record</li>
                <li><strong>{b.controls.findings.document_review}</strong> policies past their review date</li>
                <li><strong>{b.controls.findings.supplier_assurance}</strong> supplier relationships without full assurance</li>
              </ul>
              <PanelQuestions questions={[
                { label: 'Which control objectives are weak or not rated, and who rates them?', to: '/reporting/quality' },
              ]} />
            </Panel>

            <Panel title="Remediation" helpKey="board.remediation">
              <StackedBar of="items of work" parts={[
                { label: 'completed', value: b.efficiency.items_completed, tone: 'good' },
                { label: 'open', value: b.efficiency.items_open, tone: 'warn' },
                { label: 'withdrawn', value: b.efficiency.items_withdrawn, tone: 'neutral' },
              ]} />
              <ul className={styles.facts}>
                <li><strong>{b.efficiency.risk_points_removed}</strong> risk points removed by completed actions, on {b.efficiency.risks_reduced} {b.efficiency.risks_reduced === 1 ? 'risk' : 'risks'}</li>
                <li><strong>{b.efficiency.median_days_to_complete ?? '—'}</strong> days, median, from accepting an action to completing it</li>
                <li><strong>{b.efficiency.actions_overdue}</strong> of {b.efficiency.actions_open} open actions past their target date</li>
              </ul>
              <PanelQuestions questions={[
                { label: 'Which actions are overdue, and who holds the work?', to: '/reporting/work' },
              ]} />
            </Panel>

            <Panel title="Departments" helpKey="board.departments" wide>
              <Departments b={b} />
            </Panel>
          </div>
        </>}
      </div>
    </Shell>
  );
}

// The board's department table, every column sortable; a department opens its
// My department report. Risks with no department come as a row with no
// department_id, shown as plain text (keyed 'none'). The bar in the second
// column is scaled to the department with the most risks, so bars compare
// across rows.
function Departments({ b }) {
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(b.departments, { accessors: {
    name: (d) => d.department_name, at: (d) => d.at_or_above_action, none: (d) => d.unanswered, findings: (d) => d.findings,
  } });
  const sort = { sortKey, sortDir, onSort: toggleSort };
  return (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <SortableTh column="name" {...sort} helpKey="col.department">Department</SortableTh>
                    <SortableTh column="at" {...sort} helpKey="board.col.at_or_above">Scoring {b.thresholds.action} or higher</SortableTh>
                    <SortableTh column="none" {...sort} className={styles.num} helpKey="board.col.unanswered">No security action planned</SortableTh>
                    <SortableTh column="findings" {...sort} className={styles.num} helpKey="board.col.findings">Open findings</SortableTh>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((d) => {
                    const widest = Math.max(1, ...b.departments.map((x) => x.risks));
                    return (
                      <tr key={d.department_id || 'none'}>
                        <td>{d.department_id ? <Link to={`/reporting/department?department_id=${d.department_id}`}>{d.department_name}</Link> : d.department_name}</td>
                        <td>
                          <span className={styles.inlineBar}>
                            <span className={styles.inlineFill} style={{ width: `${(100 * d.at_or_above_action) / widest}%` }} />
                            <span className={styles.inlineRest} style={{ width: `${(100 * (d.risks - d.at_or_above_action)) / widest}%` }} />
                          </span>
                          <span className={styles.inlineText}>{d.at_or_above_action} of {d.risks}</span>
                        </td>
                        <td className={`${styles.num} ${d.unanswered ? styles.badText : ''}`}>{d.unanswered}</td>
                        <td className={styles.num}>{d.findings}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
  );
}
