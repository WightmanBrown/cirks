// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/AuditReadinessPage.jsx — "is the evidence an auditor will ask for
// already there?", one line per piece of ISO/IEC 27001 evidence.
//
// URL: /reporting/audit. App.jsx only requires a signed-in user; the page
// itself shows a CapabilityGate notice unless the user has reports.read, and
// the API (GET /reports/audit) checks the same capability. Read-only — nothing
// on this page edits anything; each line links to where the work is done.
//
// API: getAuditReadiness (GET /reports/audit), returning
//   { generated_at, headline: { complete, lines, soa_approved }, lines: [...] }
// where each line is { key, clause, title, state, met, of, detail, link, rows? }.
//
// Built from Shell, BackButton, HelpDot, CapabilityGate and CompletenessRing.
// It borrows layout classes from the Board, CISO and Department report pages'
// CSS modules so the reports look alike.
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getAuditReadiness } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { CapabilityGate } from '../components/CapabilityGate';
import { CompletenessRing } from '../components/CompletenessRing';
import styles from './BoardSummaryPage.module.css';
import rep from './CisoReportPage.module.css';
import own from './DepartmentReportPage.module.css';
import local from './AuditReadinessPage.module.css';

// Compliance as a by-product — the CISO's C7 (docs/reporting-ciso.md): the
// evidence an auditor will ask for, each line naming its ISO/IEC 27001 clause,
// each derived from the record and never ticked by hand.

// A line's state from the API → [the word shown, its colour class]. 'na'
// means there is nothing to measure (e.g. a standard that is not loaded); such
// lines are listed but left out of the ring's counts.
const STATE = {
  complete: ['Complete', rep.good],
  part: ['Partly', rep.warn],
  none: ['Not yet', rep.bad],
  na: ['Nothing to measure', ''],
};

/**
 * The audit readiness report. No props.
 *
 * State:
 *   report — the API response, or null while loading (or if loading failed)
 *   error  — the API's error text, or a generic line, shown in a red banner
 *   open   — the key of the one line whose "Which" list of failing records is
 *            expanded, or null; opening another closes the first
 */
export function AuditReadinessPage() {
  const { hasCapability } = useAuth();
  const allowed = hasCapability('reports.read');
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);

  // Load once the user is known to be allowed. Re-runs only if the
  // capability changes (e.g. the user switches role), so it does not call
  // the API for someone who would only be refused.
  useEffect(() => {
    if (!allowed) return;
    getAuditReadiness().then(setReport).catch((err) => setError(err.response?.data?.error || 'The report could not be produced.'));
  }, [allowed]);

  if (!allowed) return <Shell><CapabilityGate capability="reports.read" feature="read audit readiness" /></Shell>;

  // Lines that count towards the ring: everything except 'nothing to measure'.
  const counted = report ? report.lines.filter((line) => line.state !== 'na') : [];
  return (
    <Shell>
      <div className={styles.page}>
        <div data-print="hide"><BackButton /></div>
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Audit readiness <HelpDot k="audit.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              Is the evidence an auditor will ask for already there, because normal work produced it? Each line names the ISO/IEC 27001 clause it supports and is worked out from the record, never ticked by hand.
              {report && <> As at {new Date(report.generated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, from the live register.</>}
            </p>
          </div>
          <div data-print="hide">
            <button type="button" className={styles.secondary} onClick={() => window.print()} disabled={!report}>Print</button>
          </div>
        </div>
        {error && <div className={styles.error} role="alert">{error}</div>}
        {!report && !error && <p className={styles.note}>Producing the report…</p>}
        {report && (
          <div className={rep.stack}>
            <section className={styles.panel}>
              <div className={rep.split}>
                <CompletenessRing
                  complete={counted.filter((line) => line.state === 'complete').length}
                  partial={counted.filter((line) => line.state === 'part').length}
                  missing={counted.filter((line) => line.state === 'none').length}
                  labels={{ complete: 'complete', partial: 'partly there', missing: 'not yet started' }}
                  of="pieces of audit evidence" size={96} showCounts />
                <p className={styles.note}>
                  {report.headline.complete} of {report.headline.lines} pieces of evidence are complete.
                  {!report.headline.soa_approved && <> The Statement of Applicability has never been approved: that is the first thing an auditor asks for.</>}
                  {' '}What is not complete is the work still to do before the audit.
                </p>
              </div>
            </section>

            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>The evidence <HelpDot k="audit.lines" placement="bottom" /></h2>
              <ul className={own.obligations}>
                {report.lines.map((line) => {
                  const [word, cls] = STATE[line.state];
                  // rows: the records that stop this line being complete, each
                  // { id, name, why: [reasons] }. Absent for lines with none.
                  const rows = line.rows || [];
                  return (
                    <li key={line.key}>
                      <div className={own.obligationHead}>
                        <span className={`${rep.state} ${cls}`}>{word}</span>
                        <span className={rep.ref}>{line.clause}</span>
                        <span>{line.title}</span>
                        {line.of > 0 && <span className={`${own.count} ${local.tally}`}>{line.met} of {line.of}</span>}
                      </div>
                      <div className={styles.note}>
                        {line.detail}{' '}
                        <Link to={line.link} data-print="hide">Open →</Link>
                        {rows.length > 0 && (
                          <>{' '}<button type="button" className={styles.linkBtn} data-print="hide" onClick={() => setOpen(open === line.key ? null : line.key)}>
                            {open === line.key ? 'Hide' : 'Which'}
                          </button></>
                        )}
                      </div>
                      {open === line.key && (
                        <ul className={own.list}>
                          {rows.map((row) => <li key={row.id}>{row.name}<span className={styles.note}> — {row.why.join(', ')}</span></li>)}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}
      </div>
    </Shell>
  );
}
