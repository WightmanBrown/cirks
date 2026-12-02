// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// The admin dashboard's standing warning while two-factor sign-in is not
// required (H-05, v187; owner, 2026-11-24): a new install ships with it off,
// and this stays until it is on.
//
// Rendered by pages/DashboardPage.jsx. No props. API: getSetupStatus()
// (GET /admin/setup-status), reading only its `totp_required` field.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getSetupStatus } from '../api';
import styles from './TwoFactorOffBanner.module.css';

// Shows nothing until the status has loaded, and nothing if the call fails:
// only an explicit `totp_required: false` raises the warning, so a failed or
// unexpected answer never shows a false alarm.
export function TwoFactorOffBanner() {
  const [off, setOff] = useState(false);   // true once the server says two-factor is not required
  useEffect(() => {
    // `live` stops a late answer setting state after the dashboard has unmounted.
    let live = true;
    getSetupStatus().then(r => { if (live) setOff(r?.totp_required === false); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!off) return null;
  return (
    <div className={styles.banner} role="alert">
      <b>Two-factor sign-in is not required.</b> Anyone with a stolen password can sign in to an account that has not
      set it up. Set it up on <Link to="/account">My account</Link>, then require it for everyone on{' '}
      <Link to="/admin/rbac">Access control</Link>.
    </div>
  );
}
