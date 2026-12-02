// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/CoverageQuestionPage.jsx — "Control coverage on systems", a question page.
// URL: /reporting/coverage[?by=objective|system|department|degraded][&dept=<department id>]
// Who: the route is open to any signed-in user (App.jsx); the page itself shows
// a CapabilityGate unless the reader has reports.read or reports.department.
// Read-only — nothing is edited here. The API is the real authority: GET
// /reports/coverage decides the scope (a reports.read reader with organisation
// scope sees every department and may pick one; an IAO or IAM with only
// reports.department always gets their own department, whatever ?dept= says).
// API: getCoverage (GET /reports/coverage[?department_id=]); getDepartments
// (GET /departments) only to fill the department picker.
// Built from: Shell, BackButton, HelpDot, CapabilityGate, CompletenessRing (the
// ring), CoverageQuestion (the tables for each tab). Styles are borrowed from
// BoardSummaryPage.module.css plus this page's own module.
import { useState, useEffect } from 'react';
import { getCoverage, getDepartments } from '../api';
import { useAuth } from '../context/AuthContext';
import { useUrlState } from '../hooks/useUrlState';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { CapabilityGate } from '../components/CapabilityGate';
import { CompletenessRing } from '../components/CompletenessRing';
import { CoverageQuestion } from '../components/CoverageQuestion';
import styles from './BoardSummaryPage.module.css';
import own from './CoverageQuestionPage.module.css';

// Control coverage on systems: the question page behind the board's ring
// (docs/insights-drilldown.md step 3). Which objectives, systems and
// departments are best and worst covered, and which degraded controls to fix
// first. The reader's scope decides what is counted (an IAO or IAM sees their
// own department); the tab and any department chosen live in the address, so
// Back returns to the same view.

// The tabs: [value kept in ?by=, label on the button]. CoverageQuestion draws a
// different table for each value.
const TABS = [
  ['objective', 'By control objective'],
  ['system', 'By system'],
  ['department', 'By department'],
  ['degraded', 'Degraded'],
];

// The page. No props. Keeps the API's answer (null while loading, which shows
// "Working it out…"), an error message, and the department list for the picker.
export function CoverageQuestionPage() {
  const { hasCapability } = useAuth();
  // Either capability will do: the API works out what scope each one gives.
  const allowed = hasCapability('reports.read') || hasCapability('reports.department');
  // ?by= is the chosen tab and ?dept= the chosen department id ('' = every
  // department). Both live in the address so Back and bookmarks keep the view.
  const [by, setBy] = useUrlState('by', 'objective');
  const [dept, setDept] = useUrlState('dept', '');
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState(null);
  const [departments, setDepartments] = useState([]);
  // A hand-typed or stale ?by= value falls back to the first tab.
  const tab = TABS.some(([k]) => k === by) ? by : 'objective';

  useEffect(() => {
    // Re-fetch whenever the department changes (the tab does not need a new fetch:
    // every tab is drawn from the same answer). Clearing the old answer first shows
    // "Working it out…" rather than the previous department's figures. The API's
    // own error text is shown in the banner when it sends one.
    if (!allowed) return;
    setAnswer(null); setError(null);
    getCoverage(dept || null).then(setAnswer).catch((err) => setError(err.response?.data?.error || 'The answer could not be produced.'));
  }, [allowed, dept]);
  useEffect(() => {
    // Load the department list once, and only if the API says this reader may
    // choose a department. A failure is ignored: the picker then offers only
    // "Every department". getDepartments may return a bare array or
    // { departments }, hence the fallback.
    if (answer?.can_choose && !departments.length) getDepartments().then((list) => setDepartments(list.departments || list)).catch(() => {});
  }, [answer, departments.length]);

  if (!allowed) return <Shell><CapabilityGate capability="reports.read" feature="see control coverage on systems" /></Shell>;
  // The chosen department's name for the description line, once the list has
  // loaded (until then it says "one department").
  const deptName = dept && departments.find((d) => d.id === dept)?.name;

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Control coverage on systems <HelpDot k="coverage.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              Which control objectives are in place on the systems that need them, and where they are not.
              {answer && (answer.department_id ? <> Counting {deptName || 'one department'}&rsquo;s systems.</> : <> Counting every system.</>)}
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
              <CompletenessRing size={88}
                complete={answer.totals.operational} partial={answer.totals.degraded} missing={answer.totals.missing}
                labels={{ complete: 'in place', partial: 'degraded', missing: 'not in place' }} of="control objectives on systems" />
              <div className={own.tabs} role="tablist" aria-label="Answer by">
                {TABS.map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k}
                    className={tab === k ? own.on : own.off} onClick={() => setBy(k)}>{label}</button>
                ))}
              </div>
            </div>
            {/* A department's row links to this page again, by system, narrowed to it. */}
            <CoverageQuestion data={answer} by={tab} deptLink={(id) => `/reporting/coverage?by=system&dept=${id}`} />
          </section>
        )}
      </div>
    </Shell>
  );
}
