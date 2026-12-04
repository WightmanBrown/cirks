// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// riskapp-frontend/src/pages/RiskSummaryPage.jsx

/**
 * The risk register: one page for /risks/current and /risks/future.
 *
 *   /risks/current  validated risks   ("Current Risk Summary")
 *   /risks/future   risks still awaiting CISO validation, or returned for
 *                   rework ("New Risk Summary"); each row says which.
 *
 * Who can see it: any signed-in user can open the route (App.jsx puts it in
 * the no-capability group). The API decides what comes back:
 * GET /operations/risk-heatmap/current|future answers every risk for admin,
 * CISO, risk analyst, meeting secretary, SOC analyst and security architect,
 * only the person's own department for an IAM or IAO while department
 * isolation is on, and 403 for anyone else (riskHeatmapDetailController.js).
 * A 403 shows here as "Could not load risk data."
 *
 * Who can edit: nothing is edited on this page. "+ Register Risk" opens
 * RiskCreateModal for CISO, risk analyst and admin (see canCreate below);
 * the API's real check on creating a risk is the risks.write capability.
 *
 * API calls:
 *   getCurrentRisks()  GET /operations/risk-heatmap/current
 *   getFutureRisks()   GET /operations/risk-heatmap/future
 *       (the other view is also fetched when ?system= is set, only to count)
 *   getRisk(id)        GET /risks/:id, when a row is unfolded, for owner,
 *                      treatment and rationale
 *
 * Built from: Shell, BackButton, RiskGrid (via MiniGrid), DepartmentScopeFilter,
 * ViewModeToggle, RatingChip, InfoTip, HelpDot, RiskCreateModal.
 *
 * The address holds the list's state so Back from a risk returns to the same
 * list: ?cell= (grid square filter), ?sort=, ?scope= and ?dept= (department
 * filter), ?selected= (the unfolded row) and ?system= (one system only, set
 * by links from a system page).
 *
 * Layout:
 *   ┌─────────────────────────────────────────────────────────┐
 *   │  ← Back   CURRENT RISK SUMMARY  (or FUTURE…)           │
 *   ├──────────┬──────────┬──────────┬───────────────────────┤
 *   │  MAX     │  CONF    │  INT     │  AVAIL                │
 *   │  grid    │  grid    │  grid    │  grid                 │
 *   ├──────────┴──────────┴──────────┴───────────────────────┤
 *   │  Risks list — sortable by system / asset / mitigation   │
 *   │  Clicking a grid cell filters the list to that band     │
 *   └─────────────────────────────────────────────────────────┘
 *
 * Props:
 *   view  'current' | 'future'
 */

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams }  from 'react-router-dom';
import { useAuth }                       from '../context/AuthContext';
import { getCurrentRisks, getFutureRisks, getRisk } from '../api';
import { RiskCreateModal }               from '../components/RiskCreateModal';
import {
  buildCurrentRiskMatrix, buildConfMatrix, buildIntMatrix, buildAvailMatrix,
  currentProb, currentImpact, filterByCell,
} from '../utils/heatmapUtils';
import { Shell }  from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { ViewModeToggle } from '../components/ViewModeToggle';
import { RatingChip } from '../components/RatingChip';
import { InfoTip } from '../components/InfoTip';
import { HelpDot } from '../components/HelpDot';
import { useViewMode } from '../hooks/useViewMode';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { useUrlState, useUrlSortState } from '../hooks/useUrlState';
import { DepartmentScopeFilter, useUrlDepartmentScope } from '../components/DepartmentScopeFilter';
import { applyDepartmentScope, CROSS_DEPT_ROLES }    from '../utils/departmentScope';
import { RiskGrid } from '../components/RiskGrid';
import styles from './RiskSummaryPage.module.css';

// ── grid (interactive — each square filters the list): the shared RiskGrid ────

// One clickable probability-impact grid in its card.
//   matrix               counts as matrix[likelihood][impact], from heatmapUtils
//   selectedP/selectedI  the lit square (likelihood, impact), or null for none
//   onCellClick(p, i)    called with the square's likelihood and impact
// RiskGrid asks for counts as (impact, likelihood), hence the swap in countAt.
function MiniGrid({ label, helpKey, matrix, selectedP, selectedI, onCellClick }) {
  return (
    <div className={styles.gridCard}>
      <RiskGrid label={label} helpKey={helpKey}
        countAt={(i, p) => matrix[p]?.[i] ?? 0}
        selected={selectedP != null ? { likelihood: selectedP, impact: selectedI } : null}
        onCellClick={onCellClick} />
    </div>
  );
}

// ── score helpers ─────────────────────────────────────────────────────────────

// Inherent IMPACT (1–5), not a risk score — the worst-case business impact of
// the system, independent of likelihood. (There is no "inherent risk": a
// controls-free likelihood is a fiction; only inherent impact is meaningful.)
// dim is 'c', 'i' or 'a'. A missing value counts as 0 so sorting still works.
function inhImpact(risk, dim) {
  return risk[`impact_${dim}`] ?? 0;
}
// Current (residual) risk score for one dimension: likelihood × impact.
// Uses the residual impact when the API supplies one, else the inherent impact.
function resScore(risk, dim) {
  return (risk[`prob_${dim}`] ?? 0) * (risk[`residual_impact_${dim}`] ?? risk[`impact_${dim}`] ?? 0);
}
// Target risk score for one dimension, or null when the risk has no target
// (no open security action that would bring an objective into place).
// tgt_p_* / tgt_imp_* come from v_risk_target_probability via the API.
function tgtScore(risk, dim) {
  if (risk[`tgt_p_${dim}`] == null) return null;
  return risk[`tgt_p_${dim}`] * (risk[`tgt_imp_${dim}`] ?? 0);
}
// The worst of C, I and A, for the single "max" column.
function inhImpactMax(risk) { return Math.max(inhImpact(risk,'c'), inhImpact(risk,'i'), inhImpact(risk,'a')); }
function resMax(risk) { return Math.max(resScore(risk,'c'), resScore(risk,'i'), resScore(risk,'a')); }
// Why the target reads as it does (v154: derived from the components being
// fixed). The case worth saying is work planned whose effect nobody has judged.
// Shown as the tooltip on every target cell. Exported (other pages and tests
// may import it), so its name must not change.
export function targetWhy(risk) {
  const n = risk.tgt_objectives || 0, judged = risk.tgt_objectives_judged || 0;
  if (n === 0) return 'No target: no open security action on this risk will bring a control objective into place.';
  const objs = `${n} control objective${n === 1 ? '' : 's'}`;
  if (judged === 0) {
    return `Work is planned that will bring ${objs} into place, but nobody has judged what ${n === 1 ? 'it achieves' : 'they achieve'} on this risk. Judge ${n === 1 ? 'it' : 'them'} on the risk page to see a target.`;
  }
  return `Derived from the open security actions on this risk: ${objs} will come into place, ${judged} of them judged.`;
}

// Worst target score over C/I/A; null only when no dimension has a target, so
// the "—" shows only for a risk with no target at all.
function tgtMax(risk) {
  const s = ['c','i','a'].map(d => tgtScore(risk, d));
  if (s.every(v => v == null)) return null;
  return Math.max(...s.map(v => v ?? 0));
}

// ── sort helpers ──────────────────────────────────────────────────────────────

// Returns a sorted copy of risks. key is a column key:
//   'name' (system then threat), 'owner', 'dept', or '<group>_<dim>' where
//   group is inh (inherent impact) | res (current risk) | tgt (target risk)
//   and dim is c | i | a | max.
// dir is 'asc' or 'desc'. ('owner' is no longer a column but is still handled.)
function sortRisks(risks, key, dir) {
  return [...risks].sort((a, b) => {
    let va, vb;
    if (key === 'name') {
      va = (a.system_name || '') + '\0' + (a.threat_name || '');
      vb = (b.system_name || '') + '\0' + (b.threat_name || '');
      const cmp = va.localeCompare(vb);
      return dir === 'asc' ? cmp : -cmp;
    }
    if (key === 'owner') {
      const cmp = (a.owner_name || '').localeCompare(b.owner_name || '');
      return dir === 'asc' ? cmp : -cmp;
    }
    if (key === 'dept') {
      const cmp = (a.department || '').localeCompare(b.department || '');
      return dir === 'asc' ? cmp : -cmp;
    }
    const [type, dim] = key.split('_'); // 'inh'|'res'|'tgt', 'c'|'i'|'a'|'max'
    if (type === 'tgt') {
      // Risks without a target sort to the bottom regardless of direction.
      va = dim === 'max' ? tgtMax(a) : tgtScore(a, dim);
      vb = dim === 'max' ? tgtMax(b) : tgtScore(b, dim);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
    } else if (dim === 'max') {
      va = type === 'inh' ? inhImpactMax(a) : resMax(a);
      vb = type === 'inh' ? inhImpactMax(b) : resMax(b);
    } else {
      va = type === 'inh' ? inhImpact(a, dim) : resScore(a, dim);
      vb = type === 'inh' ? inhImpact(b, dim) : resScore(b, dim);
    }
    return dir === 'asc' ? (va ?? 0) - (vb ?? 0) : (vb ?? 0) - (va ?? 0);
  });
}

// ── risk table row ────────────────────────────────────────────────────────────

// One register row, plus the summary card beneath it when unfolded.
//   risk           a row from the heatmap endpoint
//   expertView     true: C, I, A and max columns as numbers; false: max only, as words
//   showStatus     true on /risks/future: mark rows pending or returned
//   isSelected     this row is unfolded (?selected= matches)
//   onToggle       fold/unfold (click or Enter)
//   summaryRowRef  ref the page uses to scroll the unfolded card into view
//   detail         the full risk from GET /risks/:id, once fetched (else undefined)
function RiskTableRow({ risk, expertView, showStatus, isSelected, onToggle, summaryRowRef, detail }) {
  const navigate = useNavigate();
  const imp = { c: inhImpact(risk,'c'), i: inhImpact(risk,'i'), a: inhImpact(risk,'a') };
  imp.max = inhImpactMax(risk);
  const res = { c: resScore(risk,'c'), i: resScore(risk,'i'), a: resScore(risk,'a') };
  res.max = Math.max(res.c, res.i, res.a);
  const tgt = { c: tgtScore(risk,'c'), i: tgtScore(risk,'i'), a: tgtScore(risk,'a') };
  tgt.max = tgtMax(risk);
  const variant = expertView ? 'number' : 'word';
  const dims = expertView ? ['c','i','a','max'] : ['max'];
  // Risk, Department, then three score groups (inherent / current / target).
  // There is no Owner column: the owner follows from the department (v108) and
  // is named in the unfolded row. colCount lets the summary row span the table.
  const colCount = 2 + dims.length * 3;

  return (
    <>
      <tr
        className={`${styles.riskTr} ${isSelected ? styles.riskTrSelected : ''}`}
        onClick={onToggle}
        tabIndex={0}
        onKeyDown={e => e.key === 'Enter' && onToggle()}
      >
        <td className={styles.tdName}>
          <span className={styles.systemName}>{risk.system_name || '—'}</span>
          <span className={styles.threatName}>{risk.threat_name}</span>
          {showStatus && risk.validation_status === 'returned' && (
            <span className={`${styles.statusChip} ${styles.statusReturned}`}
                  title={risk.validation_notes || 'Returned by the CISO — needs rework'}>
              Returned — needs rework
            </span>
          )}
          {showStatus && risk.validation_status === 'pending' && (
            <span className={`${styles.statusChip} ${styles.statusPending}`}>
              Awaiting validation
            </span>
          )}
        </td>
        <td className={styles.tdOwner}>{risk.department || <span className={styles.muted}>—</span>}</td>
        {dims.map(dim => (
          <td key={`inh_${dim}`} className={`${styles.tdScore} ${dim === 'max' ? styles.tdGroupEnd : ''}`}>
            <RatingChip value={imp[dim]} scale="impact" variant={variant} />
          </td>
        ))}
        {dims.map(dim => (
          <td key={`res_${dim}`} className={`${styles.tdScore} ${dim === 'max' ? styles.tdGroupEnd : ''}`}>
            <RatingChip value={res[dim]} scale="risk" variant={variant} />
          </td>
        ))}
        {dims.map(dim => (
          <td key={`tgt_${dim}`} className={`${styles.tdScore} ${styles.tdTgt}`} title={targetWhy(risk)}>
            <RatingChip value={tgt[dim]} scale="risk" variant={variant} />
          </td>
        ))}
      </tr>
      {isSelected && (
        <tr className={styles.summaryRow} ref={summaryRowRef}>
          <td colSpan={colCount} className={styles.summaryCell}>
            <div className={styles.summaryCard}>
              <div className={styles.summaryField}>
                <span className={styles.summaryLabel}>Department</span>
                <span className={styles.summaryValue}>{risk.department || '—'}</span>
              </div>
              <div className={styles.summaryField}>
                <span className={styles.summaryLabel}>Risk owner</span>
                <span className={styles.summaryValue}>{detail?.owner_name || risk.owner_name || '—'}</span>
              </div>
              <div className={styles.summaryField}>
                <span className={styles.summaryLabel}>Treatment</span>
                <span className={detail?.treatment_decision ? styles.summaryValue : styles.summaryValueMuted}>
                  {detail?.treatment_decision ?? 'not set'}
                </span>
              </div>
              {detail?.rationale && (
                <div className={styles.summaryField}>
                  <span className={styles.summaryLabel}>Rationale</span>
                  <span className={styles.summaryRationale}>
                    {detail.rationale.length > 160
                      ? detail.rationale.slice(0, 160) + '…'
                      : detail.rationale}
                  </span>
                </div>
              )}
              <div className={styles.summaryActions}>
                <button
                  className={styles.summaryOpenBtn}
                  onClick={e => { e.stopPropagation(); navigate(`/risks/${risk.risk_id}`); }}
                >
                  Open full risk →
                </button>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ── grid definitions ──────────────────────────────────────────────────────────

// The grids follow the same business/expert split as the table columns:
// expert breaks the risk down per dimension, business shows the single figure
// the table's "Current risk" column reports.
const EXPERT_GRID_DEFS = [
  { key: 'conf',  label: 'CONFIDENTIALITY', helpKey: 'risk_summary.grid_c' },
  { key: 'int',   label: 'INTEGRITY',       helpKey: 'risk_summary.grid_i' },
  { key: 'avail', label: 'AVAILABILITY',    helpKey: 'risk_summary.grid_a' },
];
const BUSINESS_GRID_DEFS = [
  { key: 'current', label: 'CURRENT RISK', helpKey: 'risk_summary.grid_current' },
];

// For each grid, how to read a risk's likelihood and impact.
// Accessor pairs — must mirror heatmapUtils builders so filterByCell and the
// grids agree on which cell each risk belongs to.
const ACCESSORS = {
  current: { probFn: currentProb, impactFn: currentImpact },
  conf:  { probFn: r => r.prob_c, impactFn: r => r.residual_impact_c ?? r.impact_c },
  int:   { probFn: r => r.prob_i, impactFn: r => r.residual_impact_i ?? r.impact_i },
  avail: { probFn: r => r.prob_a, impactFn: r => r.residual_impact_a ?? r.impact_a },
};

// ── page ──────────────────────────────────────────────────────────────────────

// The page. view is 'current' or 'future' (set by the route in App.jsx).
// State kept here: the loaded risks, loading/error, whether the create modal
// is open, and detailCache (full risks fetched on unfold, by id, so unfolding
// the same row twice does not refetch). Filter, sort and selection live in
// the address (see the file header).
export function RiskSummaryPage({ view }) {
  const navigate  = useNavigate();
  const { user }  = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const systemFilterId = searchParams.get('system');
  const isCurrent = view === 'current';

  const selectedId   = searchParams.get('selected');
  const summaryRowRef = useRef(null);

  const [risks,       setRisks]       = useState([]);
  const [loading,     setLoading]     = useState(true);
  const [error,       setError]       = useState(null);
  const [showCreate,  setShowCreate]  = useState(false);
  const [detailCache, setDetailCache] = useState({});

  // The grid cell, sort and department live in the address, so Back from a
  // risk returns to the same list (and a filtered register can be bookmarked).
  // cell=<gridKey>.<p>.<i>  →  { gridKey: 'current'|'conf'|'int'|'avail', p, i } | null
  // (p = likelihood, i = impact, each 1–5)
  const [cell, setCell] = useUrlState('cell');
  const activeFilter = useMemo(() => {
    const [gridKey, p, i] = cell.split('.');
    // An address naming a grid or cell that does not exist (stale, or edited) is ignored.
    const ok = ACCESSORS[gridKey] && [p, i].every((n) => /^[1-5]$/.test(n));
    return ok ? { gridKey, p: Number(p), i: Number(i) } : null;
  }, [cell]);
  const setActiveFilter = useCallback((f) => setCell(f ? `${f.gridKey}.${f.p}.${f.i}` : ''), [setCell]);
  const [sort, setSort] = useUrlSortState('sort', { key: 'res_max', dir: 'desc' });
  const { key: sortKey, dir: sortDir } = sort;
  useScrollRestore(!loading);

  // Display mode (account-wide default + per-session override) drives the
  // C/I/A-vs-MAX breakdown and whether values render as numbers or word chips.
  const viewMode   = useViewMode();
  const expertView = viewMode.isExpert;

  // In business mode only the MAX column of each group is shown, so a sort on a
  // C/I/A breakdown column is no longer reachable — fall back to current-risk max.
  useEffect(() => {
    if (!expertView && /_(c|i|a)$/.test(sortKey)) {
      setSort({ key: 'res_max', dir: 'desc' });
    }
  }, [expertView, sortKey, setSort]);

  const gridDefs = expertView ? EXPERT_GRID_DEFS : BUSINESS_GRID_DEFS;

  // The two modes offer different grids, so a cell filter set in one can name a
  // grid the other does not render — leaving the list filtered with no lit cell
  // and no obvious way back. Drop it when the mode no longer offers that grid.
  useEffect(() => {
    if (activeFilter && !gridDefs.some(g => g.key === activeFilter.gridKey)) {
      setActiveFilter(null);
    }
  }, [expertView, activeFilter, gridDefs, setActiveFilter]);

  // Who sees "+ Register Risk". A fixed role list, not a capability check: the
  // API itself requires risks.write, so a role given that capability by an
  // admin would still not see the button here.
  const canCreate = ['ciso', 'risk_analyst', 'admin'].includes(user?.role);

  // Load the register for this view. `cancelled` stops a late answer from an
  // earlier view being written after the view has changed or the page has gone.
  // Any failure (including 403 for a role the API refuses) shows one message.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const fetcher = isCurrent ? getCurrentRisks : getFutureRisks;
        const { risks: data } = await fetcher();
        if (!cancelled) setRisks(data);
      } catch {
        if (!cancelled) setError('Could not load risk data.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [isCurrent]);

  // Lazy-fetch full risk detail when a row is expanded. A failure is ignored:
  // the card then shows the register's own fields and "not set" for treatment.
  useEffect(() => {
    if (!selectedId || detailCache[selectedId]) return;
    let cancelled = false;
    getRisk(selectedId)
      .then(d => { if (!cancelled) setDetailCache(prev => ({ ...prev, [selectedId]: d })); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedId, detailCache]);

  // Scroll selected row into view after render.
  useEffect(() => {
    if (!selectedId || loading) return;
    if (summaryRowRef.current) {
      summaryRowRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [selectedId, loading]);

  // Unfold a row, or fold it if it is already open, by editing ?selected=.
  // replace: true so folding and unfolding do not fill the Back history.
  function toggleSelect(id) {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      if (p.get('selected') === id) p.delete('selected');
      else p.set('selected', id);
      return p;
    }, { replace: true });
  }

  // The department filter (?scope=, ?dept=). People who work across
  // departments start on every department; everyone else starts on their own.
  const scopeCtl = useUrlDepartmentScope({
    rows: risks,
    userDeptId: user?.department_id,
    defaultToOwnDept: !CROSS_DEPT_ROLES.has(user?.role),
  });

  // Then, if ?system=<id> is present, narrow to that system's risks.
  // Department scope is applied FIRST, so the heatmap matrices are built from
  // the same rows as the table. Filtering only the list would leave the grids
  // showing the whole organisation while the table showed one department.
  const scopedRisks = useMemo(() => {
    const byDept = applyDepartmentScope(risks, {
      scope: scopeCtl.scope, userDeptId: user?.department_id, deptId: scopeCtl.deptId,
    });
    return systemFilterId ? byDept.filter(r => r.system_id === systemFilterId) : byDept;
  }, [risks, systemFilterId, scopeCtl.scope, scopeCtl.deptId, user?.department_id]);

  // When the system filter narrows to zero, fetch the OTHER view so we can
  // tell the user the risks exist but live in the other place. (Avoids the
  // "tab says 1, page shows 0" confusion.)
  const [otherViewCount, setOtherViewCount] = useState(null);
  useEffect(() => {
    let cancelled = false;
    if (!systemFilterId) { setOtherViewCount(null); return; }
    const otherFetcher = isCurrent ? getFutureRisks : getCurrentRisks;
    otherFetcher()
      .then(({ risks: data }) => {
        if (cancelled) return;
        const n = data.filter(r => r.system_id === systemFilterId).length;
        setOtherViewCount(n);
      })
      .catch(() => { if (!cancelled) setOtherViewCount(null); });
    return () => { cancelled = true; };
  }, [systemFilterId, isCurrent]);

  // The system's name for the banner, taken from any loaded row for it.
  // Falls back to the whole list when the department filter hid its rows.
  const systemFilterName = useMemo(
    () => (systemFilterId
      ? (scopedRisks[0]?.system_name || risks.find(r => r.system_id === systemFilterId)?.system_name)
      : null),
    [systemFilterId, scopedRisks, risks]
  );

  // Build every matrix from the (possibly system-scoped) risks array. Cheap
  // enough to keep all four regardless of mode, so toggling view is instant.
  const matrices = useMemo(() => ({
    current: buildCurrentRiskMatrix(scopedRisks),
    conf:    buildConfMatrix(scopedRisks),
    int:     buildIntMatrix(scopedRisks),
    avail:   buildAvailMatrix(scopedRisks),
  }), [scopedRisks]);

  // Filtered then sorted list — recomputed only when dependencies change.
  // The grid-square filter uses the same accessors the grid was built with,
  // so a square's count always equals the rows it shows.
  const displayedRisks = useMemo(() => {
    let filtered = scopedRisks;
    if (activeFilter) {
      const { gridKey, p, i } = activeFilter;
      const { probFn, impactFn } = ACCESSORS[gridKey];
      filtered = filterByCell(scopedRisks, p, i, probFn, impactFn);
    }
    return sortRisks(filtered, sortKey, sortDir);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedRisks, activeFilter, sortKey, sortDir]);

  // "Show all risks ×": drop ?system= and keep everything else in the address.
  function clearSystemFilter() {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      p.delete('system');
      return p;
    }, { replace: true });
  }

  // Click on a header: the same column flips direction; a new column starts
  // A→Z for text and highest-first for scores.
  function handleSort(key) {
    if (sortKey === key) {
      setSort({ key, dir: sortDir === 'asc' ? 'desc' : 'asc' });
    } else {
      setSort({ key, dir: key === 'name' || key === 'owner' ? 'asc' : 'desc' });
    }
  }

  // The arrow shown beside a header: ⇅ when not sorted by it.
  function sortArrow(key) {
    if (sortKey !== key) return <span className={styles.sortNeutral}>⇅</span>;
    return <span className={styles.sortActive}>{sortDir === 'asc' ? '↑' : '↓'}</span>;
  }

  function handleCellClick(gridKey, p, i) {
    // Clicking the same cell again clears the filter
    const prev = activeFilter;
    setActiveFilter(prev && prev.gridKey === gridKey && prev.p === p && prev.i === i ? null : { gridKey, p, i });
  }

  return (
    <Shell>
      <div className={styles.page}>

        {/* ── page header ── */}
        <div className={styles.pageHeader}>
          <BackButton fallback="/dashboard" />
          <div className={styles.headingGroup}>
            {/* data-tour: the tour's "your risk register" step points here (tour/steps.js). */}
            <h1 className={styles.heading} data-tour={isCurrent ? 'risk-register' : undefined}>
              {isCurrent ? 'Current Risk Summary' : 'New Risk Summary'}
              {isCurrent
                ? <> <HelpDot k="risk_summary.title_current" placement="bottom" /></>
                : <> <HelpDot k="risk_summary.title_new" placement="bottom" /></>}
            </h1>
            <span className={styles.headingTag}>
              {isCurrent ? 'VALIDATED' : 'PENDING VALIDATION'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginLeft: 'auto' }}>
            {!loading && !error && (
              <span className={styles.totalCount}>{scopedRisks.length} risks</span>
            )}
            {canCreate && (
              <button className={styles.registerBtn} onClick={() => setShowCreate(true)}>
                + Register Risk
              </button>
            )}
          </div>
        </div>

        {loading && <div className={styles.loadingBar} aria-label="Loading…" />}
        {!loading && error && <p className={styles.errorMsg}>{error}</p>}

        {!loading && !error && systemFilterId && (
          <div className={styles.systemFilterBanner}>
            <span>
              Showing risks for system:{' '}
              <strong>{systemFilterName || systemFilterId}</strong>
              {' '}({scopedRisks.length} {isCurrent ? 'validated' : 'pending'})
              {otherViewCount > 0 && (
                <>
                  {' — '}
                  <button
                    className={styles.systemFilterClear}
                    onClick={() => navigate(`/risks/${isCurrent ? 'future' : 'current'}?system=${systemFilterId}`)}
                  >
                    {otherViewCount} {isCurrent ? 'pending' : 'validated'} for this system →
                  </button>
                </>
              )}
            </span>
            <button
              className={styles.systemFilterClear}
              onClick={clearSystemFilter}
            >
              Show all risks ×
            </button>
          </div>
        )}

        {!loading && !error && (
          <>
            {/* ── grids: three C/I/A in expert, one current-risk in business ── */}
            <div className={expertView ? styles.gridRow : styles.gridRowSingle}>
              {gridDefs.map(({ key, label, helpKey }) => (
                <MiniGrid
                  key={key}
                  label={label}
                  helpKey={helpKey}
                  matrix={matrices[key]}
                  selectedP={activeFilter?.gridKey === key ? activeFilter.p : null}
                  selectedI={activeFilter?.gridKey === key ? activeFilter.i : null}
                  onCellClick={(p, i) => handleCellClick(key, p, i)}
                />
              ))}
            </div>

            {/* ── filter bar ── */}
            <div className={styles.listBar}>
              <div className={styles.filterInfo}>
                {activeFilter ? (
                  <>
                    <span className={styles.filterActive}>
                      Filtered — {gridDefs.find(g => g.key === activeFilter.gridKey)?.label},
                      {' '}Impact {activeFilter.i}, Likelihood {activeFilter.p}
                      {' '}· {displayedRisks.length} of {scopedRisks.length}
                    </span>
                    <button className={styles.clearFilter} onClick={() => setActiveFilter(null)}>
                      Clear filter
                    </button>
                  </>
                ) : (
                  <span className={styles.filterNone}>All risks — {displayedRisks.length} shown</span>
                )}
              </div>
              <div className={styles.deptScope}>
                <DepartmentScopeFilter {...scopeCtl} showShared={false} />
              </div>
              <ViewModeToggle {...viewMode} />
            </div>

            {/* ── risk table ── */}
            {displayedRisks.length === 0 ? (
              <div className={styles.emptyState}>No risks in this band.</div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={`${styles.riskTable} ${expertView ? styles.riskTableExpert : ''}`}>
                  <thead>
                    <tr>
                      <th
                        rowSpan={2}
                        className={`${styles.th} ${styles.thName}`}
                        onClick={() => handleSort('name')}
                      >
                        Risk {sortArrow('name')} <HelpDot k="risk_summary.col.risk" placement="bottom" />
                      </th>
                      <th
                        rowSpan={2}
                        className={`${styles.th} ${styles.thOwner}`}
                        onClick={() => handleSort('dept')}
                      >
                        Department {sortArrow('dept')} <HelpDot k="risk_summary.col.department" placement="bottom" />
                      </th>
                      <th colSpan={expertView ? 4 : 1} className={`${styles.th} ${styles.thGroup} ${styles.thGroupInh}`}>
                        Inherent impact<InfoTip term="inherentImpact" />
                      </th>
                      <th colSpan={expertView ? 4 : 1} className={`${styles.th} ${styles.thGroup} ${styles.thGroupRes}`}>
                        Current risk<InfoTip term="currentRisk" />
                      </th>
                      <th colSpan={expertView ? 4 : 1} className={`${styles.th} ${styles.thGroup} ${styles.thGroupTgt}`}>
                        Target risk<InfoTip term="targetRisk" />
                      </th>
                    </tr>
                    <tr>
                      {(expertView ? ['c','i','a','max'] : ['max']).map(dim => (
                        <th
                          key={`inh_${dim}`}
                          className={`${styles.th} ${styles.thScore} ${sortKey === `inh_${dim}` ? styles.thScoreActive : ''}`}
                          onClick={() => handleSort(`inh_${dim}`)}
                        >
                          {dim.toUpperCase()} {sortArrow(`inh_${dim}`)}
                          {dim === 'c' && <HelpDot k="col.confidentiality" placement="bottom" />}
                          {dim === 'i' && <HelpDot k="col.integrity" placement="bottom" />}
                          {dim === 'a' && <HelpDot k="col.availability" placement="bottom" />}
                          {dim === 'max' && <HelpDot k="risk_summary.col.inh_max" placement="bottom" />}
                        </th>
                      ))}
                      {(expertView ? ['c','i','a','max'] : ['max']).map(dim => (
                        <th
                          key={`res_${dim}`}
                          className={`${styles.th} ${styles.thScore} ${sortKey === `res_${dim}` ? styles.thScoreActive : ''}`}
                          onClick={() => handleSort(`res_${dim}`)}
                        >
                          {dim.toUpperCase()} {sortArrow(`res_${dim}`)}
                          {dim === 'c' && <HelpDot k="risk_summary.col.res_c" placement="bottom" />}
                          {dim === 'i' && <HelpDot k="risk_summary.col.res_i" placement="bottom" />}
                          {dim === 'a' && <HelpDot k="risk_summary.col.res_a" placement="bottom" />}
                          {dim === 'max' && <HelpDot k="risk_summary.col.res_max" placement="bottom" />}
                        </th>
                      ))}
                      {(expertView ? ['c','i','a','max'] : ['max']).map(dim => (
                        <th
                          key={`tgt_${dim}`}
                          className={`${styles.th} ${styles.thScore} ${styles.thScoreTgt} ${sortKey === `tgt_${dim}` ? styles.thScoreActive : ''}`}
                          onClick={() => handleSort(`tgt_${dim}`)}
                        >
                          {dim.toUpperCase()} {sortArrow(`tgt_${dim}`)}
                          {dim === 'c' && <HelpDot k="risk_summary.col.tgt_c" placement="bottom" />}
                          {dim === 'i' && <HelpDot k="risk_summary.col.tgt_i" placement="bottom" />}
                          {dim === 'a' && <HelpDot k="risk_summary.col.tgt_a" placement="bottom" />}
                          {dim === 'max' && <HelpDot k="risk_summary.col.tgt_max" placement="bottom" />}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayedRisks.map(risk => (
                      <RiskTableRow
                        key={risk.risk_id}
                        risk={risk}
                        expertView={expertView}
                        showStatus={!isCurrent}
                        isSelected={selectedId === risk.risk_id}
                        onToggle={() => toggleSelect(risk.risk_id)}
                        summaryRowRef={selectedId === risk.risk_id ? summaryRowRef : null}
                        detail={detailCache[risk.risk_id]}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {showCreate && (
        <RiskCreateModal
          onClose={() => setShowCreate(false)}
          onCreated={(id) => { setShowCreate(false); navigate(`/risks/${id}?panel=coverage`); }}
        />
      )}
    </Shell>
  );
}
