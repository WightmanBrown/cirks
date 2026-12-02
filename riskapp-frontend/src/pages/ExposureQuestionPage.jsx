// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/ExposureQuestionPage.jsx — "Where the risk sits", a question page.
// URL: /reporting/exposure[?by=department|system|threat|risks][&dept=<id>]
//      [&cell=<impact>,<likelihood>][&min=<score>][&only=decided_not_delivered]
// Who: the route is open to any signed-in user (App.jsx); the page itself shows
// a CapabilityGate unless the reader has reports.read or reports.department.
// Read-only. The API is the real authority on scope: GET /reports/exposure
// gives an organisation-scope reports.read reader every department (and lets
// them pick one); an IAO or IAM always gets their own department. It also
// rejects a bad cell, min or only value with a 400, shown as the error banner.
// API: getExposure (GET /reports/exposure); getDepartments (GET /departments)
// only to fill the department picker.
// Built from: Shell, BackButton, HelpDot, CapabilityGate, RiskGrid (the clickable
// heat map), ExposureQuestion (the tables for each tab).
import { useState, useEffect } from 'react';
import { getExposure, getDepartments } from '../api';
import { useAuth } from '../context/AuthContext';
import { useUrlState } from '../hooks/useUrlState';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { CapabilityGate } from '../components/CapabilityGate';
import { RiskGrid } from '../components/RiskGrid';
import { ExposureQuestion } from '../components/ExposureQuestion';
import styles from './BoardSummaryPage.module.css';
import own from './CoverageQuestionPage.module.css';

// Where the risk sits: the question page behind the board's heat maps and the
// SIRO's exposure (docs/insights-drilldown.md step 3). Which departments carry
// the most, which systems concentrate it, which threats recur, which risks sit
// in a square. Choosing a square narrows to it; the scope follows the reader
// (an IAO or IAM sees their own department). Everything lives in the address.

// The tabs: [value kept in ?by=, label on the button].
const TABS = [
  ['department', 'By department'],
  ['system', 'By system'],
  ['threat', 'By threat'],
  ['risks', 'The risks'],
];

// The page. No props. Keeps the API's answer (null while loading), an error
// message, and the department list for the picker; everything the reader
// chooses is in the address.
export function ExposureQuestionPage() {
  const { hasCapability } = useAuth();
  // Either capability will do: the API works out what scope each one gives.
  const allowed = hasCapability('reports.read') || hasCapability('reports.department');
  // Address parameters: ?by= the tab; ?dept= a department id ('' = every one);
  // ?cell= a heat-map square as "impact,likelihood"; ?min= a minimum score (the
  // toggle below sets it to the action threshold); ?only=decided_not_delivered
  // narrows to risks with a treatment decided but no security action. There is
  // no control here to set ?only= — it arrives on links from other reports, and
  // can only be cleared here.
  const [by, setBy] = useUrlState('by', 'department');
  const [dept, setDept] = useUrlState('dept', '');
  const [cell, setCell] = useUrlState('cell', '');
  const [min, setMin] = useUrlState('min', '');
  const [only, setOnly] = useUrlState('only', '');
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState(null);
  const [departments, setDepartments] = useState([]);
  // A hand-typed or stale ?by= value falls back to the first tab.
  const tab = TABS.some(([k]) => k === by) ? by : 'department';
  // ?cell= split into impact (ci) and likelihood (cl). An empty or malformed
  // value gives NaN or 0, so no square is selected.
  const [ci, cl] = cell.split(',').map(Number);
  const square = ci && cl ? { impact: ci, likelihood: cl } : null;

  useEffect(() => {
    // Re-fetch whenever any filter that the API applies changes (the tab is not one:
    // every tab is drawn from the same answer). Clearing the old answer first shows
    // "Working it out…" rather than stale figures. The API's own error text (for
    // example a 400 for a bad ?cell=) is shown in the banner.
    if (!allowed) return;
    setAnswer(null); setError(null);
    getExposure({ departmentId: dept || null, cell: cell || null, min: min || null, only: only || null }).then(setAnswer)
      .catch((err) => setError(err.response?.data?.error || 'The answer could not be produced.'));
  }, [allowed, dept, cell, min, only]);
  useEffect(() => {
    // Load the department list once, and only if the API says this reader may
    // choose a department. A failure is ignored: the picker then offers only
    // "Every department". getDepartments may return a bare array or
    // { departments }, hence the fallback.
    if (answer?.can_choose && !departments.length) getDepartments().then((list) => setDepartments(list.departments || list)).catch(() => {});
  }, [answer, departments.length]);

  if (!allowed) return <Shell><CapabilityGate capability="reports.read" feature="see where the risk sits" /></Shell>;
  // The chosen department's name for the description line, once the list has loaded.
  const deptName = dept && departments.find((d) => d.id === dept)?.name;
  // The action threshold score (from the risk appetite), used by the
  // "Only scoring … or higher" toggle and the summary line.
  const action = answer?.thresholds.action;

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Where the risk sits <HelpDot k="exposure.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              Which departments, systems and threats carry the most risk, and what committed work will move.
              {answer && <> {answer.department_id ? `${deptName || 'One department'}’s risks` : 'Every department’s risks'}
                {square ? `, in the square impact ${square.impact} × likelihood ${square.likelihood}` : ''}
                {min ? `, scoring ${min} or higher` : ''}
                {only ? ', with a treatment decided but no security action' : ''}: {answer.total}.</>}
            </p>
          </div>
          {answer?.can_choose && (
            <label className={own.picker}>
              <span>Department</span>
              <select value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="">Every department</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          )}
        </div>
        {error && <div className={styles.error} role="alert">{error}</div>}
        {!answer && !error && <p className={styles.note}>Working it out…</p>}
        {answer && (
          <section className={styles.panel}>
            <div className={own.top}>
              {/* answer.grid is [impact-1][likelihood-1] → number of risks. Clicking the
                  selected square again clears it. RiskGrid calls onCellClick with
                  (likelihood, impact), the other way round from countAt. */}
              <RiskGrid size="small" label="Choose a square to narrow to it" helpKey="exposure.grid"
                countAt={(i, p) => answer.grid[i - 1][p - 1]} selected={square}
                onCellClick={(p, i) => setCell(square && square.impact === i && square.likelihood === p ? '' : `${i},${p}`)} />
              <div className={own.controls}>
                <div className={own.tabs} role="tablist" aria-label="Answer by">
                  {TABS.map(([k, label]) => (
                    <button key={k} type="button" role="tab" aria-selected={tab === k}
                      className={tab === k ? own.on : own.off} onClick={() => setBy(k)}>{label}</button>
                  ))}
                </div>
                <div className={own.tabs}>
                  <button type="button" aria-pressed={!!min} className={min ? own.on : own.off}
                    onClick={() => setMin(min ? '' : String(action))}>Only scoring {action} or higher</button>
                  {square && <button type="button" className={own.off} onClick={() => setCell('')}>Clear the square</button>}
                  {only && <button type="button" className={own.on} aria-pressed onClick={() => setOnly('')}>Treatment decided, no security action ✕</button>}
                </div>
                <p className={styles.note}>
                  {answer.at_or_above_action} of {answer.total} score {action} or higher; committed work lowers {answer.with_target}.
                </p>
              </div>
            </div>
            {/* A department's row links to this page again, by system, narrowed to it,
                keeping the minimum-score filter. */}
            <ExposureQuestion data={answer} by={tab} deptLink={(id) => `/reporting/exposure?by=system&dept=${id}${min ? `&min=${min}` : ''}`} />
          </section>
        )}
      </div>
    </Shell>
  );
}
