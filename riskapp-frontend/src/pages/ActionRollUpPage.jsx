// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/ActionRollUpPage.jsx — "Remediation roll-up": every open security-
// action item across the organisation, grouped by the control or component
// that needs work, with the systems where it is still to be done.
//
// URL: /remediation (the retired /verification redirects here). App.jsx
// requires the capability actions.read. Read-only: nothing is edited here;
// each item links to its action's page (/actions/:id). The API decides which
// rows a user sees (department scoping is server-side).
//
// API: getActionRollUp(mine) → GET /actions/roll-up (with ?mine=1 when "Only
// mine" is ticked), returning { controls: [...], components: [...] }, each row
// with a systems[] list of the open items.
//
// Built from Shell, BackButton, Spinner, HelpDot and TypeBadge, plus the local
// Section and ElementCard below.
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getActionRollUp } from '../api';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { Spinner } from '../components/Spinner';
import { HelpDot } from '../components/HelpDot';
import styles from './ActionRollUpPage.module.css';
import { TypeBadge } from '../components/ComponentPill';
import FoldChevron from '../components/FoldChevron';

// The cross-system remediation view (docs/security-actions.md, decision #2):
// open action items grouped by control/component and its library owner — the
// systems where each still needs work. Derived from GET /actions/roll-up.
//
// KIND_LABEL: an item's change_kind (from the database) → the verb shown.
const KIND_LABEL = {
  control_add: 'Add', control_improve: 'Improve',
  component_add: 'Add', component_improve: 'Improve',
};

/**
 * The roll-up page. No props.
 *
 * State: data (the API response, null until the first load), mine (the
 * "Only mine" tick — not kept in the address, so it resets on Back), loading,
 * and error (the API's error text or a generic line, shown above the list).
 */
export function ActionRollUpPage() {
  const [data, setData]       = useState(null);
  const [mine, setMine]       = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState('');

  // Fetch on first render and again whenever "Only mine" is toggled. The
  // cancelled flag stops a slow earlier response overwriting a newer one if
  // the box is ticked and unticked quickly.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getActionRollUp(mine)
      .then(result => { if (!cancelled) { setData(result); setError(''); } })
      .catch(err => { if (!cancelled) setError(err.response?.data?.error || 'Failed to load.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mine]);

  // Loaded, and nothing open in either list (an empty list hides its own section).
  const empty = data && data.controls.length === 0 && data.components.length === 0;

  return (
    <Shell>
      <BackButton />
      <div className={styles.header}>
        <h1 className={styles.title}>Remediation roll-up <HelpDot k="action_rollup.title" placement="bottom" /></h1>
        <label className={styles.mineToggle}>
          <input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} />
          Only mine
        </label>
      </div>
      <p className={styles.sub}>
        Open security-action items grouped by control / component and its owner — the systems where each still needs work.
      </p>
      {error && <p className={styles.err}>{error}</p>}
      {loading ? <Spinner />
        : empty ? <p className={styles.empty}>No open remediation items{mine ? ' assigned to you' : ''}.</p>
        : data && (
          <>
            <Section title="Controls" rows={data.controls} kind="control" helpKey="action_rollup.controls" />
            <Section title="Components" rows={data.components} kind="component" helpKey="action_rollup.components" />
          </>
        )}
    </Shell>
  );
}

/**
 * One list (Controls or Components): a heading with its count, then a card
 * per element. Renders nothing when the list is empty.
 * Props: title, rows (from the API), kind ('control' | 'component', which
 * decides which id is the row's key), helpKey and helpPlacement for the ⓘ.
 */
function Section({ title, rows, kind, helpKey, helpPlacement = 'bottom' }) {
  if (!rows.length) return null;
  return (
    <section className={styles.section}>
      <h2 className={styles.h2}>{title} <span className={styles.count}>{rows.length}</span>{helpKey && <HelpDot k={helpKey} placement={helpPlacement} />}</h2>
      {rows.map(row => (
        <ElementCard key={kind === 'control' ? row.control_id : row.component_id} row={row} kind={kind} />
      ))}
    </section>
  );
}

// A due date as "3 Dec 2026"; null when there is none.
const fmtDate = (d) => d
  ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  : null;

// Who is doing the work. The catalogue's library owner is shown when one is
// set — it is on no control today (controls.owner_user_id is NULL on all of
// them, and components have none by design), so the header used to read
// "owner: —" on every row. The people named on the items are the answer.
function responsibleLabel(row) {
  if (row.library_owner?.name) return `owner: ${row.library_owner.name}`;
  // Distinct people named on the items, in the order the API lists them.
  const names = [...new Set(row.systems.map(item => item.item_owner?.name).filter(Boolean))];
  if (!names.length) return 'no one named';
  return names.length <= 2 ? `responsible: ${names.join(', ')}` : `responsible: ${names[0]} +${names.length - 1}`;
}

// systems_count counts ITEMS; two actions can plan the same element on the same
// system, which read as "2 systems" beside one system named twice.
function countLabel(row) {
  const items = row.systems.length;
  const systems = new Set(row.systems.map(item => item.system_id)).size;
  if (items === systems) return `${systems} system${systems !== 1 ? 's' : ''}`;
  return `${items} items on ${systems} system${systems !== 1 ? 's' : ''}`;
}

/**
 * One control or component: a header button that folds open the list of its
 * open items, one line per item (system, status, who, which action, due date).
 * Props: row (one element from the API, with systems[] = its items — despite
 * the name each entry is an ITEM, see countLabel), kind ('control' | 'component').
 * State: open — whether the item list is shown; each card folds on its own.
 */
function ElementCard({ row, kind }) {
  const [open, setOpen] = useState(false);
  const name  = kind === 'control' ? row.title : row.name;
  return (
    <div className={styles.card}>
      <button type="button" className={styles.cardHead} onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <FoldChevron open={open} />
        {kind === 'control' && row.framework_ref && <span className={styles.ref}>{row.framework_ref}</span>}
        {kind === 'component' && <span className={styles.ctype}><TypeBadge type={row.component_type} variant="text" /></span>}
        <span className={styles.name}>{name}</span>
        <span className={styles.owner}>{responsibleLabel(row)}</span>
        <span className={styles.sysCount}>{countLabel(row)}</span>
      </button>
      {open && (
        <ul className={styles.sysList}>
          {row.systems.map(item => (
            <li key={item.item_id}>
              <Link to={`/actions/${item.action_id}`} className={styles.sysRow}
                title="Open the security action this item belongs to">
                <span className={styles.kind}>{KIND_LABEL[item.change_kind]}</span>
                <span className={styles.sysName}>{item.system_name}</span>
                <span className={styles.status}>{item.status}</span>
                <span className={styles.itemOwner}>{item.item_owner ? `→ ${item.item_owner.name}` : 'no one named'}</span>
                <span className={styles.actionRef}>
                  {item.action_title}
                  {item.target_date && (
                    <span className={item.is_overdue ? styles.overdue : styles.due}>
                      {' '}· due {fmtDate(item.target_date)}{item.is_overdue ? ' — overdue' : ''}
                    </span>
                  )}
                  <span className={styles.chev}> ›</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
