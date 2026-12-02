// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Two-factor sign-in required for everyone: the system setting (H-05, v187),
// on Access control. A reason is asked before the change is saved, and the
// last change is shown with who made it and why.
//
// Used by pages/AdminRbacPage.jsx. No props.
// API: getTwoFactorSetting() → GET /admin/two-factor; setTwoFactorRequired(
// required, reason) → PATCH /admin/two-factor, which answers with the same
// shape as the GET plus `sessions_ended`. The server refuses (409) to require
// it while the admin has none; that refusal is shown as the error.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getTwoFactorSetting, setTwoFactorRequired } from '../api';
import { HelpDot } from './HelpDot';
import styles from './TwoFactorSetting.module.css';

// The API's own error message when it sent one, else the fallback words.
const errorOf = (err, fallback) => err?.response?.data?.error || fallback;

// The card. `s` is the setting as the server last reported it; `pending` is
// the value the admin has just ticked, held (with the reason box open) until
// they give a reason and save, or cancel.
export function TwoFactorSetting() {
  const [s, setS] = useState(null);
  const [pending, setPending] = useState(null);   // true/false while asking why
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    getTwoFactorSetting().then(setS).catch(err => setError(errorOf(err, 'Could not load the setting.')));
  }, []);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const res = await setTwoFactorRequired(pending, reason.trim());
      setS(res); setPending(null); setReason('');
      setMessage(res.required
        ? `Two-factor sign-in is now required. ${res.sessions_ended} session(s) without it were ended; those people set it up at their next sign-in.`
        : 'Two-factor sign-in is no longer required.');
    } catch (err) {
      setError(errorOf(err, 'That was not saved.'));
    } finally { setBusy(false); }
  }

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Two-factor sign-in <HelpDot k="rbac.two_factor" placement="bottom" /></h2>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {message && <p className={styles.ok} role="status">{message}</p>}
      {s && (
        <>
          <label className={styles.switchRow}>
            {/* shows the pending choice while the reason is asked; locked meanwhile */}
            <input type="checkbox" checked={pending ?? s.required} disabled={busy || pending !== null}
              onChange={(e) => { setPending(e.target.checked); setMessage(''); setError(''); }} />
            <span>
              {s.required
                ? <><b>Required for everyone.</b> A password alone opens only the set-up of two-factor sign-in, and nobody can turn their own off.</>
                : <><b>Not required.</b> A stolen password is enough to sign in to any account without two-factor sign-in.</>}
            </span>
          </label>
          <p className={styles.muted}>
            {s.people_without} active account(s) have not set up two-factor sign-in
            {s.required ? '; they will be asked to at their next sign-in.' : '.'}
          </p>
          {!s.required && !s.you_have_it && (
            <p className={styles.muted}>
              Set it up on your own account first (<Link to="/account">My account</Link>): it cannot be required
              while you have none, or you would be the first person it stops.
            </p>
          )}
          {s.changed_at && (
            <p className={styles.muted}>
              {s.required ? 'Required' : 'Stopped requiring'} by {s.changed_by_name || 'an administrator'} on{' '}
              {new Date(s.changed_at).toLocaleDateString()}: {s.reason}
            </p>
          )}
          {pending !== null && (
            <form onSubmit={save} className={styles.reasonBox}>
              <label className={styles.muted} htmlFor="two-factor-reason">
                {pending ? 'Why is two-factor sign-in being required?' : 'Why is two-factor sign-in no longer required?'}
              </label>
              <textarea id="two-factor-reason" className={styles.reason} rows={2} value={reason}
                onChange={(e) => setReason(e.target.value)} autoFocus />
              <div className={styles.buttons}>
                <button type="submit" className={styles.primary} disabled={busy || !reason.trim()}>
                  {pending ? 'Require it' : 'Stop requiring it'}
                </button>
                <button type="button" className={styles.link} onClick={() => { setPending(null); setReason(''); }}>Cancel</button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}
