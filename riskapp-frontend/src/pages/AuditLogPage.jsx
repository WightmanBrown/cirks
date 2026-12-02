'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/AuditLogPage.jsx — the read-only audit_log viewer: who did what, to
// which record, and when, with filters and paging.
//
// URL: /admin/audit. App.jsx requires the capability admin.manage (admin);
// the API route checks the same and is the real authority. Nothing here
// writes — the log is append-only.
//
// API: getAuditLog(params) → GET /admin/audit with entity_type, action, user,
// q, from, to, limit, offset (empty values are dropped by the API helper).
// Returns { rows, total, filters: { entity_types, actions } }; the two filter
// dropdowns are filled from that response, so they list only values that
// occur in the log.
//
// Built from Shell, BackButton, HelpDot, DateField, LogShippingStatus (is a
// copy of the log leaving the server?) and the local Detail below.
import { useState, useEffect, useCallback, Fragment } from 'react';
import { getAuditLog } from '../api';
import { Shell }      from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { LogShippingStatus } from '../components/LogShipping';
import styles from './AuditLogPage.module.css';
import { DateField } from '../components/DateField';
import { useScrollRestore } from '../hooks/useScrollRestore';

// Entries per page; the API's limit.
const PAGE_SIZE = 50;

// 'switch_role' → 'switch role', for enum values shown as text.
const humanize = (s) => (s || '').replace(/_/g, ' ');

// A timestamp to the second, in the browser's locale and time zone.
function fmtWhen(iso) {
  if (!iso) return '—';
  const when = new Date(iso);
  return when.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

// No filters: the form's starting values and what Clear resets to.
const EMPTY = { entity_type: '', action: '', user: '', q: '', from: '', to: '' };

/**
 * The audit log page. No props.
 *
 * The filters are held twice on purpose: `form` follows the inputs as the
 * user types, `applied` is what was last queried, so nothing is fetched until
 * Apply (or Enter). Filters and page are in memory only, not the address, so
 * they reset when the page is left.
 * Other state: offset (the first row of the current page), data (the last
 * response, kept while the next loads so the table does not vanish), loading
 * (shows the thin bar), error (the API's message or a generic one, above the
 * table), expanded (the id of the one row whose details are open).
 */
export function AuditLogPage() {
  const [form,    setForm]    = useState(EMPTY);   // live input values
  const [applied, setApplied] = useState(EMPTY);   // filters actually queried
  const [offset,  setOffset]  = useState(0);

  const [data,    setData]    = useState(null);    // { rows, total, filters }
  const [loading, setLoading] = useState(true);
  useScrollRestore(!loading);   // Back from an item lands where you left the list
  const [error,   setError]   = useState('');
  const [expanded, setExpanded] = useState(null);

  // Fetch the current page for the applied filters. Rebuilt whenever
  // `applied` or `offset` changes, and the effect below runs when it is, so a
  // new filter or page fetches once. Responses are not cancelled: paging
  // quickly could let a slower, older response land last.
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await getAuditLog({ ...applied, limit: PAGE_SIZE, offset });
      setData(result);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load the audit log.');
    } finally {
      setLoading(false);
    }
  }, [applied, offset]);

  useEffect(() => { load(); }, [load]);

  // Apply the form's filters from the first page, closing any open row.
  function apply(e) {
    e?.preventDefault();
    setExpanded(null);
    setOffset(0);
    setApplied(form);
  }
  // Reset every filter and run the unfiltered query.
  function clearAll() {
    setExpanded(null);
    setOffset(0);
    setForm(EMPTY);
    setApplied(EMPTY);
  }

  const rows         = data?.rows ?? [];
  const total        = data?.total ?? 0;
  const entityTypes  = data?.filters?.entity_types ?? [];
  const actions      = data?.filters?.actions ?? [];
  // 1-based range shown in the pager ("Showing 51–100 of 340"). Newest first,
  // so moving the offset up goes to older entries.
  const from         = total === 0 ? 0 : offset + 1;
  const to           = Math.min(offset + PAGE_SIZE, total);
  const hasPrev      = offset > 0;
  const hasNext      = offset + PAGE_SIZE < total;

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Audit Log <HelpDot k="audit_log.title" placement="bottom" /></h1>
            <p className={styles.subtitle}>
              Append-only record of governance actions — who did what, to which entity, and when.
            </p>
          </div>
          <span className={styles.total}>{total.toLocaleString()} entr{total === 1 ? 'y' : 'ies'}</span>
        </div>
        <LogShippingStatus />

        <form className={styles.filters} onSubmit={apply}>
          <label className={styles.field}>
            <span>Entity</span>
            <select value={form.entity_type} onChange={e => setForm(f => ({ ...f, entity_type: e.target.value }))}>
              <option value="">All entities</option>
              {entityTypes.map(t => <option key={t} value={t}>{humanize(t)}</option>)}
            </select>
          </label>
          <label className={styles.field}>
            <span>Action</span>
            <select value={form.action} onChange={e => setForm(f => ({ ...f, action: e.target.value }))}>
              <option value="">All actions</option>
              {actions.map(a => <option key={a} value={a}>{humanize(a)}</option>)}
            </select>
          </label>
          <label className={styles.field}>
            <span>User / role</span>
            <input type="text" placeholder="name or role" value={form.user}
                   onChange={e => setForm(f => ({ ...f, user: e.target.value }))} />
          </label>
          <label className={styles.field}>
            <span>Text</span>
            <input type="text" placeholder="narrative or label" value={form.q}
                   onChange={e => setForm(f => ({ ...f, q: e.target.value }))} />
          </label>
          <label className={styles.field}>
            <span>From</span>
            <DateField value={form.from} onChange={e => setForm(f => ({ ...f, from: e.target.value }))} />
          </label>
          <label className={styles.field}>
            <span>To</span>
            <DateField value={form.to} onChange={e => setForm(f => ({ ...f, to: e.target.value }))} />
          </label>
          <div className={styles.filterBtns}>
            <button type="submit" className={styles.applyBtn}>Apply</button>
            <button type="button" className={styles.clearBtn} onClick={clearAll}>Clear</button>
          </div>
        </form>

        {error && <p className={styles.error}>{error}</p>}
        {loading && <div className={styles.loadingBar} />}

        {data && (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>When <HelpDot k="audit_log.col.when" placement="bottom" /></th>
                    <th>User <HelpDot k="audit_log.col.user" placement="bottom" /></th>
                    <th>Action <HelpDot k="audit_log.col.action" placement="bottom" /></th>
                    <th>Entity <HelpDot k="audit_log.col.entity" placement="bottom" /></th>
                    <th>Narrative <HelpDot k="audit_log.col.narrative" placement="bottom" /></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr><td colSpan={5} className={styles.empty}>No audit entries match these filters.</td></tr>
                  ) : rows.map(entry => {
                    // Clicking a row folds open its full record underneath.
                    const isOpen = expanded === entry.id;
                    return (
                      <Fragment key={entry.id}>
                        <tr className={styles.row} onClick={() => setExpanded(isOpen ? null : entry.id)}>
                          <td className={styles.when}>{fmtWhen(entry.created_at)}</td>
                          <td>
                            <span className={styles.userName}>{entry.user_name || <span className={styles.muted}>system</span>}</span>
                            {entry.user_role && <span className={styles.roleChip}>{humanize(entry.user_role)}</span>}
                          </td>
                          <td><span className={styles.actionChip}>{humanize(entry.action)}</span></td>
                          <td>
                            <span className={styles.entityType}>{humanize(entry.entity_type)}</span>
                            {entry.entity_label && <span className={styles.entityLabel}>{entry.entity_label}</span>}
                          </td>
                          <td className={styles.narrative}>{entry.human_narrative || <span className={styles.muted}>—</span>}</td>
                        </tr>
                        {isOpen && (
                          <tr className={styles.detailRow}>
                            <td colSpan={5}>
                              <dl className={styles.detail}>
                                <Detail label="Entity ID"      value={entry.entity_id} mono />
                                <Detail label="Field"          value={entry.field_name} />
                                <Detail label="Old value"      value={entry.old_value} />
                                <Detail label="New value"      value={entry.new_value} />
                                <Detail label="Changes"        value={entry.changes ? JSON.stringify(entry.changes, null, 2) : null} mono pre />
                                <Detail label="Effective role" value={entry.effective_role ? humanize(entry.effective_role) : null} />
                                <Detail label="Acting-as note" value={entry.acting_as_note} />
                                <Detail label="IP address"     value={entry.ip_address} mono />
                                <Detail label="User agent"     value={entry.user_agent} />
                              </dl>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className={styles.pager}>
              <span className={styles.pagerInfo}>
                {total === 0 ? 'No results' : `Showing ${from.toLocaleString()}–${to.toLocaleString()} of ${total.toLocaleString()}`}
              </span>
              <div className={styles.pagerBtns}>
                <button disabled={!hasPrev} onClick={() => setOffset(o => Math.max(0, o - PAGE_SIZE))}>← Newer</button>
                <button disabled={!hasNext} onClick={() => setOffset(o => o + PAGE_SIZE)}>Older →</button>
              </div>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}

/**
 * One label/value pair in an expanded row; renders nothing when the value is
 * empty, so each entry shows only the fields it has.
 * Props: label, value, mono (fixed-width font), pre (keep line breaks — the
 * JSON of `changes`).
 */
function Detail({ label, value, mono, pre }) {
  if (value == null || value === '') return null;
  return (
    <div className={styles.detailItem}>
      <dt>{label}</dt>
      <dd className={`${mono ? styles.mono : ''} ${pre ? styles.pre : ''}`}>{value}</dd>
    </div>
  );
}
