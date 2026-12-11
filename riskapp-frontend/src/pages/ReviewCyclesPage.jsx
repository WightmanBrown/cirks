// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/ReviewCyclesPage.jsx
//
// Review cycles at /review-cycles (v197): the periods the Security Working
// Group reviews, usually a quarter, with a form to create one and a button to
// open it. Until v197 nothing on the screens made a cycle.
//
// A cycle's life: Draft (created here) → Open (opened here; CIRKS creates its
// security action plan) → With the SIRO (issuing the meeting's minutes) →
// Approved (the SIRO signs it off on Cycle Approval). One cycle is open at a
// time.
// Access: any signed-in user sees the list. Creating, editing and opening
//   need cycles.manage (CISO, meeting secretary, admin by default); without
//   it the form and buttons are hidden and a read-only badge shows.
// API: GET /cycles (getCycles), POST /cycles (createCycle), PATCH /cycles/:id
//   (updateCycle), POST /cycles/:id/open (openCycle).
// Built from: Shell, BackButton, HelpDot, ReadOnlyBadge, SortableTh, with
//   sorting from useTableSort kept in the address (useUrlSortState).

import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { getCycles, createCycle, updateCycle, openCycle } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { HelpDot } from '../components/HelpDot';
import { BackButton } from '../components/BackButton';
import { ReadOnlyBadge } from '../components/ReadOnlyBadge';
import { SortableTh } from '../components/SortableTh';
import { useTableSort } from '../hooks/useTableSort';
import { useUrlSortState } from '../hooks/useUrlState';
import styles from './ReviewCyclesPage.module.css';

// What each status means, in the words the page shows.
export const STATUS_WORDS = {
  draft:        'Draft — not open yet',
  active:       'Open',
  under_review: 'With the SIRO for approval',
  completed:    'Approved',
  archived:     'Archived',
};

// Column key → value, for sorting by a header. Exported for the tests.
export const CYCLE_ACCESSORS = {
  cycle:    (c) => c.name,
  period:   (c) => c.start_date,
  status:   (c) => ['draft', 'active', 'under_review', 'completed', 'archived'].indexOf(c.status),
  meetings: (c) => c.meeting_count,
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// 'YYYY-MM-DD' → '9 Dec 2026'. Dates are handled as text, never through the
// browser's time zone.
export function showDate(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

// Today as 'YYYY-MM-DD', in the browser's own calendar.
function today() {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

// The day before the same date three months later: a quarter starting on
// `start`. '2027-01-01' → '2027-03-31'.
export function quarterEnd(start) {
  const [y, m, d] = start.split('-').map(Number);
  const end = new Date(Date.UTC(y, m - 1 + 3, d));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}

// A name for a cycle from its dates: 'Review cycle Jan 2027 to Mar 2027'.
export function suggestName(start, end) {
  if (!start) return '';
  const part = (s) => { const [y, m] = s.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
  return end ? `Review cycle ${part(start)} to ${part(end)}` : `Review cycle from ${part(start)}`;
}

// The fields of a cycle, used both to create one and to edit one. `value` is
// { name, start_date, end_date, description }; `onChange` gets the new value.
// When `autoName` is true the name follows the dates until the person types one.
function CycleFields({ value, onChange, autoName }) {
  const set = (k) => (e) => {
    const next = { ...value, [k]: e.target.value };
    if (autoName && (k === 'start_date' || k === 'end_date')) next.name = suggestName(next.start_date, next.end_date);
    onChange(next, k === 'name');
  };
  return (
    <>
      <label className={styles.field}>
        <span>Name</span>
        <input className={styles.input} value={value.name} onChange={set('name')} maxLength={255} />
      </label>
      <label className={styles.field}>
        <span>Starts</span>
        <input className={styles.input} type="date" value={value.start_date} onChange={set('start_date')} />
      </label>
      <label className={styles.field}>
        <span>Ends</span>
        <input className={styles.input} type="date" value={value.end_date || ''} onChange={set('end_date')} />
      </label>
      <label className={`${styles.field} ${styles.wide}`}>
        <span>What it covers (optional)</span>
        <input className={styles.input} value={value.description || ''} onChange={set('description')} maxLength={2000} />
      </label>
    </>
  );
}

// The page. State: the cycles list (null until loaded), an error sentence,
// the create form's values (and whether the person has typed their own name),
// the id of the row being edited with its values, and a busy flag.
export function ReviewCyclesPage() {
  const { hasCapability } = useAuth();
  const canManage = hasCapability('cycles.manage');
  const [cycles, setCycles] = useState(null);
  const [error, setError]   = useState('');
  const [busy, setBusy]     = useState(false);
  const blank = () => { const s = today(); const e = quarterEnd(s); return { name: suggestName(s, e), start_date: s, end_date: e, description: '' }; };
  const [form, setForm]         = useState(blank);
  const [autoName, setAutoName] = useState(true);
  const [editing, setEditing]   = useState(null); // { id, value }

  const sortState = useUrlSortState();
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(cycles || [], { accessors: CYCLE_ACCESSORS, state: sortState });
  const sortProps = { sortKey, sortDir, onSort: toggleSort };

  const load = useCallback(async () => {
    try { setCycles((await getCycles()).cycles); setError(''); }
    catch { setError('Could not load the review cycles.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Run one change against the API, show its refusal in words, reload after.
  async function run(fn, failure) {
    setBusy(true); setError('');
    try { await fn(); await load(); return true; }
    catch (err) { setError(err?.response?.data?.error || failure); return false; }
    finally { setBusy(false); }
  }

  async function create(e) {
    e.preventDefault();
    const ok = await run(() => createCycle({ ...form, end_date: form.end_date || null }), 'The review cycle was not created.');
    if (ok) { setForm(blank()); setAutoName(true); }
  }

  async function saveEdit(e) {
    e.preventDefault();
    const { id, value } = editing;
    const ok = await run(() => updateCycle(id, { ...value, end_date: value.end_date || null }), 'The changes were not saved.');
    if (ok) setEditing(null);
  }

  async function open(c) {
    if (!window.confirm(`Open "${c.name}"?\n\nIt becomes the cycle the next Security Working Group meeting reviews, and CIRKS creates its security action plan. An open cycle cannot be put back to draft.`)) return;
    await run(() => openCycle(c.id), 'The cycle was not opened.');
  }

  const openOne = (cycles || []).find((c) => c.status === 'active');

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Review Cycles <HelpDot k="review_cycles.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              The periods the Security Working Group reviews, usually a quarter. A cycle is created as a
              <b> draft</b>, then <b>opened</b>: a meeting is linked to it when it is planned, issuing that
              meeting's minutes sends the cycle to the SIRO, and the SIRO approves it on
              {' '}<Link to="/siro/cycles">Cycle Approval</Link>. One cycle is open at a time.
            </p>
          </div>
          {!canManage && <ReadOnlyBadge reason="Creating and opening review cycles needs the cycles.manage capability (CISO, meeting secretary, admin)." />}
        </div>

        {error && <div className={styles.error} role="alert">{error}</div>}

        {canManage && (
          <form className={styles.create} onSubmit={create} aria-label="New review cycle">
            <h2 className={styles.sectionTitle}>New review cycle <HelpDot k="review_cycles.create" /></h2>
            <div className={styles.fields}>
              <CycleFields value={form} autoName={autoName}
                           onChange={(v, typedName) => { setForm(v); if (typedName) setAutoName(false); }} />
            </div>
            <div>
              <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create as draft'}</button>
            </div>
          </form>
        )}

        {cycles && (
          <table className={styles.table}>
            <thead>
              <tr>
                <SortableTh column="cycle" {...sortProps} helpKey="review_cycles.col.cycle">Cycle</SortableTh>
                <SortableTh column="period" {...sortProps} helpKey="review_cycles.col.period">Period</SortableTh>
                <SortableTh column="status" {...sortProps} helpKey="review_cycles.col.status">Status</SortableTh>
                <SortableTh column="meetings" {...sortProps} helpKey="review_cycles.col.meetings">Meetings</SortableTh>
                {canManage && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {sorted.map((c) => editing?.id === c.id ? (
                <tr key={c.id}>
                  <td colSpan={canManage ? 5 : 4}>
                    <form className={styles.editForm} onSubmit={saveEdit} aria-label={`Edit ${c.name}`}>
                      <div className={styles.fields}>
                        <CycleFields value={editing.value} onChange={(v) => setEditing({ id: c.id, value: v })} />
                      </div>
                      <div className={styles.rowActions}>
                        <button className={styles.primary} type="submit" disabled={busy}>Save changes</button>
                        <button className={styles.secondary} type="button" onClick={() => setEditing(null)}>Cancel</button>
                      </div>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr key={c.id}>
                  <td>
                    <span className={styles.name}>{c.name}</span>
                    {c.description && <span className={styles.note}>{c.description}</span>}
                  </td>
                  <td>{showDate(c.start_date)} – {c.end_date ? showDate(c.end_date) : 'no end date'}</td>
                  <td>
                    <span className={`${styles.status} ${styles[`status_${c.status}`] || ''}`}>{STATUS_WORDS[c.status] || c.status}</span>
                    {c.approved_by_name && <span className={styles.note}>by {c.approved_by_name}</span>}
                  </td>
                  <td>
                    {c.meeting_count === 0
                      ? <span className={styles.muted}>none yet</span>
                      : <>{c.meeting_count}<span className={styles.note}>last {showDate(c.last_meeting_date)}</span></>}
                  </td>
                  {canManage && (
                    <td className={styles.rowActions}>
                      {c.status === 'draft' && (
                        <button className={styles.primary} type="button" disabled={busy || !!openOne}
                                title={openOne ? `"${openOne.name}" is still open; its meeting's minutes move it to review.` : undefined}
                                onClick={() => open(c)}>Open this cycle</button>
                      )}
                      {['draft', 'active'].includes(c.status) && (
                        <button className={styles.secondary} type="button" disabled={busy}
                                onClick={() => setEditing({ id: c.id, value: { name: c.name, start_date: c.start_date, end_date: c.end_date || '', description: c.description || '' } })}>
                          Edit
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {cycles.length === 0 && (
                <tr><td colSpan={canManage ? 5 : 4} className={styles.muted}>
                  No review cycles yet.{canManage ? ' Create the first one above, then open it.' : ''}
                </td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </Shell>
  );
}
