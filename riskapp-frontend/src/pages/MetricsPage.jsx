// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/MetricsPage.jsx — the Insights hub: a card for each report the person
// may read.
//
// URL: /reporting. Any signed-in user may open it (App.jsx). Each card is shown
// only when the user's active role has the capability in REPORTS[].cap, checked
// with hasCapability. That only hides the link: each report page gates itself
// (CapabilityGate) and the API checks again, so a card shown in error would
// still lead to a refusal, not to data.
//
// API calls: none (capabilities come from AuthContext).
// Built from: Shell, BackButton; it borrows SiroReportPage's CSS module for the
// card layout rather than having its own.
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import styles from './SiroReportPage.module.css';

// Insights (called "Metrics & Reporting" until 2026-11-04): the reports a person may read. Reports are added role by
// role (docs/reporting-siro.md is the first); each is listed here behind the
// capability that guards it.
const REPORTS = [
  {
    path: '/reporting/department', cap: 'reports.department', title: 'My department',
    body: 'For the Information Asset Owner: whether your department\u2019s information risk is being managed, your security obligations and actions, the risks on shared systems other departments own, your reputational risks, and the improvements made, with evidence. Admin, CISO and SIRO can read any department\u2019s.',
  },
  {
    path: '/reporting/systems', cap: 'reports.department', title: 'My systems',
    body: 'For the Information Asset Manager: the state of each of your department\u2019s systems, and a report for each one \u2014 its risks and who they affect, the actions helping it, its compliance with each standard, the value of what was spent and what to fund next, risk reduction over time, and every decision made on it. With your own record.',
  },
  {
    path: '/reporting/analyst', cap: 'risks.write', title: 'My work',
    body: 'For the risk analyst: what to work on next, the security actions built, the quality of the risks and judgements recorded, the difference made, where control changes bring the greatest benefit, and the departments to work with. The CISO sees the team or one analyst.',
  },
  {
    path: '/reporting/unknown', cap: 'reports.read', title: 'Where unknown risk is hiding',
    body: 'Everything CIRKS cannot yet measure, organisation-wide: objectives whose effect nobody has judged, threats not assessed, systems with no threat or no information, unrated assets and controls, risks past review. Each with who can put it right.',
  },
  {
    path: '/risks/difficulty', cap: 'risk_heatmap.read', title: 'How capable would an attacker have to be?',
    body: 'The current risks read by difficulty rather than frequency: for each, the least capable attacker who could succeed today and after the planned work, from Minimal to State-level. The same likelihood value, read the second way; nothing new is judged.',
  },
  {
    path: '/reporting/owners', cap: 'reports.read', title: 'Who owns what',
    body: 'When it goes wrong, whose is it? Each person\u2019s accountabilities (risks, systems, assets, services, suppliers) and responsibilities (actions, objectives, documents, findings), what needs them now, and where nobody is named: no owner, an inactive owner, risks falling to the SIRO.',
  },
  {
    path: '/reporting/team', cap: 'reports.read', title: 'The security team\u2019s service',
    body: 'Is the security team responsive, and where does its time go? What the business is waiting on security for, oldest first; how fast risks are validated and actions accepted and delivered, quarter by quarter; who in the team makes the changes; and the risk points completed work has removed.',
  },
  {
    path: '/reporting/audit', cap: 'reports.read', title: 'Audit readiness',
    body: 'Is the evidence an auditor will ask for already there, because normal work produced it? Risk assessment and treatment, the Statement of Applicability and its approval, each standard switched on, measurement, management review, policies, suppliers and findings, each naming its ISO/IEC 27001 clause. What is not complete is the work still to do.',
  },
  {
    path: '/reporting/record', cap: 'reports.read', title: 'Is the record current and trusted?',
    body: 'Can someone new, or someone asking, rely on what CIRKS says? Whether systems, business services, information assets and components are described, owned and linked; which have not changed in a long time; and who in the business reads CIRKS.',
  },
  {
    path: '/reporting/board', cap: 'reports.read', title: 'Board summary',
    body: 'Information risk on one page, in pictures: risks against the thresholds, a heat map now and after committed work, compliance with each standard, control coverage and quality, remediation, and each department in a line. Printable for the board.',
  },
  {
    path: '/reporting/siro', cap: 'reports.read', title: 'SIRO report',
    body: 'For the Senior Information Risk Owner: the decisions waiting for them, the risks accepted on the organisation’s behalf, and how risks stand against the thresholds, by department. Printable for the board.',
  },
  {
    path: '/reporting/ciso', cap: 'reports.read', title: 'CISO report',
    body: 'For the Chief Information Security Officer: which risks the business has agreed, where investment removes the most risk (with costs where they are estimated), and which departments share risk, for joint cases.',
  },
];

// The page. No props, no state: the card list is REPORTS filtered by capability,
// worked out again on each render (so it follows a role switch).
export function MetricsPage() {
  const { hasCapability } = useAuth();
  const mine = REPORTS.filter((r) => hasCapability(r.cap));
  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div>
          <h1 className={styles.title}>Insights <HelpDot k="metrics.title" placement="bottom" /></h1>
          <p className={styles.desc}>Reports drawn from the live register. More are being added, role by role.</p>
        </div>
        {mine.length === 0 ? (
          <p className={styles.empty}>There are no reports for your role yet.</p>
        ) : (
          <div className={styles.cards}>
            {mine.map((r) => (
              <Link key={r.path} to={r.path} className={styles.card}>
                <span className={styles.subTitle}>{r.title} →</span>
                <span className={styles.statLabel}>{r.body}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </Shell>
  );
}
