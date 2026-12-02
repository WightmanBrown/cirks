'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/AccountManagementPage.jsx — the admin's list of user accounts:
// create an account, change a person's name, role, department or active
// flag, set or reset a password, lift a sign-in hold, and clear two-factor.
//
// URL: /admin/users. App.jsx requires the capability admin.manage (admin);
// every API route below checks the same and is the real authority. Your own
// row is shown but its role, department and active flag are disabled (the
// API also refuses a PATCH to yourself — the self-edit pattern in CLAUDE.md).
//
// API: getAdminUsers (GET /admin/users), getDepartments (GET /departments),
// createUser (POST /admin/users), patchAdminUser (PATCH /admin/users/:id —
// one field at a time; returns needs_reassignment after a department move),
// resetUserPassword (POST /admin/users/:id/reset-password — also unlocks a
// new account), liftSignInHold (POST /admin/users/:id/lift-sign-in-hold),
// resetUserTotp (POST /admin/users/:id/reset-totp). Extra roles are shown
// here but granted elsewhere.
//
// Built from Shell, BackButton, HelpDot and SortableTh; sorted by
// useTableSort with the sort in the address (?sort=, useUrlSortState); the
// password rule is utils/passwordPolicy (the API checks it again).
import { useState, useEffect, useMemo } from 'react';
import {
  getAdminUsers, createUser, patchAdminUser,
  resetUserPassword, resetUserTotp, liftSignInHold, getDepartments,
} from '../api';
import { Shell }      from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { useAuth }    from '../context/AuthContext';
import { HelpDot } from '../components/HelpDot';
import { SortableTh } from '../components/SortableTh';
import { useTableSort } from '../hooks/useTableSort';
import { useUrlSortState } from '../hooks/useUrlState';
import { passwordProblem } from '../utils/passwordPolicy';
import styles from './AccountManagementPage.module.css';

// Exported for AccountManagementPage.test.jsx — do not rename.
// Assignable (human) roles. An explicit ALLOW-list, which is why the machine
// identities (ai_agent, and soc_integration from v111) need no entry here to be
// excluded — they simply are not on it. Deny-lists elsewhere had to be edited.
export const ASSIGNABLE_ROLES = [
  'ciso', 'risk_analyst', 'information_asset_manager', 'information_asset_owner',
  'security_consultant', 'security_architect', 'siro', 'meeting_secretary', 'admin',
];
// 'risk_analyst' → 'risk analyst'.
const prettyRole = (r) => r.replace(/_/g, ' ');

// Exported for AccountManagementPage.sort.test.jsx — do not rename.
// Column key → value, for sorting the accounts by a header (useTableSort).
// Each column sorts by the words it shows.
export const ACCOUNT_ACCESSORS = {
  name:        (u) => u.full_name,
  email:       (u) => u.email,
  role:        (u) => (u.role ? prettyRole(u.role) : null),
  department:  (u) => u.department_name,
  active:      (u) => (u.is_active ? 'Active' : 'Inactive'),
  credentials: (u) => (!u.password_set ? 'Sign-in locked' : u.totp_enabled ? 'Password and 2FA' : 'Password only'),
};

/**
 * The account management page. No props.
 *
 * State: users and depts (the two lists, loaded together), loading/error for
 * that load (an error replaces the whole page body); form, createErr and
 * createBusy for the New account form; pwOpenFor (the one row whose password
 * box is open) and pwValue; rowMsg / rowErr — a success or error line per row,
 * keyed by user id, so a message appears beside the account it is about.
 * After each change the row is updated in place from the API's reply rather
 * than reloading the whole list.
 */
export function AccountManagementPage() {
  const { user } = useAuth();
  const selfId = user?.id;

  const [users, setUsers]   = useState([]);
  const [depts, setDepts]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]   = useState(null);

  // No password here: a new account is created with sign-in locked, and its
  // password is set from its row (v164, owner 2026-11-02).
  const blankForm = { email: '', full_name: '', role: 'risk_analyst', department_id: '' };
  const [form, setForm]       = useState(blankForm);
  const [createErr, setCreateErr] = useState(null);
  const [createBusy, setCreateBusy] = useState(false);

  const [pwOpenFor, setPwOpenFor] = useState(null);   // user id whose password field is open
  const [pwValue, setPwValue]     = useState('');
  const [rowMsg, setRowMsg]       = useState({});      // { [id]: string }
  const [rowErr, setRowErr]       = useState({});      // { [id]: string }

  // Load accounts and departments together; either failing shows one error.
  async function load() {
    setLoading(true); setError(null);
    try {
      const [userList, deptList] = await Promise.all([getAdminUsers(), getDepartments()]);
      setUsers(userList);
      setDepts(deptList);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load accounts.');
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []); // once, on opening the page

  // The department's name read from the list, so a department changed in its
  // row sorts under its new name straight away.
  const rows = useMemo(
    () => users.map((u) => ({ ...u, department_name: depts.find((dept) => dept.id === u.department_id)?.name ?? null })),
    [users, depts],
  );
  // Sort column and direction live in the address (?sort=name:asc).
  const sortState = useUrlSortState();
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(rows, { accessors: ACCOUNT_ACCESSORS, state: sortState });
  const sortProps = { sortKey, sortDir, onSort: toggleSort };

  // Set (or, with null, clear) one row's message or error line.
  const setMsg = (id, msg) => setRowMsg((m) => ({ ...m, [id]: msg }));
  const setErr = (id, msg) => setRowErr((m) => ({ ...m, [id]: msg }));

  // Create the account, put it at the top of the list (unsorted until the
  // next sort), and open its password box — a new account cannot sign in
  // until a password is set. An empty department select is sent as null.
  async function handleCreate(e) {
    e.preventDefault();
    setCreateErr(null);
    setCreateBusy(true);
    try {
      const payload = { ...form, department_id: form.department_id || null };
      const created = await createUser(payload);
      setUsers((prev) => [{ ...created, additional_roles: [] }, ...prev]);
      setForm(blankForm);
      // Straight to the one thing left to do: its password field, open.
      setPwOpenFor(created.id); setPwValue('');
      setMsg(created.id, 'Created with sign-in locked. Set a password to let them sign in.');
    } catch (err) {
      setCreateErr(err.response?.data?.error || 'Could not create account.');
    } finally { setCreateBusy(false); }
  }

  // Save one field of one account and merge the API's reply into its row.
  // On failure the row's error line shows the API's message; the select or
  // checkbox snaps back because the row was not changed. (The name box is
  // uncontrolled, so a failed name save leaves the typed text in it.)
  async function patchField(u, field, value) {
    setErr(u.id, null); setMsg(u.id, null);
    try {
      const { needs_reassignment, ...updated } = await patchAdminUser(u.id, { [field]: value });
      setUsers((prev) => prev.map((other) => (other.id === u.id ? { ...other, ...updated } : other)));
      if (field === 'full_name') setMsg(u.id, 'Name saved.');
      // After a department move, flag records left behind in the old department.
      if (needs_reassignment && needs_reassignment.total > 0) {
        const parts = Object.entries(needs_reassignment.counts)
          .map(([entity, n]) => `${n} ${entity}${n === 1 ? '' : 's'}`);
        setErr(u.id, `${needs_reassignment.total} record${needs_reassignment.total === 1 ? '' : 's'} need reassignment (${parts.join(', ')}) — now outside this user's department.`);
      }
    } catch (err) {
      setErr(u.id, err.response?.data?.error || 'Update failed.');
    }
  }

  // Set or reset a password from the open box. The local policy check runs
  // first so an obviously short password never reaches the API.
  async function doResetPassword(u) {
    setErr(u.id, null); setMsg(u.id, null);
    const pwProblem = passwordProblem(pwValue);
    if (pwProblem) { setErr(u.id, pwProblem); return; }
    try {
      await resetUserPassword(u.id, pwValue);
      setUsers((prev) => prev.map((other) => (other.id === u.id ? { ...other, password_set: true } : other)));
      setPwOpenFor(null); setPwValue('');
      setMsg(u.id, u.password_set ? 'Password reset.' : 'Password set: they can sign in.');
    } catch (err) {
      setErr(u.id, err.response?.data?.error || 'Reset failed.');
    }
  }

  // A hold after repeated failed sign-ins ends by itself; this ends it now (H-13).
  async function doLiftHold(u) {
    setErr(u.id, null); setMsg(u.id, null);
    try {
      await liftSignInHold(u.id);
      setUsers((prev) => prev.map((other) => (other.id === u.id ? { ...other, sign_in_held_until: null } : other)));
      setMsg(u.id, 'Hold lifted: they can sign in now.');
    } catch (err) {
      setErr(u.id, err.response?.data?.error || 'That did not work.');
    }
  }

  // Clear a person's authenticator enrolment, after a browser confirm.
  async function doResetTotp(u) {
    setErr(u.id, null); setMsg(u.id, null);
    // Clearing a second factor is what an attacker with an admin session would
    // do first, so it is asked, and the server records it (v166).
    if (!window.confirm(`Clear two-factor sign-in for ${u.full_name}? They will sign in with their password alone until they set it up again on My account.`)) return;
    try {
      await resetUserTotp(u.id);
      setUsers((prev) => prev.map((other) => (other.id === u.id ? { ...other, totp_enabled: false } : other)));
      setMsg(u.id, 'Two-factor reset.');
    } catch (err) {
      setErr(u.id, err.response?.data?.error || 'Reset failed.');
    }
  }

  return (
    <Shell>
      <div className={styles.page}>
        <div className={styles.pageHeader}>
          <BackButton />
          <h1 className={styles.heading}>Account Management<HelpDot k="admin.account_management" placement="bottom" label="About account management" /></h1>
        </div>
        <p className={styles.intro}>Create, edit and deactivate user accounts, assign departments and roles, and reset credentials.</p>

        {loading && <div className={styles.loadingBar} />}
        {!loading && error && <p className={styles.errorMsg}>{error}</p>}

        {!loading && !error && (
          <>
            {/* New account */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>New account <HelpDot k="admin.accounts.new" placement="bottom" /></h2>
              <form className={styles.createForm} onSubmit={handleCreate}>
                <input className={styles.input} type="email" placeholder="email" required
                  value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
                <input className={styles.input} placeholder="full name" required
                  value={form.full_name} onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))} />
                <select className={styles.select} value={form.role}
                  onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
                  {ASSIGNABLE_ROLES.map((role) => <option key={role} value={role}>{prettyRole(role)}</option>)}
                </select>
                <select className={styles.select} value={form.department_id}
                  onChange={(e) => setForm((f) => ({ ...f, department_id: e.target.value }))}>
                  <option value="">— no department —</option>
                  {depts.map((dept) => <option key={dept.id} value={dept.id}>{dept.name}</option>)}
                </select>
                <button className={styles.primaryBtn} type="submit" disabled={createBusy}>
                  {createBusy ? 'Creating…' : 'Create account'}
                </button>
              </form>
              {createErr && <p className={styles.errorMsg}>{createErr}</p>}
            </section>

            {/* Accounts */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>Accounts ({users.length}) <HelpDot k="admin.accounts.list" placement="bottom" /></h2>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <SortableTh column="name" {...sortProps} helpKey="admin.accounts.col.name">Name</SortableTh>
                    <SortableTh column="email" {...sortProps} helpKey="col.email">Email</SortableTh>
                    <SortableTh column="role" {...sortProps} helpKey="admin.accounts.col.role">Role</SortableTh>
                    <SortableTh column="department" {...sortProps} helpKey="admin.accounts.col.department">Department</SortableTh>
                    <SortableTh column="active" {...sortProps} helpKey="admin.accounts.col.active">Active</SortableTh>
                    <SortableTh column="credentials" {...sortProps} helpKey="admin.accounts.col.credentials">Credentials</SortableTh>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((u) => {
                    const isSelf = u.id === selfId;
                    const selfTitle = 'You cannot change your own role, department or active status from this panel.';
                    return (
                      <tr key={u.id} className={`${u.is_active ? '' : styles.inactiveRow} ${isSelf ? styles.selfRow : ''}`}>
                        <td>
                          {/* The name is edited in place: it saves when you leave the
                              field or press Enter, and Esc puts it back. Your own name
                              can be corrected too — unlike your role, it grants nothing. */}
                          <input
                            className={styles.nameInput}
                            defaultValue={u.full_name}
                            aria-label={`Name of ${u.email}`}
                            title="Edit the name — saved when you press Enter or leave the field"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                              if (e.key === 'Escape') { e.currentTarget.value = u.full_name; e.currentTarget.blur(); }
                            }}
                            onBlur={(e) => {
                              const name = e.target.value.trim();
                              if (!name) { e.target.value = u.full_name; return; }
                              if (name !== u.full_name) patchField(u, 'full_name', name);
                            }}
                          />
                          {isSelf && <span className={styles.youBadge}>you</span>}
                          {u.additional_roles?.length > 0 && (
                            <div className={styles.extraRoles}>+ {u.additional_roles.map(prettyRole).join(', ')}</div>
                          )}
                        </td>
                        <td className={styles.email}>{u.email}</td>
                        <td>
                          {/* A role not in ASSIGNABLE_ROLES has no option, so the
                              browser shows the first option instead of the real role. */}
                          <select className={styles.select} value={u.role} disabled={isSelf}
                            title={isSelf ? selfTitle : undefined}
                            onChange={(e) => patchField(u, 'role', e.target.value)}>
                            {ASSIGNABLE_ROLES.map((role) => <option key={role} value={role}>{prettyRole(role)}</option>)}
                          </select>
                        </td>
                        <td>
                          <select className={styles.select} value={u.department_id || ''} disabled={isSelf}
                            title={isSelf ? selfTitle : undefined}
                            onChange={(e) => patchField(u, 'department_id', e.target.value || null)}>
                            <option value="">— none —</option>
                            {depts.map((dept) => <option key={dept.id} value={dept.id}>{dept.name}</option>)}
                          </select>
                        </td>
                        <td>
                          <input type="checkbox" checked={u.is_active} disabled={isSelf}
                            title={isSelf ? selfTitle : undefined}
                            onChange={(e) => patchField(u, 'is_active', e.target.checked)} />
                        </td>
                        <td>
                          <div className={styles.credCell}>
                            {pwOpenFor === u.id ? (
                              <span className={styles.pwBox}>
                                {/* Hidden username hint = the TARGET user, so Safari/Chrome
                                    attribute any credential to them, not the logged-in admin,
                                    and new-password stops "update your saved password" prompts. */}
                                <input type="text" value={u.email} readOnly autoComplete="username"
                                  aria-hidden="true" tabIndex={-1}
                                  style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />
                                <input className={styles.input} type="password" placeholder="new password (12+ characters)"
                                  autoComplete="new-password"
                                  value={pwValue} onChange={(e) => setPwValue(e.target.value)} autoFocus />
                                <button className={styles.smallBtn} onClick={() => doResetPassword(u)}>Set</button>
                                <button className={styles.linkBtn} onClick={() => { setPwOpenFor(null); setPwValue(''); }}>Cancel</button>
                              </span>
                            ) : (
                              <>
                                {!u.password_set && (
                                  <span className={styles.lockedBadge}
                                    title="Nobody can sign in to this account until a password is set">sign-in locked</span>
                                )}
                                <button className={styles.smallBtn} onClick={() => { setPwOpenFor(u.id); setPwValue(''); setMsg(u.id, null); setErr(u.id, null); }}>
                                  {u.password_set ? 'Reset password' : 'Set password'}
                                </button>
                              </>
                            )}
                            {/* Checked against the browser clock at render; the badge
                                stays until the next re-render after the hold ends. */}
                            {u.sign_in_held_until && new Date(u.sign_in_held_until) > new Date() && (
                              <>
                                <span className={styles.lockedBadge}
                                  title="Too many failed sign-in attempts. The hold ends by itself.">
                                  sign-in held until {new Date(u.sign_in_held_until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                                <button className={styles.smallBtn} onClick={() => doLiftHold(u)}>Lift hold</button>
                              </>
                            )}
                            <button className={styles.smallBtn} disabled={!u.totp_enabled}
                              title={u.totp_enabled ? 'Clear their authenticator enrolment' : 'No 2FA enrolled'}
                              onClick={() => doResetTotp(u)}>
                              Reset 2FA{u.totp_enabled ? '' : ' (off)'}
                            </button>
                            {rowMsg[u.id] && <span className={styles.okMsg}>{rowMsg[u.id]}</span>}
                            {rowErr[u.id] && <span className={styles.errInline}>{rowErr[u.id]}</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          </>
        )}
      </div>
    </Shell>
  );
}
