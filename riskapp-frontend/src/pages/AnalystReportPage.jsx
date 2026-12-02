// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/AnalystReportPage.jsx — "My work", the risk analyst's report: what to
// do next, the actions built, the quality and record of the work, where
// control changes help most, and which departments to work with.
//
// URL: /reporting/analyst. App.jsx only requires a signed-in user; the page
// shows a CapabilityGate notice unless the user has risks.write, which is
// also what GET /reports/analyst checks. A risk analyst always gets their own
// work; the CISO and admin get the whole team by default and a "Whose work"
// picker (the API says so with who.can_choose). Read-only.
//
// API: getAnalystReport(pick) → GET /reports/analyst, with ?analyst=<user id>
// for one analyst; 'team' sends no parameter. The response carries who,
// headline, work, actions, quality, record, benefit, relationships,
// thresholds, findings and generated_at.
//
// Built from Shell, BackButton, HelpDot, CapabilityGate and CompletenessRing,
// plus the local Panel, Tile, Score and one component per panel below. Layout
// classes are borrowed from the Board, CISO and Department reports.
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getAnalystReport } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { CapabilityGate } from '../components/CapabilityGate';
import { CompletenessRing } from '../components/CompletenessRing';
import { scoreLevel } from '../utils/riskColors';
import styles from './BoardSummaryPage.module.css';
import rep from './CisoReportPage.module.css';
import own from './DepartmentReportPage.module.css';

// The Risk Analyst's report — My work (docs/reporting-analyst.md): what to work
// on next (R1), my security actions (R2), the quality of what I created (R3), my
// record (R7), where control changes bring the greatest benefit (R6, the CISO's
// ranking), and where to build relationships (R8). Where unknown risk hides (R5)
// is its own page, shared with the CISO. The CISO and admin see the team or one
// analyst.

// plural(3, 'risk') → '3 risks'; pass `many` for irregular plurals.
const plural = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
// A date as '3 Dec 2026'.
const day = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// A titled report panel with its ⓘ. Props: title, helpKey, children.
function Panel({ title, helpKey, children }) {
  return (
    <section className={styles.panel}>
      <h2 className={styles.panelTitle}>{title} <HelpDot k={helpKey} placement="bottom" /></h2>
      {children}
    </section>
  );
}

// A headline number: "value [of N]", a label and an optional line of detail.
function Tile({ value, of, label, detail }) {
  return (
    <div className={styles.tile}>
      <span className={styles.tileValue}>{value}{of != null && <span className={styles.tileOf}> of {of}</span>}</span>
      <span className={styles.tileLabel}>{label}</span>
      {detail && <span className={styles.tileDelta}>{detail}</span>}
    </div>
  );
}

// A risk score chip coloured by its band; nothing when there is no score.
function Score({ value }) {
  if (value == null) return null;
  return <span className={`${rep.score} ${rep[`band_${scoreLevel(value)}`]}`}>{value}</span>;
}

// R1 — what to work on next. report.work is a list of groups (returned,
// awaiting validation, past review, unjudged…); empty groups are hidden. The
// API sends at most a few rows per group, so "and N more" covers the rest.
function Work({ report }) {
  const groups = report.work.filter((group) => group.count > 0);
  return (
    <Panel title="What to work on next" helpKey="analyst.work">
      {groups.length === 0 ? <p className={styles.note}>Nothing waiting on this work: every risk is validated, in date and judged.</p> : groups.map((group) => (
        <div key={group.key} className={own.group}>
          <h3 className={own.groupTitle}>{group.label} ({group.count})</h3>
          <ul className={own.list}>
            {/* Not every row is a risk, so the index stands in for a missing risk_id. */}
            {group.rows.map((row, i) => (
              <li key={row.risk_id || i}>
                {row.link ? <Link to={row.link}>{row.label}</Link> : row.label} <Score value={row.score} />{' '}
                <span className={styles.note}>— {row.why}</span>
                {row.overdue && <> <span className={`${rep.state} ${rep.bad}`}>overdue</span></>}
              </li>
            ))}
          </ul>
          {group.count > group.rows.length && <p className={styles.note}>and {group.count - group.rows.length} more.</p>}
        </div>
      ))}
      {report.findings.total > 0 && (
        <p className={styles.note}>
          Also {plural(report.findings.total, 'assurance finding')} open across the organisation, which analysts can act on: <Link to="/findings">Assurance findings</Link>.
        </p>
      )}
    </Panel>
  );
}

// R2 — the security actions built from this work: a summary line, then the
// open ones. "Done" means closed with a completion date; an action closed
// without one (e.g. withdrawn) is in neither count.
function Actions({ report }) {
  const open = report.actions.filter((a) => a.open);
  const done = report.actions.filter((a) => !a.open && a.completed_at);
  return (
    <Panel title="Security actions built" helpKey="analyst.actions">
      {report.actions.length === 0 ? <p className={styles.note}>No security action has been built from this work yet.</p> : <>
        <p className={styles.note}>
          {plural(report.actions.length, 'action')} built: {open.length} open{open.filter((a) => a.overdue).length ? `, ${open.filter((a) => a.overdue).length} overdue` : ''}, {done.length} completed
          {done.length > 0 && <>, taking {done.reduce((n, a) => n + a.points_removed, 0)} points off risk scores</>}.
        </p>
        <ul className={own.list}>
          {open.map((a) => (
            <li key={a.id}>
              <strong>{a.title}</strong>{' '}
              <span className={styles.note}>
                {a.status === 'proposed' ? 'awaiting acceptance' : a.status.replace('_', ' ')}, {a.items_done} of {a.items} items done
                {a.target_date && <>, target {day(a.target_date)}</>}
              </span>
              {a.overdue && <> <span className={`${rep.state} ${rep.bad}`}>overdue</span></>}
              {a.risks.length > 0 && <div className={styles.note}>Lowers {a.risks.map((risk) => `${risk.system_name} — ${risk.threat_name} (${risk.score})`).join('; ')}</div>}
            </li>
          ))}
        </ul>
      </>}
    </Panel>
  );
}

// R3 — the quality of the risks created: complete (every objective judged),
// accepted by the CISO first time, in date, and consistent with the SoA.
function Quality({ report }) {
  const q = report.quality;
  return (
    <Panel title="The quality of what was created" helpKey="analyst.quality">
      {q.risks === 0 ? <p className={styles.note}>No risk identified yet.</p> : (
        <div className={rep.pair}>
          <div>
            <h3 className={own.groupTitle}>Complete</h3>
            <CompletenessRing size={70} complete={q.completeness.fully_judged} missing={q.risks - q.completeness.fully_judged}
              labels={{ complete: 'every objective judged', missing: 'an objective not judged' }} of="risks identified" />
            <p className={styles.note}>
              {plural(q.completeness.objectives_unjudged, 'objective')} counter{q.completeness.objectives_unjudged === 1 ? 's' : ''} a risk without a judgement of what {q.completeness.objectives_unjudged === 1 ? 'it achieves' : 'they achieve'}.
              {q.completeness.impact_known < q.risks && <> {plural(q.risks - q.completeness.impact_known, 'risk')} sit on systems with no information asset, so their impact is unknown.</>}
            </p>
          </div>
          <div>
            <h3 className={own.groupTitle}>Accepted by the CISO</h3>
            {/* partial = validated only after being returned; missing = returned now or still waiting. */}
            <CompletenessRing size={70} complete={q.acceptance.first_time} partial={q.acceptance.validated - q.acceptance.first_time}
              missing={q.acceptance.returned_now + q.acceptance.pending}
              labels={{ complete: 'validated first time', partial: 'validated after rework', missing: 'returned or waiting' }} of="risks identified" />
          </div>
          <div>
            <h3 className={own.groupTitle}>In date</h3>
            <p className={styles.note}>
              {q.timeliness.past_review === 0 ? 'No risk is past its review date.' : `${plural(q.timeliness.past_review, 'risk is', 'risks are')} past the review date.`}
              {q.timeliness.median_days_since_assessed != null && <> A risk was last changed {q.timeliness.median_days_since_assessed} days ago, typically.</>}
            </p>
          </div>
          <div>
            <h3 className={own.groupTitle}>Consistent</h3>
            <ul className={own.list}>
              <li>{plural(q.consistency.soa_findings, 'Statement of Applicability finding')} <Link to="/soa">(SoA)</Link></li>
              <li>{plural(q.consistency.objective_solution, 'control objective')} with no security solution <Link to="/findings">(findings)</Link></li>
              <li>{plural(q.consistency.component_scope, 'component')} whose scope is not stated</li>
            </ul>
          </div>
        </div>
      )}
    </Panel>
  );
}

// R7 — the record: counts of what this work did over the last rec.days days
// (365 in the API), each line [count, noun, rest of sentence].
function Record({ report }) {
  const rec = report.record;
  const lines = [
    [rec.risks_identified, 'risk', 'identified and still active'],
    [rec.judgements_set, 'judgement', 'of what a control objective achieves on a risk'],
    [rec.scores_lowered, 'risk score', `lowered, taking ${rec.points_removed} points off`],
    [rec.scores_raised, 'risk score', 'raised'],
    [rec.actions_built, 'security action', 'built'],
    [rec.actions_completed, 'security action', 'completed'],
    [rec.findings_acted, 'assurance finding', 'acted on'],
    [rec.meetings_attended, 'Security Working Group meeting', 'attended'],
  ];
  return (
    <Panel title="The record: the difference made" helpKey="analyst.record">
      <ul className={styles.facts}>
        {/* plural() writes "3 risks"; the number is stripped and shown in bold instead. */}
        {lines.map(([n, one, what]) => <li key={one + what}><strong>{n}</strong>{plural(n, one).replace(/^\d+ /, '')} {what}</li>)}
      </ul>
      <p className={styles.note}>In the last {rec.days} days (risks identified: all still active), from what CIRKS records with a name and a date.</p>
    </Panel>
  );
}

// R6 — the top of the CISO's investment ranking: objectives not in place,
// by judged risk points they would remove. `unjudged` counts the ones that
// would help but whose effect nobody has judged.
function Benefit({ report }) {
  const fixes = report.benefit.fixes;
  return (
    <Panel title="Where control changes bring the greatest benefit" helpKey="analyst.benefit">
      {fixes.length === 0 ? <p className={styles.note}>No objective not in place has a judged effect yet.</p> : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Control objective <HelpDot k="analyst.col.objective" placement="bottom" /></th>
              <th className={styles.num}>Points removed <HelpDot k="analyst.col.points" placement="bottom" /></th>
              <th className={styles.num}>Risks <HelpDot k="analyst.col.risks" placement="bottom" /></th>
              <th className={styles.num}>Systems <HelpDot k="analyst.col.systems" placement="bottom" /></th>
            </tr>
          </thead>
          <tbody>
            {fixes.map((fix) => (
              <tr key={fix.control_id}>
                <td><Link to={`/controls/${fix.control_id}`}>{fix.reference && <span className={rep.ref}>{fix.reference}</span>}{fix.title}</Link></td>
                <td className={styles.num}>{fix.points_removed}</td>
                <td className={styles.num}>{fix.risks}</td>
                <td className={styles.num}>{fix.systems}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className={styles.note}>
        The top {fixes.length} of the CISO&apos;s ranking; {report.benefit.unjudged} more objectives would help but nobody has judged by how much.
        The full list, with costs, is on the <Link to="/reporting/ciso">CISO report</Link>.
      </p>
    </Panel>
  );
}

// R8 — one row per department: its high unanswered risks (at or above the
// action threshold), unknown risk, others' systems it uses, and the IAO/IAM
// to talk to. Each department links to its My department report.
function Relationships({ report }) {
  const threshold = report.thresholds.action;
  return (
    <Panel title="Where to build relationships" helpKey="analyst.relationships">
      <p className={styles.note}>Each department&apos;s open and unknown risk, and the people to work with there. Where departments share a risk, the <Link to="/reporting/ciso">CISO report</Link> lists the joint cases.</p>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Department <HelpDot k="analyst.col.department" placement="bottom" /></th>
            <th className={styles.num}>No security action planned, scoring {threshold} or higher <HelpDot k="analyst.col.unanswered" placement="bottom" /></th>
            <th className={styles.num}>Unknown <HelpDot k="analyst.col.unknown" placement="bottom" /></th>
            <th className={styles.num}>Others&apos; systems used <HelpDot k="analyst.col.shared" placement="bottom" /></th>
            <th>People to work with <HelpDot k="analyst.col.people" placement="bottom" /></th>
          </tr>
        </thead>
        <tbody>
          {report.relationships.map((dept) => (
            <tr key={dept.department_id}>
              <td><Link to={`/reporting/department?department_id=${dept.department_id}`}>{dept.department_name}</Link></td>
              <td className={styles.num}>{dept.unanswered}</td>
              <td className={styles.num}>{dept.unknown}</td>
              <td className={styles.num}>{dept.shared_systems_used}</td>
              <td className={styles.note}>{[dept.owner_names && `IAO ${dept.owner_names}`, dept.iam_names && `IAM ${dept.iam_names}`].filter(Boolean).join('; ') || 'none named'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

/**
 * The report page. No props.
 *
 * State:
 *   pick   — whose work: 'team' or an analyst's user id. Only the CISO/admin
 *            see the picker; for an analyst the API ignores it. Not kept in
 *            the address.
 *   report — the API response, or null while loading (cleared on a new pick
 *            so the old person's numbers are not shown under the new name)
 *   error  — the API's error text or a generic line, in a red banner
 */
export function AnalystReportPage() {
  const { hasCapability } = useAuth();
  const allowed = hasCapability('risks.write');
  const [pick, setPick] = useState('team');
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);

  // Fetch when allowed and again on each new pick. Not cancelled: picking
  // twice quickly could let the earlier, slower response land last.
  useEffect(() => {
    if (!allowed) return;
    setError(null);
    getAnalystReport(pick).then(setReport).catch((err) => setError(err.response?.data?.error || 'The report could not be produced.'));
  }, [allowed, pick]);

  if (!allowed) return <Shell><CapabilityGate capability="risks.write" feature="read the risk analyst's report" /></Shell>;

  // who = { kind: 'self' | 'team' | 'analyst', name, can_choose, analysts }.
  // Until the report arrives the title reads "My work".
  const who = report?.who;
  const title = !who ? 'My work' : who.kind === 'self' ? 'My work' : who.kind === 'team' ? 'Risk analysts’ work' : `${who.name}’s work`;
  return (
    <Shell>
      <div className={styles.page}>
        <div data-print="hide"><BackButton /></div>
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>{title} <HelpDot k="analyst.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              The register work: what to do next, its quality, and the difference it has made.
              {report && <> As at {new Date(report.generated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, from the live register.</>}
              {' '}<Link to="/reporting/unknown" data-print="hide">Where unknown risk is hiding →</Link>
            </p>
          </div>
          <div className={own.controls} data-print="hide">
            {who?.can_choose && (
              <label className={styles.field}>Whose work
                <select value={pick} onChange={(e) => { setReport(null); setPick(e.target.value); }}>
                  <option value="team">All risk analysts</option>
                  {who.analysts.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
                </select>
              </label>
            )}
            <button type="button" className={styles.secondary} onClick={() => window.print()} disabled={!report}>Print</button>
          </div>
        </div>
        {error && <div className={styles.error} role="alert">{error}</div>}
        {!report && !error && <p className={styles.note}>Producing the report…</p>}
        {report && <>
          <div className={styles.tiles}>
            <Tile value={report.headline.to_do} label="risks waiting on this work" detail="Returned, waiting for validation, past review, or with an objective nobody has judged." />
            <Tile value={report.headline.first_time} of={report.headline.validated} label="validated risks were accepted first time" detail="The rest were returned for rework before the CISO validated them." />
            <Tile value={report.record.points_removed} label="points taken off risk scores in the last year" detail={`From ${plural(report.record.scores_lowered, 'assessment')} recorded under this name.`} />
            <Tile value={report.headline.risks_identified} label="risks identified and still active" detail={`${report.headline.at_or_above_action} of them score ${report.thresholds.action} or higher.`} />
          </div>
          <div className={rep.stack}>
            <Work report={report} />
            <Actions report={report} />
            <Quality report={report} />
            <Record report={report} />
            <Benefit report={report} />
            <Relationships report={report} />
          </div>
        </>}
      </div>
    </Shell>
  );
}
