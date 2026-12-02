// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/LoginPage.jsx — the sign-in form, with the two-factor code step.
//
// URL: /login. Public (outside every ProtectedRoute in App.jsx); a user who is
// already signed in is sent straight on to /dashboard, the common landing page
// for every role.
//
// The sign-in has up to three stages, all on this one page:
//   1. email + password;
//   2. if the API answers totp_required, the six-digit authenticator code (or a
//      recovery code), sent together with the same email and password;
//   3. if the API answers totp_setup_required (the account must use two-factor
//      sign-in but has not set it up yet), the TwoFactorGate component, which
//      walks the person through setting it up with a short-lived set-up token.
//
// API calls: login() from AuthContext (which calls api login -> POST /auth/login
// and stores the session), and an unauthenticated fetch of GET /api/v1/meta for
// the licence and source link in the footer.
// Built from: TwoFactorGate, Field (below).
import { useState, useEffect, useId } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import logo from '../assets/cirks-logo-dark.png';
import { TwoFactorGate } from '../components/TwoFactorGate';
import styles from './LoginPage.module.css';

/**
 * The page. No props.
 * State: the form fields, totpStep (true once the API has asked for a code),
 * gate (set-up token and person while two-factor set-up is required), meta
 * (footer licence/source), error (the message shown above the button) and busy
 * (disables the form while a request is in flight).
 */
export function LoginPage() {
  const { user, login, loading } = useAuth();
  const navigate                  = useNavigate();

  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [totpStep, setTotpStep] = useState(false); // show TOTP input
  // The gatekeeper (v187): { token, person } while two-factor sign-in must be set up.
  const [gate, setGate] = useState(null);

  // Licence and source link, fetched unauthenticated from the server so a
  // modified deployment links to ITS source, not upstream's. Falls back to the
  // upstream repository if the call fails.
  const [meta, setMeta] = useState({
    source_url: 'https://github.com/WightmanBrown/cirks',
    license: 'Apache-2.0',
    modified: false,
  });
  useEffect(() => {
    let cancelled = false;
    fetch('/api/v1/meta')
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d && !cancelled) setMeta(m => ({ ...m, ...d })); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const [error,    setError]    = useState('');
  const [busy,     setBusy]     = useState(false);

  // Already logged in — skip the form. This early return sits after every hook
  // call on purpose: React needs the same hooks to run on every render.
  if (!loading && user) {
    return <Navigate to="/dashboard" replace />;
  }

  // Send the sign-in. Success with a session goes to the dashboard; a
  // set-up-required answer opens the gatekeeper (the password is cleared, as it
  // is no longer needed). Errors: totp_required moves to (or stays on) the code
  // step; anything else shows the API's message, or a fallback when the API
  // could not be reached.
  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);

    try {
      const data = await login({
        email:     email.trim(),
        password,
        totp_code: totpStep ? totpCode.trim() : undefined,
      });
      if (data?.totp_setup_required) {
        setGate({ token: data.setup_token, person: data.user });
        setPassword('');
        return;
      }
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const data = err.response?.data;

      if (data?.totp_required) {
        // Server says TOTP is needed — show TOTP input. Once the step is showing,
        // the same answer means the code was wrong: say so.
        if (totpStep) setError(data.error || 'That code is not right.');
        else setError('');
        setTotpStep(true);
        setTotpCode('');
      } else {
        setError(data?.error || 'Login failed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      {/* Background grid */}
      <div className={styles.grid} aria-hidden />

      <div className={styles.card}>
        <div className={styles.header}>
          <h1 className={styles.title}>
            <img src={logo} className={styles.logo}
              alt="CIRKS — Cheltenham Information Risk Knowledge System" />
          </h1>
          {/* The console's name under the logo (owner, 2026-12-02: was "Governance Console"). */}
          <p className={styles.subtitle}>Cyber Knowledge Console — Restricted Access</p>
        </div>

        {gate ? (
          <TwoFactorGate token={gate.token} person={gate.person} onBack={() => setGate(null)} />
        ) : (
        <form className={styles.form} onSubmit={handleSubmit} noValidate>
          {!totpStep ? (
            <>
              <Field
                label="Email address"
                type="email"
                value={email}
                onChange={setEmail}
                autoComplete="username"
                placeholder="you@organisation.gov"
                disabled={busy}
              />
              <Field
                label="Password"
                type="password"
                value={password}
                onChange={setPassword}
                autoComplete="current-password"
                placeholder="••••••••••••"
                disabled={busy}
              />
            </>
          ) : (
            <div className={styles.totpStep}>
              <p className={styles.totpHint}>
                Enter the 6-digit code from your authenticator app, or one of your recovery codes.
              </p>
              <Field
                label="Code"
                type="text"
                maxLength={13}
                value={totpCode}
                onChange={setTotpCode}
                autoComplete="one-time-code"
                placeholder="000000 or a recovery code"
                disabled={busy}
                autoFocus
              />
            </div>
          )}

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            className={styles.submitBtn}
            disabled={busy}
          >
            {busy
              ? 'Authenticating…'
              : totpStep
              ? 'Verify code'
              : 'Sign in'}
          </button>

          {totpStep && (
            <button
              type="button"
              className={styles.backBtn}
              onClick={() => { setTotpStep(false); setTotpCode(''); }}
              disabled={busy}
            >
              ← Back
            </button>
          )}
        </form>
        )}

        <p className={styles.footer}>
          Authorised users only. All sessions are logged and audited.
        </p>

        {/* Copyright and trademark notice: keep it on the screen every user
            sees (TRADEMARKS.md, "Always"). The source URL comes from the
            server so that an operator running a MODIFIED CIRKS can point it
            at their own repository. */}
        <p className={styles.sourceOffer}>
          © 2026 Wightman Brown Limited. CIRKS is a trademark of Wightman
          Brown Limited.
          <br />
          <a href={meta.source_url} target="_blank" rel="noreferrer">
            {meta.modified ? 'Modified source' : 'Source'}
          </a>
          {' · '}{meta.license}
        </p>
      </div>
    </div>
  );
}

// ── Small form field component ────────────────────────────────────────────────

// A labelled text input. Props: label, type, value, onChange (called with the
// new string, not the event), disabled, autoFocus; anything else (placeholder,
// autoComplete, maxLength) goes straight to the <input>.
function Field({ label, type, value, onChange, disabled, autoFocus, ...rest }) {
  // The label is tied to its input, so a screen reader names the field.
  const id = useId();
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>{label}</label>
      <input
        id={id}
        className={styles.input}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        autoFocus={autoFocus}
        {...rest}
      />
    </div>
  );
}
