// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/DecisionsQuestionPage.jsx — "Risks awaiting decision", a question page.
// URL: /reporting/decisions[?by=who|department|expiring][&stage=validate|correct|treat|agree][&dept=<id>]
// Who: the route is open to any signed-in user (App.jsx); the page itself shows
// a CapabilityGate unless the reader has reports.read or reports.department.
// Read-only. The API is the real authority on scope: GET /reports/decisions
// gives an organisation-scope reports.read reader every department (and lets
// them pick one); an IAO or IAM always gets their own department.
// API: getDecisionsOwed (GET /reports/decisions[?department_id=]);
// getDepartments (GET /departments) only to fill the department picker.
// Built from: Shell, BackButton, HelpDot, CapabilityGate, CompletenessRing,
// DecisionsQuestion (the tables for each tab).
import { useState, useEffect } from 'react';
import { getDecisionsOwed, getDepartments } from '../api';
import { useAuth } from '../context/AuthContext';
import { useUrlState } from '../hooks/useUrlState';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { CapabilityGate } from '../components/CapabilityGate';
import { CompletenessRing } from '../components/CompletenessRing';
import { DecisionsQuestion } from '../components/DecisionsQuestion';
import styles from './BoardSummaryPage.module.css';
import own from './CoverageQuestionPage.module.css';

// Awaiting decision (was "Decisions owed" until the tester's review,
// 2026-11-16): the question page behind the board's "is every risk scoring
// 12 or higher answered?", the SIRO's decisions and the CISO's agreement
// (docs/insights-drilldown.md step 3). Who owes each decision and how long it
// has waited; which departments have most waiting; which acceptances run out.
// The scope follows the reader; the view lives in the address.

// What each stage is waiting for, as a button says it.
const STAGE_LABEL = {
  validate: 'Awaiting validation',
  correct: 'Returned to the analyst',
  treat: 'Awaiting a treatment decision',
  agree: 'Awaiting agreement',
};

// The tabs: [value kept in ?by=, label on the button].
const TABS = [
  ['who', 'Who must decide'],
  ['department', 'By department'],
  ['expiring', 'Exceptions expired or running out'],
];

// The page. No props. Keeps the API's answer (null while loading), an error
// message, and the department list for the picker.
export function DecisionsQuestionPage() {
  const { hasCapability } = useAuth();
  // Either capability will do: the API works out what scope each one gives.
  const allowed = hasCapability('reports.read') || hasCapability('reports.department');
  // Address parameters: ?by= the tab; ?stage= one step of the "Who must decide"
  // tab (a key of STAGE_LABEL, '' = all); ?dept= a department id ('' = every one).
  const [by, setBy] = useUrlState('by', 'who');
  const [stage, setStage] = useUrlState('stage', '');
  const [dept, setDept] = useUrlState('dept', '');
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState(null);
  const [departments, setDepartments] = useState([]);
  // A hand-typed or stale ?by= value falls back to the first tab.
  const tab = TABS.some(([k]) => k === by) ? by : 'who';

  useEffect(() => {
    // Re-fetch only when the department changes: tab and stage are applied in the
    // browser by DecisionsQuestion, from the same answer. Clearing the old answer
    // first shows "Working it out…" rather than stale figures. The API's own error
    // text is shown in the banner when it sends one.
    if (!allowed) return;
    setAnswer(null); setError(null);
    getDecisionsOwed(dept || null).then(setAnswer).catch((err) => setError(err.response?.data?.error || 'The answer could not be produced.'));
  }, [allowed, dept]);
  useEffect(() => {
    // Load the department list once, and only if the API says this reader may
    // choose a department. A failure is ignored: the picker then offers only
    // "Every department". getDepartments may return a bare array or
    // { departments }, hence the fallback.
    if (answer?.can_choose && !departments.length) getDepartments().then((list) => setDepartments(list.departments || list)).catch(() => {});
  }, [answer, departments.length]);

  if (!allowed) return <Shell><CapabilityGate capability="reports.read" feature="see the risks awaiting decision" /></Shell>;
  // The chosen department's name for the description line, once the list has loaded.
  const deptName = dept && departments.find((d) => d.id === dept)?.name;
  // The action threshold score (from the risk appetite): only risks at or above
  // it are counted. Undefined until the answer arrives, hence the wording
  // fallback in the description.
  const action = answer?.thresholds.action;

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Risks awaiting decision <HelpDot k="decisions.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              Risks scoring {action ?? 'at or above the action threshold'}{action ? ' or higher' : ''} that still need a decision: who must take the next step, and how long it has waited.
              {answer && <> {answer.department_id ? `${deptName || 'One department'}’s risks.` : 'Every department’s risks.'}</>}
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
              <CompletenessRing size={88} complete={answer.answered} partial={0} missing={answer.owed.length}
                labels={{ complete: 'agreed by the business', partial: '', missing: 'awaiting decision' }}
                of={`risks scoring ${action} or higher`} />
              <div className={own.controls}>
                <div className={own.tabs} role="tablist" aria-label="Answer by">
                  {TABS.map(([k, label]) => (
                    <button key={k} type="button" role="tab" aria-selected={tab === k}
                      className={tab === k ? own.on : own.off} onClick={() => setBy(k)}>{label}</button>
                  ))}
                </div>
                {tab === 'who' && (
                  <div className={own.tabs} role="group" aria-label="The step waiting">
                    <button type="button" aria-pressed={!stage} className={!stage ? own.on : own.off} onClick={() => setStage('')}>All awaiting decision ({answer.owed.length})</button>
                    {/* One button per stage that has risks waiting; empty stages are hidden. */}
                    {answer.by_stage.filter((s) => s.count).map((s) => (
                      <button key={s.stage} type="button" aria-pressed={stage === s.stage} className={stage === s.stage ? own.on : own.off}
                        onClick={() => setStage(s.stage)}>{STAGE_LABEL[s.stage]} ({s.count})</button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <DecisionsQuestion data={answer} by={tab} stage={stage} deptLink={(id) => `/reporting/decisions?dept=${id}`} />
          </section>
        )}
      </div>
    </Shell>
  );
}
