// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { useState, useEffect } from 'react';
import { getDepartments } from '../api';
import { useAuth } from '../context/AuthContext';
import { useUrlState } from '../hooks/useUrlState';
import { Shell } from './Shell';
import { BackButton } from './BackButton';
import { HelpDot } from './HelpDot';
import { CapabilityGate } from './CapabilityGate';
import styles from '../pages/BoardSummaryPage.module.css';
import own from '../pages/CoverageQuestionPage.module.css';

// The frame of a question page (docs/insights-drilldown.md step 3): title,
// what it answers, the department picker for a reader who may choose (the API
// says so with `can_choose`), loading and errors. The page supplies `load`
// (department id or null → the answer) and renders the answer as children.
// `byDepartment` false for a question that is organisation-wide only.
// `reload` lists anything else in the address the answer depends on. `title`
// may be a function of the answer (null while loading).
//
// Used by pages/QuestionPages.jsx (the quality, standard, work and changes
// question pages). API: whatever `load` calls, plus getDepartments()
// (GET /departments) once the answer says the reader may choose.
// Props: title, helpKey, intro, feature (words for the permission warning),
// load, byDepartment, reload, children (a function: answer → content).
// The department picked is kept in the address as ?dept= (useUrlState), so
// Back returns to the same answer.

export function QuestionPage({ title, helpKey, intro, feature, load, byDepartment = true, reload = [], children }) {
  const { hasCapability } = useAuth();
  // reports.read sees the organisation; reports.department (IAO/IAM) only
  // their own department, so it is enough only for a per-department question.
  const allowed = hasCapability('reports.read') || (byDepartment && hasCapability('reports.department'));
  const [dept, setDept] = useUrlState('dept', '');
  const [answer, setAnswer] = useState(null);  // the API's answer, null while loading
  const [error, setError] = useState(null);
  const [departments, setDepartments] = useState([]);

  // Fetch the answer whenever the department or anything in `reload` changes.
  // Clearing it first shows "Working it out…" rather than the old answer.
  useEffect(() => {
    if (!allowed) return;
    setAnswer(null); setError(null);
    load(byDepartment ? dept || null : null).then(setAnswer)
      .catch((err) => setError(err.response?.data?.error || 'The answer could not be produced.'));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the address changes, not when `load` is re-created
  }, [allowed, dept, ...reload]);
  // The department list is needed only for the picker, so it is fetched only
  // when the API says this reader may choose (admin, CISO, SIRO).
  useEffect(() => {
    if (answer?.can_choose && !departments.length) getDepartments().then((d) => setDepartments(d.departments || d)).catch(() => {});
  }, [answer, departments.length]);

  if (!allowed) return <Shell><CapabilityGate capability="reports.read" feature={feature} /></Shell>;
  // The chosen department's name for the intro line; empty until the list loads.
  const deptName = dept && departments.find((d) => d.id === dept)?.name;

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>{typeof title === 'function' ? title(answer) : title} <HelpDot k={helpKey} placement="bottom" /></h1>
            <p className={styles.desc}>
              {intro}
              {answer && byDepartment && (answer.department_id ? <> {deptName || 'One department'}&rsquo;s.</> : <> Every department.</>)}
            </p>
          </div>
          {answer?.can_choose && byDepartment && (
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
        {answer && <section className={styles.panel}>{children(answer)}</section>}
      </div>
    </Shell>
  );
}

// The page's tabs, kept in the address as ?by=. The page owns the value;
// tabs: [[key, label], ...].
export function QuestionTabs({ tabs, value, onChange }) {
  return (
    <div className={own.tabs} role="tablist" aria-label="Answer by">
      {tabs.map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k}
          className={value === k ? own.on : own.off} onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  );
}
