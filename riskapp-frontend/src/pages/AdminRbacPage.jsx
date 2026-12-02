'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/AdminRbacPage.jsx — "Access Control": who holds which role, the
// two-factor requirement, department isolation, the separation-of-duties
// rules, and which capabilities each role grants.
//
// URL: /admin/rbac. App.jsx requires the capability admin.manage (admin);
// every API route below checks the same and is the real authority. On your
// own row the primary role is disabled and extra roles cannot be added or
// removed (the API refuses changes to yourself as well).
//
// API: getAdminRbac (GET /admin/rbac → { roles, capabilities, matrix,
// sod_rules, department_isolation }), getAdminUsers (GET /admin/users),
// patchAdminUser (PATCH /admin/users/:id, the primary role), addUserRole /
// removeUserRole (POST / DELETE /admin/users/:id/roles[/:role]),
// putRolePermissions (PUT /admin/rbac/role-permissions/:role — the role's
// whole grant list at once), patchSodRule (PATCH /admin/rbac/sod-rules/:key,
// with a required reason), patchDepartmentIsolation (PATCH
// /admin/rbac/department-isolation). Two-factor is its own component.
//
// Built from Shell, BackButton, HelpDot and TwoFactorSetting.
import { useState, useEffect, useMemo } from 'react';
import {
  getAdminRbac, putRolePermissions, patchSodRule, patchDepartmentIsolation,
  getAdminUsers, patchAdminUser, addUserRole, removeUserRole,
} from '../api';
import { Shell }      from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { useAuth }    from '../context/AuthContext';
import { HelpDot } from '../components/HelpDot';
import { TwoFactorSetting } from '../components/TwoFactorSetting';
import styles from './AdminRbacPage.module.css';

// Machine identities: never assignable to a person, never a row in the role
// editor. ai_agent predates this; soc_integration joined in v111.
const SYSTEM_ROLES = new Set(['ai_agent', 'soc_integration']);

// Exported for AdminRbacPage.test.jsx — do not rename.
// Pure: group the capability catalogue by resource, preserving sorted order.
export function groupByResource(capabilities) {
  const groups = new Map();
  for (const cap of [...capabilities].sort((a, b) => a.key.localeCompare(b.key))) {
    if (!groups.has(cap.resource)) groups.set(cap.resource, []);
    groups.get(cap.resource).push(cap);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

// 'risk_analyst' → 'risk analyst'.
const prettyRole = (r) => r.replace(/_/g, ' ');

/**
 * The access control page. No props.
 *
 * State:
 *   data, loading, error — the RBAC configuration; a load error replaces the page
 *   users, usersErr      — the account list for the Users & roles table, and
 *                          the last error from a role change there (one line
 *                          for the whole table)
 *   role                 — the role open in the Role permissions editor
 *   grants               — that role's edits in progress, { capability_key: scope };
 *                          nothing is sent until Save
 *   dirty, saveMsg, saveErr — whether there are unsaved edits, and the result
 *                          of the last save
 *   sodPending           — the one SoD rule being switched, waiting for its reason
 */
export function AdminRbacPage() {
  const { refreshCapabilities, user } = useAuth();
  const selfId = user?.id;

  const [data,    setData]    = useState(null);
  const [users,   setUsers]   = useState([]);
  const [usersErr, setUsersErr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState(null);

  const [role,    setRole]    = useState(null);
  const [grants,  setGrants]  = useState({});   // { capability_key: scope } for the selected role
  const [dirty,   setDirty]   = useState(false);
  const [saveMsg, setSaveMsg] = useState(null);
  const [saveErr, setSaveErr] = useState(null);

  // Fill the editor with a role's saved grants from an RBAC response, and
  // clear the unsaved flag and messages. Takes the response as an argument
  // because it is called straight after setData, before state has updated.
  function loadRoleGrants(rbac, roleName) {
    const map = {};
    for (const grant of rbac.matrix[roleName] || []) map[grant.capability_key] = grant.scope;
    setGrants(map);
    setDirty(false);
    setSaveMsg(null);
    setSaveErr(null);
  }

  // Load the configuration and accounts, and open the editor on the first
  // role a person can hold (machine roles are skipped).
  async function load() {
    setLoading(true); setError(null);
    try {
      const [rbac, userList] = await Promise.all([getAdminRbac(), getAdminUsers()]);
      setData(rbac);
      setUsers(userList);
      const first = (rbac.roles || []).find((roleName) => !SYSTEM_ROLES.has(roleName)) || rbac.roles[0];
      setRole(first);
      loadRoleGrants(rbac, first);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load RBAC configuration.');
    } finally {
      setLoading(false);
    }
  }

  // Users & roles table: change a primary role, or add / remove an extra
  // role. Each updates only that row from the API's reply; a refusal (for
  // example a separation-of-duties rule) shows above the table.
  async function changePrimaryRole(u, newRole) {
    setUsersErr(null);
    try {
      await patchAdminUser(u.id, { role: newRole });
      setUsers((prev) => prev.map((other) => (other.id === u.id ? { ...other, role: newRole } : other)));
    } catch (err) { setUsersErr(err.response?.data?.error || 'Could not change role.'); }
  }
  async function grantRole(u, newRole) {
    if (!newRole) return;
    setUsersErr(null);
    try {
      const res = await addUserRole(u.id, newRole);
      setUsers((prev) => prev.map((other) => (other.id === u.id ? { ...other, additional_roles: res.additional_roles } : other)));
    } catch (err) { setUsersErr(err.response?.data?.error || 'Could not grant role.'); }
  }
  async function revokeRole(u, roleName) {
    setUsersErr(null);
    try {
      const res = await removeUserRole(u.id, roleName);
      setUsers((prev) => prev.map((other) => (other.id === u.id ? { ...other, additional_roles: res.additional_roles } : other)));
    } catch (err) { setUsersErr(err.response?.data?.error || 'Could not revoke role.'); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- load once on mount
  useEffect(() => { load(); }, []);

  // The capability catalogue as [resource, capabilities[]] pairs, for the editor.
  const capGroups = useMemo(() => (data ? groupByResource(data.capabilities) : []), [data]);

  // Open another role in the editor. Unsaved edits to the previous role are
  // dropped without a warning.
  function selectRole(roleName) { setRole(roleName); loadRoleGrants(data, roleName); }

  // Tick or untick a capability for the role being edited. A new grant
  // starts as all departments; setScope narrows it.
  function toggleCap(key) {
    setGrants((prev) => {
      const next = { ...prev };
      if (key in next) delete next[key];
      else next[key] = 'all_depts';
      return next;
    });
    setDirty(true); setSaveMsg(null);
  }

  function setScope(key, scope) {
    setGrants((prev) => ({ ...prev, [key]: scope }));
    setDirty(true); setSaveMsg(null);
  }

  // Send the role's whole grant list (it replaces the old one), then refill
  // the editor from the grants the API returns, so it shows what was stored.
  async function saveRole() {
    setSaveErr(null);
    try {
      const payload = Object.entries(grants).map(([capability_key, scope]) => ({ capability_key, scope }));
      const res = await putRolePermissions(role, payload);
      setData((prev) => ({ ...prev, matrix: { ...prev.matrix, [role]: res.grants } }));
      loadRoleGrants({ ...data, matrix: { ...data.matrix, [role]: res.grants } }, role);
      setSaveMsg('Saved — applied live.');
      refreshCapabilities?.(); // our own nav may change if we edited our active role
    } catch (err) {
      setSaveErr(err.response?.data?.error || 'Save failed.');
    }
  }

  // A rule is changed only with a reason, which is audited (H-22): ticking the
  // box opens the reason under the rule; nothing is saved until it is given.
  const [sodPending, setSodPending] = useState(null);   // { key, enabled, reason, error }

  // Send the pending rule change with its reason. On success the rule is
  // replaced by the API's copy (which carries who changed it, when, and why);
  // on failure the error shows under the reason box and the box stays open.
  async function saveSod() {
    const { key, enabled, reason } = sodPending;
    try {
      const res = await patchSodRule(key, enabled, reason);
      setData((prev) => ({ ...prev, sod_rules: prev.sod_rules.map((rule) => (rule.key === key ? res : rule)) }));
      setSodPending(null);
    } catch (err) {
      setSodPending((p) => ({ ...p, error: err.response?.data?.error || 'The rule was not changed.' }));
    }
  }

  // Switch department isolation. A failure is swallowed: the checkbox
  // simply stays as it was, with no message.
  async function toggleIsolation(enabled) {
    try {
      const res = await patchDepartmentIsolation(enabled);
      setData((prev) => ({ ...prev, department_isolation: res.department_isolation }));
    } catch { /* no-op */ }
  }

  return (
    <Shell>
      <div className={styles.page}>
        <div className={styles.pageHeader}>
          <BackButton />
          <h1 className={styles.heading}>Access Control <HelpDot k="rbac.title" placement="bottom" /></h1>
        </div>
        <p className={styles.intro}>
          Configure which roles can perform which actions, separation-of-duties rules,
          and whether departments are isolated. Changes apply immediately.
        </p>

        {loading && <div className={styles.loadingBar} />}
        {!loading && error && <p className={styles.errorMsg}>{error}</p>}

        {!loading && !error && data && (
          <>
            {/* Users & roles */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>Users &amp; roles <HelpDot k="rbac.users_roles" placement="bottom" /></h2>
              {usersErr && <p className={styles.errorMsg}>{usersErr}</p>}
              <table className={styles.userTable}>
                <thead>
                  <tr>
                    <th>User <HelpDot k="rbac.col.user" placement="bottom" /></th>
                    <th>Primary role <HelpDot k="rbac.col.primary_role" placement="bottom" /></th>
                    <th>Additional roles <HelpDot k="rbac.col.additional_roles" placement="bottom" /></th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const isSelf = u.id === selfId;
                    const assignable = data.roles.filter((roleName) => !SYSTEM_ROLES.has(roleName));
                    const addable = assignable.filter((roleName) => roleName !== u.role && !(u.additional_roles || []).includes(roleName));
                    return (
                      <tr key={u.id} className={u.is_active ? '' : styles.inactiveRow}>
                        <td>
                          <div className={styles.userName}>
                            {u.full_name}{!u.is_active && <span className={styles.inactiveTag}>inactive</span>}
                          </div>
                          <div className={styles.userEmail}>{u.email}</div>
                        </td>
                        <td>
                          <select
                            className={styles.scopeSelect}
                            value={u.role}
                            disabled={isSelf}
                            title={isSelf ? "You can't change your own role here" : ''}
                            onChange={(e) => changePrimaryRole(u, e.target.value)}
                          >
                            {assignable.map((roleName) => <option key={roleName} value={roleName}>{prettyRole(roleName)}</option>)}
                          </select>
                        </td>
                        <td>
                          <div className={styles.roleChips}>
                            {(u.additional_roles || []).map((roleName) => (
                              <span key={roleName} className={styles.roleChip}>
                                {prettyRole(roleName)}
                                {!isSelf && (
                                  <button className={styles.chipX} title="Revoke" onClick={() => revokeRole(u, roleName)}>×</button>
                                )}
                              </span>
                            ))}
                            {!isSelf && addable.length > 0 && (
                              <select
                                className={styles.addRole}
                                value=""
                                onChange={(e) => { grantRole(u, e.target.value); e.target.value = ''; }}
                              >
                                <option value="">+ add role</option>
                                {addable.map((roleName) => <option key={roleName} value={roleName}>{prettyRole(roleName)}</option>)}
                              </select>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            {/* Two-factor sign-in required for everyone (H-05, v187) */}
            <TwoFactorSetting />

            {/* Department isolation */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>Department isolation <HelpDot k="rbac.department_isolation" placement="bottom" /></h2>
              <label className={styles.switchRow}>
                <input
                  type="checkbox"
                  checked={data.department_isolation}
                  onChange={(e) => toggleIsolation(e.target.checked)}
                />
                <span>
                  {data.department_isolation
                    ? 'On — department-scoped roles see only their own department.'
                    : 'Off — every role sees all departments (spreadsheet mode).'}
                </span>
              </label>
            </section>

            {/* Separation of duties */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>Separation of duties <HelpDot k="rbac.sod" placement="bottom" /></h2>
              <ul className={styles.sodList}>
                {data.sod_rules.map((rule) => (
                  <li key={rule.key} className={styles.sodItem}>
                    <label className={styles.switchRow}>
                      <input
                        type="checkbox"
                        // While a change waits for its reason the box shows the new
                        // value, and the other rules are locked until it is saved
                        // or cancelled.
                        checked={sodPending?.key === rule.key ? sodPending.enabled : rule.enabled}
                        disabled={!!sodPending && sodPending.key !== rule.key}
                        onChange={(e) => setSodPending({ key: rule.key, enabled: e.target.checked, reason: '', error: null })}
                      />
                      <span>
                        <code className={styles.code}>{rule.key}</code> — {rule.description}
                        {' '}<strong>{rule.enabled ? 'On' : 'Off'}</strong>
                      </span>
                    </label>
                    {rule.changed_at && (
                      <div className={styles.sodChanged}>
                        Switched {rule.enabled ? 'on' : 'off'} by {rule.changed_by_name || 'a former user'} on{' '}
                        {new Date(rule.changed_at).toLocaleDateString()}: {rule.change_reason}
                      </div>
                    )}
                    {sodPending?.key === rule.key && (
                      <div className={styles.sodReason}>
                        <label>
                          Why are you switching this rule {sodPending.enabled ? 'on' : 'off'}? (recorded in the audit log)
                          <textarea rows={2} value={sodPending.reason}
                            onChange={(e) => setSodPending((p) => ({ ...p, reason: e.target.value }))} />
                        </label>
                        <div className={styles.sodReasonButtons}>
                          <button className={styles.saveBtn} disabled={!sodPending.reason.trim()} onClick={saveSod}>
                            Switch {sodPending.enabled ? 'on' : 'off'}
                          </button>
                          <button type="button" className={styles.cancelBtn} onClick={() => setSodPending(null)}>Cancel</button>
                        </div>
                        {sodPending.error && <p className={styles.errorMsg}>{sodPending.error}</p>}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            {/* Role permissions matrix (per role) */}
            <section className={styles.card}>
              <div className={styles.roleEditorHead}>
                <h2 className={styles.cardTitle}>Role permissions <HelpDot k="rbac.role_permissions" placement="bottom" /></h2>
                <label className={styles.roleSelect}>
                  Role:&nbsp;
                  <select value={role || ''} onChange={(e) => selectRole(e.target.value)}>
                    {data.roles.filter((roleName) => !SYSTEM_ROLES.has(roleName)).map((roleName) => (
                      <option key={roleName} value={roleName}>{prettyRole(roleName)}</option>
                    ))}
                  </select>
                </label>
                <button className={styles.saveBtn} onClick={saveRole} disabled={!dirty}>
                  {dirty ? 'Save changes' : 'Saved'}
                </button>
                {saveMsg && <span className={styles.saveMsg}>{saveMsg}</span>}
                {saveErr && <span className={styles.errorMsg}>{saveErr}</span>}
              </div>

              {capGroups.map(([resource, caps]) => (
                <div key={resource} className={styles.resourceGroup}>
                  <h3 className={styles.resourceLabel}>{resource} <HelpDot k="rbac.resource" placement="bottom" /></h3>
                  {caps.map((cap) => {
                    const granted = cap.key in grants;
                    return (
                      <div key={cap.key} className={styles.capRow}>
                        <label className={styles.capLabel}>
                          <input type="checkbox" checked={granted} onChange={() => toggleCap(cap.key)} />
                          <code className={styles.code}>{cap.key}</code>
                          <span className={styles.capDesc}>{cap.description}</span>
                        </label>
                        {/* Only a capability marked dept_scopable can be narrowed to the
                            holder's own department. */}
                        {granted && cap.dept_scopable && (
                          <select
                            className={styles.scopeSelect}
                            value={grants[cap.key]}
                            onChange={(e) => setScope(cap.key, e.target.value)}
                            // Only the reports read this choice; elsewhere the role decides which
                            // records it sees (H-23, parked by the owner 2026-12-01). Said here
                            // so an admin is not misled into thinking it narrows every page.
                            title="Honoured by the reports only. Elsewhere, which records a role sees is fixed by the role and by department isolation."
                          >
                            <option value="all_depts">all departments</option>
                            <option value="own_dept">own department</option>
                          </select>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </section>
          </>
        )}
      </div>
    </Shell>
  );
}
