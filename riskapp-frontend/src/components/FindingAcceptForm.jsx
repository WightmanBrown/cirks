// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Accept an assurance finding until a date, for a reason (v136). The same act
// as accepting a risk — exceptions.accept — recorded in the same table, so it
// expires through the same sweep and the finding re-surfaces when it does.
//
// Used by FindingBanner and pages/FindingsPage.jsx, opened beside a finding.
// API: acceptFinding(kind, id, body) → POST /findings/:kind/:id/exceptions
// with { justification, expires_at, review_cadence }.
import { useState } from 'react';
import { acceptFinding } from '../api';
import styles from './FindingAcceptForm.module.css';
import { DateField } from './DateField';

// The date n days from now as YYYY-MM-DD, the format a date input uses.
// Note: toISOString() is in UTC, so just after midnight in summer time this
// gives the previous day's date.
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// Props: kind — which finding (the address segment, e.g. 'rating-incomplete',
// 'component-record'); subjectId — the thing the finding is about; assetId —
// the older name for subjectId, from when the only finding was about an asset
// (no caller passes it now); onDone — awaited after a successful accept,
// normally to refresh and close; onCancel — close without saving.
// Defaults: accepted for 90 days, reviewed quarterly.
export function FindingAcceptForm({ kind = 'rating-incomplete', subjectId, assetId, onDone, onCancel }) {
  const id = subjectId ?? assetId;
  const [justification, setJustification] = useState('');
  const [expiresAt, setExpiresAt]         = useState(inDays(90));
  const [cadence, setCadence]             = useState('quarterly');
  const [busy, setBusy]                   = useState(false);
  const [err, setErr]                     = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await acceptFinding(kind, id, { justification, expires_at: expiresAt, review_cadence: cadence });
      await onDone();
      // No setBusy(false) on success: onDone normally closes the form.
    } catch (ex) {
      setErr(ex.response?.data?.error || 'Could not record the exception.');
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <label className={styles.field}>
        <span>Why is this acceptable for now?</span>
        <textarea required rows={2} value={justification} onChange={e => setJustification(e.target.value)} />
      </label>
      <div className={styles.row}>
        <label className={styles.field}>
          <span>Accepted until</span>
          <DateField required min={inDays(1)} value={expiresAt} onChange={e => setExpiresAt(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Review</span>
          <select value={cadence} onChange={e => setCadence(e.target.value)}>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="annual">Annual</option>
          </select>
        </label>
      </div>
      {err && <div className={styles.err}>{err}</div>}
      <div className={styles.buttons}>
        <button type="button" className={styles.btnCancel} onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={styles.btnSave} disabled={busy || !justification.trim()}>
          {busy ? 'Recording…' : 'Accept finding'}
        </button>
      </div>
    </form>
  );
}
