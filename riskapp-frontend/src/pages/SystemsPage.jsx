// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/SystemsPage.jsx
//
// The list of systems, at /systems. Search by name, filter by department (and
// the "Security systems" facet), sort by any column; clicking a row unfolds a
// summary card under it (SystemSummaryCard) that links to /systems/:id.
// "+ New System" opens the guided create page, /systems/new.
// Access: any signed-in user reaches the route; the API needs systems.read
//   to list. The New System button is shown by role (CAN_CREATE below), not
//   by capability. An IAO or IAM starts filtered to their own department.
// API: GET /systems (getSystems) for the list; GET /systems/:id (getSystem)
//   for each row the first time it is unfolded, to add its information
//   assets and top risk to the card.
// Address (query string) keys: ?q= (search), the department filter
//   (useUrlDepartmentScope), the sort (useUrlSortState) and the unfolded row
//   (useSelectedRow), so Back from a system returns to the same list.
// Built from: Shell, BackButton, AssignedPerson, CiaBadge, RatingChip,
//   SortableTh, HelpDot, ViewModeToggle (business view: one Impact column;
//   expert view: separate C, I, A columns), SystemSummaryCard,
//   DepartmentScopeFilter.

import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { getSystems, getSystem } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { AssignedPerson } from '../components/AssignedPerson';
import { BackButton } from '../components/BackButton';
import { CiaBadge } from '../components/CiaBadge';
import { RatingChip } from '../components/RatingChip';
import { SortableTh } from '../components/SortableTh';
import { HelpDot } from '../components/HelpDot';
import { ViewModeToggle } from '../components/ViewModeToggle';
import { SystemSummaryCard } from '../components/SystemSummaryCard';
import { byMaxRiskDescThenName } from '../utils/systemSort';
import { scoreLevel } from '../utils/riskColors';
import { maxCia } from '../utils/cia';
import { useViewMode } from '../hooks/useViewMode';
import { useTableSort } from '../hooks/useTableSort';
import { useSelectedRow } from '../hooks/useSelectedRow';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { useUrlState, useUrlSortState } from '../hooks/useUrlState';
import { DepartmentScopeFilter, useUrlDepartmentScope } from '../components/DepartmentScopeFilter';
import styles from './SystemsPage.module.css';

// Column key → value accessor, for interactive header sorting (see useTableSort).
const SYSTEM_ACCESSORS = {
  name:   (s) => s.name,
  dept:   (s) => s.department_name,
  iao:    (s) => s.owner_name,
  iam:    (s) => s.managed_by_name,
  c:      (s) => s.impact_c,
  i:      (s) => s.impact_i,
  a:      (s) => s.impact_a,
  impact: (s) => maxCia(s.impact_c, s.impact_i, s.impact_a),
  risk:   (s) => s.max_risk_score,
};

// CAN_CREATE: roles shown the New System button. It matches the roles that
// hold systems.write by default (riskapp/src/auth/capabilityDefaults.js), but
// is a fixed list, so it will not follow an admin's change to role
// permissions; the API is what decides.
// DEPT_SCOPED: roles whose list starts on their own department.
// RISK_CLASS: the colour class for each risk level's pill.
const CAN_CREATE  = new Set(['ciso', 'admin', 'risk_analyst', 'security_consultant', 'information_asset_manager']);
const DEPT_SCOPED = new Set(['information_asset_owner', 'information_asset_manager']);
const RISK_CLASS  = { critical: styles.riskCritical, high: styles.riskHigh, medium: styles.riskMedium, low: styles.riskLow };
// The Risk column: the system's highest risk level as a coloured pill, or a
// dash when it has no scored risk.
function RiskPill({ level }) {
  if (!level) return <span className={styles.riskNone}>—</span>;
  return <span className={`${styles.riskPill} ${RISK_CLASS[level] ?? ''}`}>{level}</span>;
}


// The page. State: `systems` (the list), `loading`, `error` (the API's
// message, shown in place of the table), `search` (the search box, mirrored
// into ?q=), `detailCache` (system id → GET /systems/:id reply, so a row
// unfolded twice is fetched once).
export function SystemsPage() {
  const { user }   = useAuth();
  const navigate   = useNavigate();
  const [systems, setSystems]   = useState([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState('');
  // Search, department and sort live in the address: Back from an item returns to the same list.
  // The box keeps its own value (a box bound to the address can drop keystrokes)
  // and copies it there as you type.
  const [q, setQ]           = useUrlState('q');
  const [search, setSearch] = useState(q);
  const [detailCache, setDetailCache] = useState({});

  const { selectedId, toggleSelect, summaryRowRef } = useSelectedRow(loading);
  const sortState = useUrlSortState();
  useScrollRestore(!loading);

  const viewMode = useViewMode();
  const isExpert = viewMode.isExpert;

  const canCreate   = CAN_CREATE.has(user?.role);
  const isDeptScoped = DEPT_SCOPED.has(user?.role);

  // Lazy-fetch detail (information assets, top risk) when a row is expanded.
  // Skipped when it is already cached. `cancelled` stops a slow reply from
  // writing after the page has gone. A failed fetch is ignored: the card then
  // shows only what the list row carries.
  useEffect(() => {
    if (!selectedId || detailCache[selectedId]) return;
    let cancelled = false;
    getSystem(selectedId)
      .then(d => {
        if (!cancelled) setDetailCache(prev => ({ ...prev, [selectedId]: d }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedId, detailCache]);

  useEffect(() => {
    // Creating a system is its own guided page now (/systems/new), so the list
    // no longer needs departments or people.
    getSystems()
      .then(setSystems)
      .catch(err => setError(err.response?.data?.error || 'Failed to load systems'))
      .finally(() => setLoading(false));
  }, []);

  // Shared with Assets / Services / Exceptions — see utils/departmentScope.
  // scopeCtl.filtered is the systems after the department filter and facet;
  // the search box is applied on top of it below.
  const scopeCtl = useUrlDepartmentScope({
    rows: systems,
    userDeptId: user?.department_id,
    defaultToOwnDept: isDeptScoped,
    // v155: the systems that exist to protect other systems.
    facets: [{ key: 'security', label: 'Security systems', test: (s) => s.is_security_system }],
  });

  const filtered = useMemo(
    () => scopeCtl.filtered.filter(s =>
      !search || s.name.toLowerCase().includes(search.toLowerCase())),
    [scopeCtl.filtered, search]);

  const { sorted, sortKey, sortDir, toggleSort, clearSort } =
    useTableSort(filtered, { accessors: SYSTEM_ACCESSORS, defaultCompare: byMaxRiskDescThenName, state: sortState });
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
            <h1 className={styles.title}>Systems <HelpDot k="systems.title" placement="bottom" /></h1>
            {!loading && (
              <span className={styles.subtitle}>
                {sorted.length} system{sorted.length !== 1 ? 's' : ''}
              </span>
            )}
          </div>
          {canCreate && (
            <button className={styles.btnPrimary} onClick={() => navigate('/systems/new')}>
              + New System
            </button>
          )}
        </div>

        <div className={styles.filterBar}>
          <input
            className={styles.searchInput}
            placeholder="Search systems…"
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
            ? <p className={styles.muted}>No systems found.</p>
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
                        : <SortableTh column="impact" {...sortProps} helpKey="col.impact">Impact</SortableTh>}
                      <SortableTh column="risk" {...sortProps} helpKey="systems.col.risk">Risk</SortableTh>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map(s => {
                      const isSelected = selectedId === s.id;
                      // How many columns the summary row spans. (The table has
                      // 8 columns in expert view and 6 in business view, so
                      // this is one more than needed; a wider span is harmless.)
                      const colCount   = 9 - (isExpert ? 0 : 2);
                      return (
                        <React.Fragment key={s.id}>
                          <tr
                            className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
                            onClick={() => toggleSelect(s.id)}
                          >
                            <td className={styles.nameCell}>
                              {s.name}
                              {s.is_shared && <span className={styles.sharedBadge}>shared</span>}
                              {s.is_security_system && <span className={styles.sharedBadge}>security system</span>}
                              {s.impact_changed_in_cycle && (
                                <span className={styles.changeWarn}>impact changed</span>
                              )}
                            </td>
                            <td className={styles.deptCell}>{s.department_name || '—'}</td>
                            <td className={styles.colOptional}><AssignedPerson name={s.owner_name} personDepartment={s.owner_department_name} ownerDepartment={s.department_name} /></td>
                            <td className={styles.colOptional}><AssignedPerson name={s.managed_by_name} personDepartment={s.manager_department_name} ownerDepartment={s.department_name} /></td>
                            {isExpert ? (
                              <>
                                <td><CiaBadge value={s.impact_c} /></td>
                                <td><CiaBadge value={s.impact_i} /></td>
                                <td><CiaBadge value={s.impact_a} /></td>
                              </>
                            ) : (
                              <td><RatingChip value={maxCia(s.impact_c, s.impact_i, s.impact_a)} scale="impact" variant="word" /></td>
                            )}
                            <td><RiskPill level={s.max_risk_score != null ? scoreLevel(s.max_risk_score) : null} /></td>
                          </tr>
                          {isSelected && (
                            <tr className={styles.summaryRow} ref={summaryRowRef}>
                              <td colSpan={colCount} className={styles.summaryCell}>
                                <SystemSummaryCard
                                  system={{ ...s, ...(detailCache[s.id] || {}) }}
                                  openHref={`/systems/${s.id}`}
                                  isExpert={isExpert}
                                />
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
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
