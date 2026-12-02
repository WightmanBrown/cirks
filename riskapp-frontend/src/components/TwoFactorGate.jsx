// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// The gatekeeper (H-05, v187; owner, 2026-11-24): while two-factor sign-in is
// required, a password alone leads here and nowhere else. The person sets up
// two-factor sign-in, saves their recovery codes and goes straight on into
// CIRKS. They can leave and come back as often as they need: signing in again
// with the password brings them back here.
//
// Shown by pages/LoginPage.jsx when the sign-in answer is
// { totp_setup_required, setup_token } instead of a session.
// Props: token — the set-up (gatekeeper) token, which opens only the two-factor
// set-up calls; person — { email, full_name } for the heading; onBack — return
// to the sign-in form.
// API: gateSetupTotp(token) → POST /auth/totp/setup and gateConfirmTotp(token,
// code) → POST /auth/totp/confirm, both sent with the set-up token rather than a
// session token. The confirm reply carries the real session.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { gateSetupTotp, gateConfirmTotp } from '../api';
import { TwoFactorSetup, RecoveryCodes } from './TwoFactorSetup';
import { HelpDot } from './HelpDot';
import styles from './TwoFactorGate.module.css';

// The set-up token lasts half an hour; after that, sign in again.
// friendly() rewrites a 401 into words the person can act on and rethrows, so
// TwoFactorSetup's own error display shows it.
function friendly(err) {
  if (err?.response?.status === 401) {
    err.response.data = { error: 'This set-up has timed out. Go back, sign in again and carry on.' };
  }
  throw err;
}

// The gate page: set up (via the shared TwoFactorSetup steps), then show the
// recovery codes, then enter CIRKS with the session the confirm call returned.
export function TwoFactorGate({ token, person, onBack }) {
  const { adoptSession } = useAuth();
  const navigate = useNavigate();
  const [done, setDone] = useState(null);   // { recovery_codes, session }
  const [error, setError] = useState('');

  // After the codes are saved: store the session exactly as a normal sign-in
  // would (adoptSession) and go to the dashboard. replace: true so Back does
  // not return to the gate.
  async function enter() {
    setError('');
    if (!done?.session) { setError('Sign in again to continue.'); return; }
    await adoptSession(done.session);
    navigate('/dashboard', { replace: true });
  }

  return (
    <div className={styles.gate}>
      <h2 className={styles.title}>Set up two-factor sign-in <HelpDot k="gate.title" placement="bottom" /></h2>
      {person?.email && <p className={styles.muted}>{person.full_name ? `${person.full_name} · ` : ''}{person.email}</p>}

      {!done ? (
        <>
          <p>
            This CIRKS requires two-factor sign-in for everyone. Your password is right, but nothing in CIRKS opens
            until you have set it up: signing in will need your password and a six-digit code from an app on your
            phone.
          </p>
          <p className={styles.muted}>
            Not ready? Go back and sign in again when you have your phone. You can come back here as often as you need.
          </p>
          <TwoFactorSetup
            setup={() => gateSetupTotp(token).catch(friendly)}
            confirm={(code) => gateConfirmTotp(token, code).catch(friendly)}
            onConfirmed={setDone}
            startLabel="Start"
          />
        </>
      ) : (
        <>
          <p><b>Two-factor sign-in is on.</b> From now on you sign in with your password and a code from the app.</p>
          <RecoveryCodes codes={done.recovery_codes || []} onDone={enter} doneLabel="I have saved them: continue to CIRKS" />
          {error && <p className={styles.error} role="alert">{error}</p>}
        </>
      )}

      {!done && (
        <button type="button" className={styles.back} onClick={onBack}>← Back to sign in</button>
      )}
    </div>
  );
}
