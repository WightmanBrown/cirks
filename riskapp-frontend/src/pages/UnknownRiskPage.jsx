// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/UnknownRiskPage.jsx
//
// The "Where unknown risk is hiding" report at /reporting/unknown: one list,
// organisation-wide, of everything CIRKS cannot yet measure (threats not
// assessed, systems with no threats or no information assets, unrated assets
// and controls, risks past review or awaiting validation...), each group with
// who can put it right and links to where it is done. Read-only; printable.
// Access: any signed-in user reaches the route; the page itself needs
//   reports.read and shows CapabilityGate (which explains what is missing)
//   without it. The API checks reports.read again.
// API: GET /reports/unknown (getUnknownRisk), built by computeUnknown() in
//   riskapp/src/routes/reports/analyst.js. It returns
//   { generated_at, thresholds: { action }, groups: [{ key, label, count, who,
//   rows }], high_unjudged }. Each group's rows are capped at 25 by the API;
//   `count` is the full number.
// Built from: Shell, BackButton, HelpDot, CapabilityGate. Styles borrowed from
//   three report pages (BoardSummary, CisoReport, DepartmentReport).

import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getUnknownRisk } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { CapabilityGate } from '../components/CapabilityGate';
import { scoreLevel } from '../utils/riskColors';
import styles from './BoardSummaryPage.module.css';
import rep from './CisoReportPage.module.css';
import own from './DepartmentReportPage.module.css';

// Where unknown risk is hiding (docs/reporting-analyst.md R5; the CISO's C3,
// docs/reporting-ciso.md): organisation-wide, everything CIRKS cannot yet
// measure, each with who can put it right and a link to where it is done.

// plural(3, 'risk') → "3 risks"; plural(1, 'risk') → "1 risk".
const plural = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

// Where each kind of row is put right. Keyed by the group `key` the API sends;
// each entry turns a row into [link target, text]. A null target means there
// is no page to fix it on, so the text is shown without a link.
// Must have an entry for every group key in computeUnknown() (analyst.js):
// an unknown key would make LINK[g.key] undefined and the page would crash
// when that group is opened.
const LINK = {
  unjudged: (x) => [`/risks/${x.risk_id}`, `${x.system_name} — ${x.threat_name}`],
  unassessed: (x) => [`/systems/${x.system_id}`, `${x.system_name} — ${x.threat_name}`],
  no_threats: (x) => [`/systems/${x.system_id}`, x.system_name],
  no_assets: (x) => [`/systems/${x.system_id}`, x.system_name],
  ratings: (x) => [`/assets/${x.asset_id}`, x.asset_name],
  unrated_controls: (x) => [`/controls/${x.control_id}`, `${x.ref ? `${x.ref} ` : ''}${x.title}`],
  component_scope: (x) => [null, `${x.name} (${x.component_type})`],
  review: (x) => [`/risks/${x.risk_id}`, `${x.system_name} — ${x.threat_name}`],
  pending: (x) => [`/risks/${x.risk_id}`, `${x.system_name} — ${x.threat_name}`],
};
// Optional extra text after a row, for the groups where one number explains it.
const DETAIL = {
  unjudged: (x) => `${plural(x.objectives, 'objective')} not judged`,
  no_assets: (x) => (x.risks ? `${plural(x.risks, 'risk')} scored at the lowest impact` : null),
  ratings: (x) => `${plural(x.missing_count, 'mandatory table')} not rated`,
};

// The page. State: `r` is the whole report (null until loaded), `error` the
// message if it fails, and `open` the key of the one group whose rows are
// shown (null = all collapsed; opening another closes the first).
export function UnknownRiskPage() {
  const { hasCapability } = useAuth();
  const allowed = hasCapability('reports.read');
  const [r, setR] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);

  // Fetch only when the role may read reports; re-runs if a role switch
  // changes that. The API's error text is shown when it sends one.
  useEffect(() => {
    if (!allowed) return;
    getUnknownRisk().then(setR).catch((err) => setError(err.response?.data?.error || 'The report could not be produced.'));
  }, [allowed]);

  if (!allowed) return <Shell><CapabilityGate capability="reports.read" feature="read where unknown risk is hiding" /></Shell>;

  return (
    <Shell>
      <div className={styles.page}>
        <div data-print="hide"><BackButton /></div>
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Where unknown risk is hiding <HelpDot k="unknown.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              Everything CIRKS cannot yet measure, organisation-wide: risk that may be there but is not in the scores.
              {r && <> As at {new Date(r.generated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, from the live register.</>}
            </p>
          </div>
          <div data-print="hide">
            <button type="button" className={styles.secondary} onClick={() => window.print()} disabled={!r}>Print</button>
          </div>
        </div>
        {error && <div className={styles.error} role="alert">{error}</div>}
        {!r && !error && <p className={styles.note}>Producing the report…</p>}
        {r && (
          <div className={rep.stack}>
          <section className={styles.panel}>
            <h2 className={styles.panelTitle}>What nobody has looked at <HelpDot k="unknown.groups" placement="bottom" /></h2>
            {r.high_unjudged > 0 && (
              <p className={styles.note}>{plural(r.high_unjudged, 'risk')} scoring {r.thresholds.action} or higher {r.high_unjudged === 1 ? 'has' : 'have'} an objective whose effect nobody has judged: start there.</p>
            )}
            <ul className={own.obligations}>
              {r.groups.map((g) => (
                <li key={g.key}>
                  <div className={own.obligationHead}>
                    <span className={`${rep.state} ${g.count ? rep.warn : rep.good}`}>{g.count ? g.count : 'None'}</span>
                    <span>{g.label}</span>
                    {g.count > 0 && (
                      <button type="button" className={`${styles.linkBtn} ${own.count}`} data-print="hide" onClick={() => setOpen(open === g.key ? null : g.key)}>
                        {open === g.key ? 'Hide' : 'Show'}
                      </button>
                    )}
                  </div>
                  <div className={styles.note}>Who can put it right: {g.who}.</div>
                  {open === g.key && (
                    <ul className={own.list}>
                      {g.rows.map((x, i) => {
                        const [to, text] = LINK[g.key](x);
                        const detail = DETAIL[g.key]?.(x);
                        return (
                          <li key={i}>
                            {to ? <Link to={to}>{text}</Link> : text}
                            {x.score != null && <> <span className={`${rep.score} ${rep[`band_${scoreLevel(x.score)}`]}`}>{x.score}</span></>}
                            {(detail || x.department_name) && <span className={styles.note}> — {[detail, x.department_name].filter(Boolean).join('; ')}</span>}
                          </li>
                        );
                      })}
                      {/* The API sends at most 25 rows a group. */}
                      {g.count > g.rows.length && <li className={styles.note}>and {g.count - g.rows.length} more.</li>}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </section>
          </div>
        )}
      </div>
    </Shell>
  );
}
