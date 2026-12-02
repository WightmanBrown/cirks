// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/ScopesPage.jsx
//
// The list of scopes at /scopes, with a form to create one. A scope is a
// named set of systems that a control objective can be narrowed to (see the
// comment above the component). Each row links to /scopes/:id.
// Access: any signed-in user reaches the route. Reading needs controls.read
//   (the API checks it; without it the page shows "Could not load scopes.").
//   Creating needs scopes.manage (admin, CISO and SIRO by default,
//   migration 0126); without it the form is hidden and a read-only badge
//   shows.
// API: GET /scopes (getScopes) returns { scopes: [{ id, name, description,
//   system_count, objective_count }], organisation_system_count };
//   POST /scopes (createScope).
// Built from: Shell, BackButton, HelpDot, ReadOnlyBadge, SortableTh, with
//   sorting from useTableSort and the sort column kept in the address
//   (useUrlSortState), so Back returns to the same order.

import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { getScopes, createScope } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { HelpDot } from '../components/HelpDot';
import { BackButton } from '../components/BackButton';
import { ReadOnlyBadge } from '../components/ReadOnlyBadge';
import { SortableTh } from '../components/SortableTh';
import { useTableSort } from '../hooks/useTableSort';
import { useUrlSortState } from '../hooks/useUrlState';

// Column key → value, for sorting the scopes by a header (useTableSort). The
// whole-organisation row is not a scope and stays first.
// Exported for ScopesPage.sort.test.jsx; the keys are the `column` names on
// the SortableTh headers below.
export const SCOPE_ACCESSORS = {
  scope:      (s) => s.name,
  systems:    (s) => s.system_count,
  objectives: (s) => s.objective_count,
};
// (This import sits below the constant; imports are hoisted, so it still
// loads first.)
import styles from './ScopesPage.module.css';

// Scopes (v126): named sets of systems in which a control objective can apply —
// e.g. the cardholder data environment. The whole organisation is the default and
// needs no scope. Drawing one is a governance statement: scopes.manage.
//
// State: `data` is the API reply (null until loaded); `error` is shown above
// the table for both load and create failures; `name`/`desc` are the create
// form; `busy` disables the button while a create is in flight.
export function ScopesPage() {
  const { hasCapability } = useAuth();
  const canManage = hasCapability('scopes.manage');
  const [data, setData]   = useState(null);
  const [error, setError] = useState('');
  const [name, setName]   = useState('');
  const [desc, setDesc]   = useState('');
  const [busy, setBusy]   = useState(false);

  const sortState = useUrlSortState();
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(data?.scopes || [], { accessors: SCOPE_ACCESSORS, state: sortState });
  const sortProps = { sortKey, sortDir, onSort: toggleSort };

  // (Re)load the list; called on mount and after a create.
  const load = useCallback(async () => {
    try { setData(await getScopes()); setError(''); }
    catch { setError('Could not load scopes.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Submit the create form. A blank name is refused here before calling the
  // API; the API's own error text (e.g. a duplicate name) is shown if it
  // refuses. The name is sent as typed, not trimmed.
  async function create(e) {
    e.preventDefault();
    if (!name.trim()) { setError('A scope needs a name.'); return; }
    setBusy(true); setError('');
    try {
      await createScope({ name, description: desc });
      setName(''); setDesc('');
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'The scope was not created.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Scopes <HelpDot k="scopes.title" placement="bottom" /></h1>
            <p className={styles.desc}>
              Where a control objective applies. By default an adopted objective applies to the
              <b> whole organisation</b> — every active system. A scope narrows it to a named set of
              systems, such as the cardholder data environment for PCI-DSS. A system can be in several scopes.
            </p>
          </div>
          {!canManage && <ReadOnlyBadge reason="Drawing scopes needs the scopes.manage capability (CISO, SIRO, admin)." />}
        </div>

        {error && <div className={styles.error} role="alert">{error}</div>}

        {canManage && (
          <form className={styles.create} onSubmit={create}>
            <input className={styles.input} value={name} onChange={e => setName(e.target.value)}
                   placeholder="New scope, e.g. Cardholder data environment" aria-label="Scope name" maxLength={200} />
            <input className={styles.input} value={desc} onChange={e => setDesc(e.target.value)}
                   placeholder="What it covers (optional)" aria-label="Scope description" />
            <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create scope'}</button>
          </form>
        )}

        {data && (
          <table className={styles.table}>
            <thead>
              <tr>
                <SortableTh column="scope" {...sortProps} helpKey="scopes.col.scope">Scope</SortableTh>
                <SortableTh column="systems" {...sortProps} helpKey="scopes.col.systems">Systems</SortableTh>
                <SortableTh column="objectives" {...sortProps} helpKey="scopes.col.objectives">Objectives narrowed to it</SortableTh>
              </tr>
            </thead>
            <tbody>
              <tr className={styles.orgRow}>
                <td>
                  <span className={styles.name}>Whole organisation</span>
                  <span className={styles.note}>The default — every active system. Not editable.</span>
                </td>
                <td>{data.organisation_system_count}</td>
                <td className={styles.muted}>every adopted objective not narrowed to a scope</td>
              </tr>
              {sorted.map(s => (
                <tr key={s.id}>
                  <td>
                    <Link className={styles.name} to={`/scopes/${s.id}`}>{s.name}</Link>
                    {s.description && <span className={styles.note}>{s.description}</span>}
                  </td>
                  <td>{s.system_count}</td>
                  <td>{s.objective_count}</td>
                </tr>
              ))}
              {data.scopes.length === 0 && (
                <tr><td colSpan={3} className={styles.muted}>No scopes yet — every adopted objective applies to the whole organisation.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </Shell>
  );
}
