// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// "N failed sign-in attempts on your account since you last signed in" (H-13,
// v188): once, after signing in, until dismissed.
//
// The count arrives in the login response (failed_sign_ins_since_last), and
// context/AuthContext.jsx stores it in sessionStorage under 'sign_in_notice'.
// This component only reads and clears that key, so the notice lasts for the
// browser tab and survives moving between pages, but not a new tab.
// Used by: pages/DashboardPage.jsx. No props, no API calls.
import { useState } from 'react';
import styles from './SignInNotice.module.css';

// The banner. `n` is the number of failed attempts; 0 (or an unreadable value)
// means nothing to show.
export function SignInNotice() {
  const [n, setN] = useState(() => parseInt(sessionStorage.getItem('sign_in_notice') || '0', 10) || 0);
  if (!n) return null;
  // Dismiss forgets the count for the rest of this tab's life.
  const dismiss = () => { sessionStorage.removeItem('sign_in_notice'); setN(0); };
  return (
    <div className={styles.notice} role="status">
      <span>
        <b>{n} failed sign-in attempt{n === 1 ? '' : 's'}</b> on your account since you last signed in.
        If that was not you, someone may be trying your password: ask an administrator to change it, and set up two-factor sign-in on My
        account if you have not.
      </span>
      <button type="button" className={styles.dismiss} onClick={dismiss}>Dismiss</button>
    </div>
  );
}
