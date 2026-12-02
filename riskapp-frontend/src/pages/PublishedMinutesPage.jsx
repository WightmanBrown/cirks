// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/PublishedMinutesPage.jsx
//
// Read-only view of the issued (sealed) minutes of one Security Working Group
// (SWG) meeting, at /swg/minutes/:id (:id is the meeting's id). Any signed-in
// user can open it: issued minutes are the formal record, and the SWG summary
// widget on the dashboard links here for roles that cannot open the meetings
// pages themselves.
// API: GET /meetings/:id/published-minutes (getPublishedMinutes). It answers
//   404 "No issued minutes for this meeting." until the minutes are issued;
//   that message is shown in place of the minutes.
// Built from: Shell, BackButton, HelpDot.

import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { getPublishedMinutes } from '../api/index';
import { Shell }      from '../components/Shell';
import { BackButton } from '../components/BackButton';
import styles from './PublishedMinutesPage.module.css';
import { HelpDot } from '../components/HelpDot';

// "2026-11-28" → "28 Nov 2026". The date is split and built in local time on
// purpose: new Date('2026-11-28') would read it as UTC midnight, which can show
// the previous day in time zones west of UTC.
function formatYmd(ymd) {
  if (!ymd) return '—';
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
// A full timestamp (when the minutes were issued) → "28 Nov 2026, 14:05".
function formatStamp(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// The page. State: the minutes record (null until loaded), a loading flag and
// the error text to show if the fetch fails.
export function PublishedMinutesPage() {
  const { id } = useParams();
  const [minutes, setMinutes] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState(null);

  // Load once per meeting id. The API's own error text (e.g. the 404 above) is
  // shown when there is one; otherwise a generic message.
  useEffect(() => {
    getPublishedMinutes(id)
      .then(d => setMinutes(d.minutes))
      .catch(e => setError(e.response?.data?.error || 'Could not load minutes.'))
      .finally(() => setLoading(false));
  }, [id]);

  return (
    <Shell>
      <div className={styles.page}>
        <div className={styles.pageHeader}>
          <BackButton />
          <h1 className={styles.title}>SWG Minutes <HelpDot k="published_minutes.title" placement="bottom" /></h1>
        </div>

        {loading && <p className={styles.muted}>Loading…</p>}
        {!loading && error && <p className={styles.error}>{error}</p>}

        {!loading && minutes && (
          <div className={styles.card}>
            <div className={styles.meta}>
              <span className={styles.meetingDate}>Meeting of {formatYmd(minutes.meeting_date)}</span>
              <span className={styles.issued}>Issued {formatStamp(minutes.minutes_issued_at)}</span>
              <span className={styles.sealedBadge}>Sealed — formal record</span>
            </div>
            <pre className={styles.body}>{minutes.minutes_body || '(No minutes text recorded.)'}</pre>
          </div>
        )}
      </div>
    </Shell>
  );
}
