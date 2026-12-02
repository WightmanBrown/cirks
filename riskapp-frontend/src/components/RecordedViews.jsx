// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/RecordedViews.jsx — the "Recorded views on decisions" panel on
// the risk page (pages/RiskDetailPage.jsx). Props: riskId.
// API: getDecisionViews(riskId) → GET /risks/:id/decision-views.
import { useState, useEffect } from 'react';
import { getDecisionViews } from '../api';
import { HelpDot } from './HelpDot';
import styles from './RecordedViews.module.css';

// The views the department's IAO or IAM recorded on decisions about this risk
// (v173, docs/reporting-iam.md decision 5): dated, signed, never changing the
// decision, never edited or removed. Recorded from the system report's decision
// record; shown here so they travel with the risk. Renders nothing when none.
// How each decision_kind is named in the line "… on the validation".
const KIND = { validated: 'the validation', minuted: 'a minuted decision', accepted: 'the exception', action_accepted: 'an accepted action' };
// A date as "4 Nov 2026".
const day = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// Fetches the views once per risk and lists them, newest order as the API
// returns them.
export function RecordedViews({ riskId }) {
  const [views, setViews] = useState([]);
  useEffect(() => {
    // `live` stops a reply that arrives after the reader has moved to another
    // risk (or left the page) from being shown. A failed fetch shows nothing:
    // the panel is supplementary and the rest of the page still works.
    let live = true;
    getDecisionViews(riskId).then((d) => { if (live) setViews(d.views || []); }).catch(() => {});
    return () => { live = false; };
  }, [riskId]);
  if (!views.length) return null;
  return (
    <section className={styles.panel}>
      <h2 className={styles.title}>Recorded views on decisions <HelpDot k="risk.recorded_views" placement="bottom" /></h2>
      <ul className={styles.list}>
        {views.map((v) => (
          <li key={v.id}>
            {/* the role is stored as e.g. information_asset_owner: show it with spaces */}
            <span className={styles.meta}>{day(v.written_at)} · {v.written_by_name} ({v.written_role.replace(/_/g, ' ')}) · on {KIND[v.decision_kind]}</span>
            <span>{v.body}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
