// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/SupplierRelationshipsTable.jsx — supplier relationships as a
// table. Used by pages/SupplierDetailPage.jsx and components/SuppliersPanel.jsx
// (the suppliers on a system's or component's page); supplierOwnerText is
// also tested in utils/supplierTypes.test.js. Borrows ScopesPage's table
// styles. No API calls.
import { HelpDot } from './HelpDot';
import { Link } from 'react-router-dom';
import { RatingChip } from './RatingChip';
import { supplierTypeLabel, supplierStatusLabel } from '../utils/supplierTypes';
import styles from '../pages/ScopesPage.module.css';

// Who is accountable, with the role named: the contracting department's IAO,
// or the SIRO when the department has none.
// r.owner_names and r.owner_is_siro_fallback come from the API, which
// derives the accountable person from the contracting department.
export function supplierOwnerText(r) {
  if (!r.owner_names) return '—';
  return r.owner_is_siro_fallback
    ? `${r.owner_names} — SIRO (${r.department_name} has no IAO)`
    : `${r.owner_names} — IAO, ${r.department_name}`;
}

// Supplier relationships as a table. `show` picks the first column: the supplier
// (on a system or component page) or what it touches (on the supplier's page).
// `onSelect`: a row chooses the relationship (the supplier's page, beside its
// picture); `selectedId` marks the chosen one.
// Other props: rows (relationships from GET /suppliers/:id or
// /suppliers/relationships); isExpert (criticality as a number, else a word);
// renderActions(row), optional, fills a last column with buttons.
export function SupplierRelationshipsTable({ rows, show = 'supplier', isExpert = false, renderActions = null, selectedId = null, onSelect = null }) {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th>{show === 'supplier'
            ? <>Supplier <HelpDot k="col.supplier" placement="bottom" /></>
            : <>Touches <HelpDot k="supplier_rel.col.touches" placement="bottom" /></>}</th>
          <th>Supplier type <HelpDot k="supplier_rel.col.type" placement="bottom" /></th>
          <th>Status <HelpDot k="supplier_rel.col.status" placement="bottom" /></th>
          <th>Contract <HelpDot k="supplier_rel.col.contract" placement="bottom" /></th>
          <th>Accountable <HelpDot k="supplier_rel.col.accountable" placement="bottom" /></th>
          <th>Criticality <HelpDot k="supplier_rel.col.criticality" placement="bottom" /></th>
          {renderActions && <th />}
        </tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.id} aria-selected={onSelect ? r.id === selectedId : undefined}
            className={onSelect ? (r.id === selectedId ? styles.rowChosen : styles.rowChoosable) : undefined}
            onClick={onSelect ? () => onSelect(r.id) : undefined}>
            <td>
              {show === 'supplier'
                ? <Link className={styles.name} to={`/suppliers/${r.supplier_id}`}>{r.supplier_name}</Link>
                : <span className={styles.name}>
                    {r.system_id && <Link to={`/systems/${r.system_id}`}>{r.system_name}</Link>}
                    {r.system_id && r.component_id && ' · '}
                    {r.component_id && <Link to={`/components/${r.component_id}`}>{r.component_name}</Link>}
                  </span>}
              {r.description && <span className={styles.note}>{r.description}</span>}
            </td>
            <td>{supplierTypeLabel(r.relationship_type)}</td>
            <td>{supplierStatusLabel(r.status)}</td>
            <td>
              {r.contract_url
                ? <a href={r.contract_url} target="_blank" rel="noreferrer">{r.contract_ref || 'contract'}</a>
                : (r.contract_ref || '—')}
              {(r.contract_start || r.contract_end) && (
                <span className={styles.note}>{r.contract_start || '…'} to {r.contract_end || 'open-ended'}</span>
              )}
            </td>
            <td>{supplierOwnerText(r)}</td>
            {/* figures_narrowed: an IAM or IAO is shown only their own department's
                systems, so the count says so. */}
            <td title={`Touches ${r.systems_touched} ${r.figures_narrowed ? 'of your department’s ' : ''}system${r.systems_touched === 1 ? '' : 's'}`}>
              <RatingChip value={r.max_impact} scale="impact" variant={isExpert ? 'number' : 'word'} />
            </td>
            {renderActions && <td className={styles.right}>{renderActions(r)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
