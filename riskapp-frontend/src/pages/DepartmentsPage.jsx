// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/DepartmentsPage.jsx — "Organisation": the list of departments.
// URL: /departments (Business Architecture → Organisation in the menu).
// Who: any signed-in user can see the list (plain ProtectedRoute in App.jsx).
// Only a user with departments.write sees "+ New Department"; the API
// (POST /departments) checks the same capability and is the real authority.
// This is the one place departments are created; each row opens
// DepartmentDetailPage, where they are edited and removed.
// API: getDepartments (GET /departments, with per-department counts and the
// IAO/IAM names); createDepartment (POST /departments).
// Built from: Shell, BackButton, SortableTh + useTableSort (clickable column
// sorting), NewDepartmentModal (below), HelpDot.
import { HelpDot } from '../components/HelpDot';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { getDepartments, createDepartment } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { SortableTh } from '../components/SortableTh';
import { useTableSort } from '../hooks/useTableSort';
import styles from './DepartmentsPage.module.css';

// Column key → value accessor, for interactive header sorting (see useTableSort).
const DEPT_ACCESSORS = {
  name:     (d) => d.name,
  iao:      (d) => d.iao_names,
  iam:      (d) => d.iam_names,
  assets:   (d) => d.information_asset_count,
  systems:  (d) => d.system_count,
  services: (d) => d.service_count,
  tables:   (d) => d.impact_table_count,
  risks:    (d) => d.active_risk_count,
};
// The order before the user clicks a column heading: by name, A to Z.
const byDeptName = (a, b) => a.name.localeCompare(b.name);

// The "New Department" pop-up form. Props: onClose (cancel, or a click on the
// dimmed background), onCreated(newDepartment) once the API has created it.
// There is no Owner field: a department's owner is whoever holds the
// Information Asset Owner role with it on their account, so the form says so
// and links to Account Management (2026-12-09). Keeps the form fields, a saving flag
// (disables the button against double submission) and an error message,
// which is the API's own text when it sends one (e.g. a duplicate name).
function NewDepartmentModal({ onClose, onCreated }) {
  const [name, setName]   = useState('');
  const [desc, setDesc]   = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) { setError('Name is required'); return; }
    setSaving(true); setError('');
    try {
      const result = await createDepartment({
        name: name.trim(),
        // Blank optional fields are left out of the request rather than sent empty.
        description: desc.trim() || undefined,
      });
      onCreated(result);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create department');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <h2 className={styles.modalTitle}>New Department <HelpDot k="departments.new_modal" placement="bottom" /></h2>
        <form onSubmit={handleSubmit}>
          <label className={styles.fieldLabel}>
            Name
            <input className={styles.input} value={name} onChange={e => setName(e.target.value)} autoFocus />
          </label>
          <label className={styles.fieldLabel}>
            Description
            <textarea className={styles.textarea} value={desc} onChange={e => setDesc(e.target.value)} rows={3} />
          </label>
          <p className={styles.fieldNote}>
            <b>Its owner</b> is whoever has the Information Asset Owner role and this department on
            their account. Once the department exists, set that on{' '}
            <Link to="/admin/users">Account Management</Link>. Until then, the SIRO stands in as the owner of its risks.
          </p>
          {error && <p className={styles.error}>{error}</p>}
          <div className={styles.modalActions}>
            <button type="button" onClick={onClose} className={styles.btnSecondary}>Cancel</button>
            <button type="submit" disabled={saving} className={styles.btnPrimary}>
              {saving ? 'Creating…' : 'Create Department'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// The page. No props. Keeps the department list,
// loading/error state, the search text (in memory only, not in the address)
// and whether the new-department pop-up is open.
export function DepartmentsPage() {
  const { hasCapability } = useAuth();
  const navigate = useNavigate();
  const [depts, setDepts]     = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState('');
  const [search, setSearch]   = useState('');
  const [showAdd, setShowAdd] = useState(false);

  // Shows the New Department button.
  const canManage = hasCapability('departments.write');

  useEffect(() => {
    getDepartments()
      .then(setDepts)
      .catch(err => setError(err.response?.data?.error || 'Failed to load departments'))
      .finally(() => setLoading(false));
  }, []);

  // Case-insensitive name search, then the user's chosen sort on top.
  const filtered = useMemo(() => depts.filter(d =>
    !search || d.name.toLowerCase().includes(search.toLowerCase())), [depts, search]);

  const { sorted, sortKey, sortDir, toggleSort } =
    useTableSort(filtered, { accessors: DEPT_ACCESSORS, defaultCompare: byDeptName });
  const sortProps = { sortKey, sortDir, onSort: toggleSort };

  // After creating, go straight to the new department's page to fill it in.
  function handleCreated(result) {
    setShowAdd(false);
    navigate(`/departments/${result.id}`);
  }

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>Organisation <HelpDot k="departments.title" placement="bottom" /></h1>
            {!loading && (
              <span className={styles.subtitle}>
                {sorted.length} department{sorted.length !== 1 ? 's' : ''}
              </span>
            )}
          </div>
          {canManage && (
            <button className={styles.btnPrimary} onClick={() => setShowAdd(true)}>
              + New Department
            </button>
          )}
        </div>

        <div className={styles.filterBar}>
          <input
            className={styles.searchInput}
            placeholder="Search departments…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        {loading && <p className={styles.muted}>Loading…</p>}
        {error   && <p className={styles.errorMsg}>{error}</p>}

        {!loading && !error && (
          sorted.length === 0
            ? <p className={styles.muted}>No departments found.</p>
            : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <SortableTh column="name" {...sortProps} helpKey="col.name">Name</SortableTh>
                      <SortableTh column="iao" className={styles.colOptional} {...sortProps} helpKey="departments.col.iao">Owner (IAO)</SortableTh>
                      <SortableTh column="iam" className={styles.colOptional} {...sortProps} helpKey="departments.col.iam">Manager (IAM)</SortableTh>
                      <SortableTh column="assets" className={styles.colNum} {...sortProps} helpKey="departments.col.assets">Assets</SortableTh>
                      <SortableTh column="systems" className={styles.colNum} {...sortProps} helpKey="departments.col.systems">Systems</SortableTh>
                      <SortableTh column="services" className={styles.colNum} {...sortProps} helpKey="departments.col.services">Services</SortableTh>
                      <SortableTh column="tables" className={styles.colNum} {...sortProps} helpKey="departments.col.impact_tables">Impact tables</SortableTh>
                      <SortableTh column="risks" className={styles.colNum} {...sortProps} helpKey="departments.col.active_risks">Active risks</SortableTh>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map(d => (
                      <tr
                        key={d.id}
                        className={styles.row}
                        onClick={() => navigate(`/departments/${d.id}`)}
                      >
                        <td className={styles.nameCell}>{d.name}</td>
                        <td className={styles.colOptional}>
                          {d.iao_names || (
                            <span className={styles.roleMissing} title="Systems and assets created for this department will have no owner until an Information Asset Owner is assigned">
                              No IAO
                            </span>
                          )}
                        </td>
                        <td className={styles.colOptional}>
                          {d.iam_names || <span className={styles.roleMissing} title="No Information Asset Manager assigned">No IAM</span>}
                        </td>
                        <td className={styles.countCell}>{d.information_asset_count}</td>
                        <td className={styles.countCell}>{d.system_count}</td>
                        <td className={styles.countCell}>{d.service_count}</td>
                        <td className={styles.countCell}>{d.impact_table_count}</td>
                        <td className={styles.countCell}>
                          {d.active_risk_count > 0
                            ? <span className={styles.riskCount}>{d.active_risk_count}</span>
                            : <span className={styles.muted}>0</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
        )}

        {showAdd && (
          <NewDepartmentModal
            onClose={() => setShowAdd(false)}
            onCreated={handleCreated}
          />
        )}
      </div>
    </Shell>
  );
}
