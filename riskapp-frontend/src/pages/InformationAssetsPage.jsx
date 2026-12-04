// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/InformationAssetsPage.jsx — the list of information assets (the
// information the organisation holds, rated for confidentiality, integrity and
// availability).
//
// URL: /assets. Query parameters (kept in the address so Back from an asset
// returns to the same list): q (name search), the department scope filter's
// parameter (see DepartmentScopeFilter) and the column sort (useUrlSortState).
//
// Who can see it: App.jsx only requires a signed-in user; the API (GET /assets,
// capability assets.read) decides which rows come back, and returns an error for
// roles without it, which is shown on the page. Information asset owners and
// managers start scoped to their own department (DEPT_SCOPED below).
// Who can add: the "+ New Asset" button shows for the roles in CAN_CREATE; the
// API's assets.write capability is the real check when the new asset is saved.
//
// API calls: getAssets() -> GET /assets.
// Built from: Shell, DepartmentScopeFilter, ViewModeToggle (business/expert
// columns), SortableTh, AssetSummaryCard (the summary row under a clicked row).
import { useState, useEffect, useMemo, Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAssets } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { AssignedPerson } from '../components/AssignedPerson';
import { BackButton } from '../components/BackButton';
import { CiaBadge } from '../components/CiaBadge';
import { RatingChip } from '../components/RatingChip';
import { ratingCompleteness } from '../utils/ratingCompleteness';
import { SortableTh } from '../components/SortableTh';
import { HelpDot } from '../components/HelpDot';
import { ViewModeToggle } from '../components/ViewModeToggle';
import { AssetSummaryCard } from '../components/AssetSummaryCard';
import { byMaxRiskThenMeanCiaThenName } from '../utils/assetSort';
import { scoreLevel } from '../utils/riskColors';
import { maxCia } from '../utils/cia';
import { useViewMode } from '../hooks/useViewMode';
import { useTableSort } from '../hooks/useTableSort';
import { useSelectedRow } from '../hooks/useSelectedRow';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { useUrlState, useUrlSortState } from '../hooks/useUrlState';
import { DepartmentScopeFilter, useUrlDepartmentScope } from '../components/DepartmentScopeFilter';
import styles from './InformationAssetsPage.module.css';

// Column key → value accessor, for interactive header sorting (see useTableSort).
const ASSET_ACCESSORS = {
  name:   (a) => a.name,
  dept:   (a) => a.department_name,
  iao:    (a) => a.owner_name,
  iam:    (a) => a.managed_by_name,
  c:      (a) => a.confidentiality,
  i:      (a) => a.integrity,
  a:      (a) => a.availability,
  impact: (a) => maxCia(a.confidentiality, a.integrity, a.availability),
  risk:   (a) => a.max_risk_score,
};

// Risk level word (critical/high/medium/low, from scoreLevel) -> CSS class for its colour.
const RISK_CLASS = { critical: styles.riskCritical, high: styles.riskHigh, medium: styles.riskMedium, low: styles.riskLow };
// A coloured pill showing the asset's highest risk level; a dash when no risk
// is scored against it yet. Props: level (a RISK_CLASS key, or null).
function RiskPill({ level }) {
  if (!level) return <span className={styles.riskNone}>—</span>;
  return <span className={`${styles.riskPill} ${RISK_CLASS[level] ?? ''}`}>{level}</span>;
}

// Roles shown the "+ New Asset" button. This is a role list, not a capability
// check; the API's assets.write capability decides whether the save succeeds.
// DEPT_SCOPED roles see their own department by default (they can widen it).
const CAN_CREATE  = new Set(['ciso', 'admin', 'security_consultant', 'information_asset_manager']);
const DEPT_SCOPED = new Set(['information_asset_owner', 'information_asset_manager']);

/**
 * The page itself. No props.
 * State: the loaded assets, loading/error flags, and the search text (q in the
 * address, mirrored in `search`). Selection (the open summary row), sort and
 * scroll position come from shared hooks so they survive Back.
 */
export function InformationAssetsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [assets, setAssets]           = useState([]);
  const [loading, setLoading]         = useState(true);
  const [error, setError]             = useState('');
  // Search, department and sort live in the address: Back from an item returns to the same list.
  // The box keeps its own value (a box bound to the address can drop keystrokes)
  // and copies it there as you type.
  const [q, setQ]           = useUrlState('q');
  const [search, setSearch] = useState(q);

  const { selectedId, toggleSelect, summaryRowRef } = useSelectedRow(loading);
  const sortState = useUrlSortState();
  useScrollRestore(!loading);

  // Business mode shows one Impact column; expert mode shows C, I and A separately.
  const viewMode = useViewMode();
  const isExpert = viewMode.isExpert;

  const canCreate   = CAN_CREATE.has(user?.role);
  const isDeptScoped = DEPT_SCOPED.has(user?.role);

  // Load every asset the API lets this user see, once. canCreate in the list
  // only re-runs it if the signed-in role changes. A failure shows the API's
  // message (or a fallback) above the table.
  useEffect(() => {
    getAssets()
      .then(setAssets)
      .catch(err => setError(err.response?.data?.error || 'Failed to load assets'))
      .finally(() => setLoading(false));
  }, [canCreate]);

  // Department scoping is shared with Systems / Services / Exceptions; only the
  // free-text search is page-local, so it composes on top of the scoped rows.
  const scopeCtl = useUrlDepartmentScope({
    rows: assets,
    userDeptId: user?.department_id,
    defaultToOwnDept: isDeptScoped,
  });

  const filtered = useMemo(
    () => scopeCtl.filtered.filter(a =>
      !search || a.name.toLowerCase().includes(search.toLowerCase())),
    [scopeCtl.filtered, search]);

  const { sorted, sortKey, sortDir, toggleSort, clearSort } =
    useTableSort(filtered, { accessors: ASSET_ACCESSORS, defaultCompare: byMaxRiskThenMeanCiaThenName, state: sortState });
  const sortProps = { sortKey, sortDir, onSort: toggleSort };

  // C/I/A columns are hidden in business mode — drop such a sort back to default.
  useEffect(() => {
    if (!isExpert && ['c', 'i', 'a'].includes(sortKey)) clearSort();
  }, [isExpert, sortKey, clearSort]);

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            {/* data-tour: the tour's "your information asset register" step points here (tour/steps.js). */}
            <h1 className={styles.title} data-tour="asset-register">Information Assets <HelpDot k="information_assets.title" placement="bottom" /></h1>
            {!loading && (
              <span className={styles.subtitle}>
                {sorted.length} asset{sorted.length !== 1 ? 's' : ''}
              </span>
            )}
          </div>
          {canCreate && (
            <button className={styles.btnPrimary} onClick={() => navigate('/assets/new')}>
              + New Asset
            </button>
          )}
        </div>

        <div className={styles.filterBar}>
          <input
            className={styles.searchInput}
            placeholder="Search assets…"
            value={search}
            onChange={e => { setSearch(e.target.value); setQ(e.target.value); }}
          />
          <div className={styles.filters}>
            <DepartmentScopeFilter {...scopeCtl} />
          </div>
          <div className={styles.viewModeSlot}>
            <ViewModeToggle {...viewMode} />
          </div>
        </div>

        {loading && <p className={styles.muted}>Loading…</p>}
        {error   && <p className={styles.errorMsg}>{error}</p>}

        {!loading && !error && (
          sorted.length === 0
            ? <p className={styles.muted}>No assets found.</p>
            : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <SortableTh column="name" {...sortProps} helpKey="col.name">Name</SortableTh>
                      <SortableTh column="dept" {...sortProps} helpKey="col.department">Department</SortableTh>
                      <SortableTh column="iao" className={styles.colOptional} {...sortProps} helpKey="architecture.col.owner_iao">Owner (IAO)</SortableTh>
                      <SortableTh column="iam" className={styles.colOptional} {...sortProps} helpKey="architecture.col.manager_iam">Manager (IAM)</SortableTh>
                      {isExpert
                        ? <>
                            <SortableTh column="c" {...sortProps} helpKey="col.confidentiality">C</SortableTh>
                            <SortableTh column="i" {...sortProps} helpKey="col.integrity">I</SortableTh>
                            <SortableTh column="a" {...sortProps} helpKey="col.availability">A</SortableTh>
                          </>
                        : <SortableTh column="impact" {...sortProps} helpKey="assets.col.impact">Impact</SortableTh>}
                      <SortableTh column="risk" {...sortProps} helpKey="assets.col.risk">Risk</SortableTh>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map(a => {
                      const isSelected = selectedId === a.id;
                      // colSpan for the summary row, so it stretches across the table.
                      const colCount   = 9 - (isExpert ? 0 : 2);
                      return (
                        <Fragment key={a.id}>
                          <tr
                            className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
                            onClick={() => toggleSelect(a.id)}
                          >
                            <td className={styles.nameCell}>
                              {a.name}
                              {a.is_shared && <span className={styles.sharedTag}>shared</span>}
                              {/* An asset missing a mandatory impact table must not read
                                  as simply "rated": its CIA is a MAX over whatever was
                                  rated, so the omission can only understate it, and that
                                  understatement carries into every risk on its systems. */}
                              {(() => {
                                const rc = ratingCompleteness(a);
                                return rc.short
                                  ? <span className={styles.incompleteTag} title={rc.label}>{rc.short}</span>
                                  : null;
                              })()}
                            </td>
                            <td className={styles.deptCell}>{a.department_name || '—'}</td>
                            <td className={styles.colOptional}><AssignedPerson name={a.owner_name} personDepartment={a.owner_department_name} ownerDepartment={a.department_name} /></td>
                            <td className={styles.colOptional}><AssignedPerson name={a.managed_by_name} personDepartment={a.manager_department_name} ownerDepartment={a.department_name} /></td>
                            {isExpert ? (
                              <>
                                <td><CiaBadge value={a.confidentiality} /></td>
                                <td><CiaBadge value={a.integrity} /></td>
                                <td><CiaBadge value={a.availability} /></td>
                              </>
                            ) : (
                              <td><RatingChip value={maxCia(a.confidentiality, a.integrity, a.availability)} scale="impact" variant="word" /></td>
                            )}
                            <td><RiskPill level={a.max_risk_score != null ? scoreLevel(a.max_risk_score) : null} /></td>
                          </tr>
                          {isSelected && (
                            <tr className={styles.summaryRow} ref={summaryRowRef}>
                              <td colSpan={colCount} className={styles.summaryCell}>
                                <AssetSummaryCard
                                  asset={a}
                                  openHref={`/assets/${a.id}`}
                                  isExpert={isExpert}
                                />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
        )}

      </div>
    </Shell>
  );
}
