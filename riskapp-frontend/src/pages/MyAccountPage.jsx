// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/MyAccountPage.jsx — settings a person changes for themselves.
//
// My account: what a person sets for themselves. Today that is the menu choice
// (simple or full), their password (2026-12-09) and two-factor sign-in (H-05, v166). The secret is shown
// once, to be scanned; CIRKS never shows it again, and switching it on needs a
// code that proves the app has it.
//
// URL: /account, reached from your email address in the top bar. Any signed-in
// user (App.jsx); every call acts on the caller's own account only.
//
// API calls:
//   getTotpStatus()          -> GET  /auth/totp                (on or off, codes left, required?)
//   setupTotp(), confirmTotp -> POST /auth/totp/setup, /confirm (passed to TwoFactorSetup)
//   newRecoveryCodes(code)   -> POST /auth/totp/recovery-codes
//   disableTotp(pw, code)    -> POST /auth/totp/disable
//   changeOwnPassword(c, n)  -> POST /auth/password            (PasswordChange, below)
//   the menu choice goes through useMenuMode (GET/PUT /users/me/menu-mode).
// Built from: Shell, MenuChoice (below), TwoFactorSetup and RecoveryCodes
// (components/TwoFactorSetup, shared with the sign-in gatekeeper).
import { useEffect, useState } from 'react';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { useAuth } from '../context/AuthContext';
import { getTotpStatus, setupTotp, confirmTotp, disableTotp, newRecoveryCodes, changeOwnPassword } from '../api';
import { passwordProblem } from '../utils/passwordPolicy';
import { TwoFactorSetup, RecoveryCodes } from '../components/TwoFactorSetup';
import { useMenuMode } from '../hooks/useMenuMode';
import styles from './MyAccountPage.module.css';

// The API's own error message from an axios error, or `fallback` when there is
// none (e.g. the API could not be reached).
const errorOf = (err, fallback) => err?.response?.data?.error || fallback;

// Change your own password (2026-12-09). No props. The new password is typed
// twice; the one rule (utils/passwordPolicy.js, mirroring the API's) is
// checked before the request, and the API checks the current password. On
// success every other session of the account is ended, and the card says how
// many. Keeps its own fields, error and message.
export function PasswordChange() {
  const [current, setCurrent] = useState('');
  const [fresh, setFresh]     = useState('');
  const [again, setAgain]     = useState('');
  const [busy, setBusy]       = useState(false);
  const [error, setError]     = useState('');
  const [message, setMessage] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError(''); setMessage('');
    const problem = passwordProblem(fresh);
    if (problem) { setError(problem); return; }
    if (fresh !== again) { setError('The two new passwords are not the same.'); return; }
    setBusy(true);
    try {
      const r = await changeOwnPassword(current, fresh);
      setCurrent(''); setFresh(''); setAgain('');
      setMessage(`Your password is changed.${r.other_sessions_ended
        ? ` ${r.other_sessions_ended === 1 ? 'One other session was' : `${r.other_sessions_ended} other sessions were`} signed out.`
        : ''}`);
    } catch (err) {
      setError(errorOf(err, 'Your password was not changed.'));
    } finally { setBusy(false); }
  }

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Password <HelpDot k="account.password" placement="bottom" /></h2>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {message && <p className={styles.ok} role="status">{message}</p>}
      <form onSubmit={submit} className={styles.passwordForm}>
        <label className={styles.passwordField}>
          <span>Current password</span>
          <input className={styles.input} type="password" autoComplete="current-password" value={current}
                 onChange={e => setCurrent(e.target.value)} />
        </label>
        <label className={styles.passwordField}>
          <span>New password <span className={styles.muted}>(at least 12 characters)</span></span>
          <input className={styles.input} type="password" autoComplete="new-password" value={fresh}
                 onChange={e => setFresh(e.target.value)} />
        </label>
        <label className={styles.passwordField}>
          <span>New password again</span>
          <input className={styles.input} type="password" autoComplete="new-password" value={again}
                 onChange={e => setAgain(e.target.value)} />
        </label>
        <div className={styles.row}>
          <button className={styles.primary} type="submit" disabled={busy || !current || !fresh || !again}>
            {busy ? 'Changing…' : 'Change password'}
          </button>
          <span className={styles.muted}>Anywhere else you are signed in is signed out; this page stays signed in.</span>
        </div>
      </form>
    </section>
  );
}

// The simple or full menu (v183). Null = whatever the role's default is.
// No props. menuMode is what is in force, chosen is what the person picked
// (null if they never did) and roleDefault is their role's default; the
// "Go back" button appears only when an explicit choice differs from it.
// Keeps its own error so a failed save shows in this card, not the two-factor one.
function MenuChoice() {
  const { menuMode, chosen, roleDefault, setMenuMode } = useMenuMode();
  const [error, setError] = useState('');
  const choose = (v) => setMenuMode(v).then(() => setError('')).catch(err => setError(errorOf(err, 'That was not saved.')));
  const options = [
    ['simple', 'Simple menu', 'Leaves out the design and library pages: threats, system patterns, standard builds, the control library, the Statement of Applicability, scopes, the remediation roll-up and the security architecture pages. Links to them from other pages still work.'],
    ['full', 'Full menu', 'Every page you have access to.'],
  ];
  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Menu <HelpDot k="account.menu" placement="bottom" /></h2>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div role="radiogroup" aria-label="Menu">
        {options.map(([value, label, why]) => (
          <label key={value} className={styles.menuOption}>
            <input type="radio" name="menu_mode" value={value} checked={menuMode === value} onChange={() => choose(value)} />
            <span><b>{label}</b>{roleDefault === value && <span className={styles.muted}> (the default for your role)</span>}<br />
              <span className={styles.muted}>{why}</span></span>
          </label>
        ))}
      </div>
      {chosen && chosen !== roleDefault && (
        <button type="button" className={styles.linkBtn} onClick={() => choose(null)}>Go back to my role&rsquo;s default</button>
      )}
    </section>
  );
}

/**
 * The page. No props.
 * State: status (the two-factor state from the API; null until loaded), codes
 * (fresh recovery codes, shown once until dismissed), renewing / turningOff
 * (which small form is open), code and password (shared by both forms, and
 * cleared on cancel or success), busy, and one error and one message line for
 * the two-factor card.
 */
export function MyAccountPage() {
  const { user } = useAuth();
  const [status, setStatus]   = useState(null);     // { enabled, enabled_at, pending, required, recovery_codes_left }
  const [codes, setCodes]     = useState(null);     // recovery codes, shown once
  const [renewing, setRenewing] = useState(false);
  const [code, setCode]       = useState('');
  const [password, setPassword] = useState('');
  const [turningOff, setTurningOff] = useState(false);
  const [busy, setBusy]       = useState(false);
  const [error, setError]     = useState('');
  const [message, setMessage] = useState('');

  const load = () => getTotpStatus().then(setStatus).catch(err => setError(errorOf(err, 'Could not load your account.')));
  // Load the two-factor state once on arrival; load() is called again after each change.
  useEffect(() => { load(); }, []);

  // Run one change: disable the buttons, clear old messages, and show the API's
  // error in the card if it fails.
  async function act(fn) {
    setBusy(true); setError(''); setMessage('');
    try { await fn(); } catch (err) { setError(errorOf(err, 'That did not work. Try again.')); }
    finally { setBusy(false); }
  }

  // TwoFactorSetup calls this once the first code has been accepted: show the
  // recovery codes it returned and reload the status (now "on").
  const confirmed = async (result) => {
    setCodes(result.recovery_codes || []);
    setMessage('Two-factor sign-in is on. You will be asked for a code each time you sign in. Any other sessions have been signed out.');
    await load();
  };
  // Submit of the "new recovery codes" form: needs a current code from the app.
  const renew = (e) => {
    e.preventDefault();
    return act(async () => {
      const renewed = await newRecoveryCodes(code.trim());
      setRenewing(false); setCode('');
      setCodes(renewed.recovery_codes);
      setMessage('New recovery codes made. The old ones no longer work.');
      await load();
    });
  };
  // Submit of the "turn off" form: needs both the password and a current code.
  // Not offered at all when status.required (two-factor is compulsory here).
  const turnOff = (e) => {
    e.preventDefault();
    return act(async () => {
      await disableTotp(password, code.trim());
      setTurningOff(false); setPassword(''); setCode('');
      setMessage('Two-factor sign-in is off.');
      await load();
    });
  };

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton fallback="/dashboard" />
        <h1 className={styles.title}>My account <HelpDot k="account.title" placement="bottom" /></h1>
        <p className={styles.muted}>{user?.full_name} · {user?.email}</p>

        <MenuChoice />

        <PasswordChange />

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Two-factor sign-in <HelpDot k="account.totp" placement="bottom" /></h2>
          {error && <p className={styles.error} role="alert">{error}</p>}
          {message && <p className={styles.ok} role="status">{message}</p>}

          {codes && <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />}

          {status && !status.enabled && (
            <>
              <p>
                <b>Off.</b> Signing in needs only your password. With two-factor sign-in, it also needs a six-digit
                code from an authenticator app on your phone (Microsoft Authenticator, Google Authenticator, 1Password
                and others), so a stolen password is not enough on its own.
              </p>
              <TwoFactorSetup setup={setupTotp} confirm={confirmTotp} onConfirmed={confirmed} onCancel={() => {}} />
            </>
          )}

          {status?.enabled && !turningOff && (
            <>
              <p><b>On</b>{status.enabled_at ? ` since ${new Date(status.enabled_at).toLocaleDateString()}` : ''}.
                Signing in needs your password and a code from your authenticator app.</p>
              <p>
                <b>Recovery codes:</b> {status.recovery_codes_left} of 10 left.{' '}
                <span className={styles.muted}>Each signs you in once, in place of a code from the app, if you lose your phone.</span>
                {status.recovery_codes_left <= 3 && <span className={styles.error}> Make new ones before you run out.</span>}
              </p>
              {renewing ? (
                <form onSubmit={renew} className={styles.row}>
                  <input className={styles.input} inputMode="numeric" autoComplete="one-time-code" maxLength={7}
                    aria-label="Code from your authenticator app" placeholder="code from the app" value={code}
                    onChange={e => setCode(e.target.value)} autoFocus />
                  <button className={styles.primary} type="submit" disabled={busy || code.trim().length < 6}>Make new recovery codes</button>
                  <button className={styles.link} type="button" onClick={() => { setRenewing(false); setCode(''); }}>Cancel</button>
                </form>
              ) : (
                <div className={styles.row}>
                  <button className={styles.secondary} onClick={() => { setRenewing(true); setError(''); setMessage(''); }}>
                    New recovery codes…
                  </button>
                  {!status.required && (
                    <button className={styles.secondary} onClick={() => { setTurningOff(true); setError(''); setMessage(''); }}>
                      Turn off…
                    </button>
                  )}
                </div>
              )}
              {status.required && (
                <p className={styles.muted}>
                  Two-factor sign-in is required for everyone on this system, so it cannot be turned off. If you lose
                  your phone, sign in with a recovery code, or ask an administrator to reset it.
                </p>
              )}
            </>
          )}

          {status?.enabled && turningOff && (
            <form onSubmit={turnOff} className={styles.row}>
              <input className={styles.input} type="password" autoComplete="current-password" aria-label="Your password"
                placeholder="your password" value={password} onChange={e => setPassword(e.target.value)} autoFocus />
              <input className={styles.input} inputMode="numeric" autoComplete="one-time-code" maxLength={7}
                aria-label="Code from your authenticator app" placeholder="code" value={code} onChange={e => setCode(e.target.value)} />
              <button className={styles.danger} type="submit" disabled={busy || !password || code.trim().length < 6}>Turn off</button>
              <button className={styles.link} type="button" onClick={() => { setTurningOff(false); setPassword(''); setCode(''); }}>Cancel</button>
            </form>
          )}
        </section>
      </div>
    </Shell>
  );
}
