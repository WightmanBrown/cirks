// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/UnauthorizedPage.jsx
//
// The "403 Access Denied" screen at /unauthorized. It is outside every route
// guard, so anyone (even someone not signed in) can open it. It offers one
// way out: sign out and go to /login. Nothing in the app currently sends
// people here: ProtectedRoute sends a role that lacks a capability to its
// home page instead, and the API client handles 403s on each page. It is kept
// as a plain landing page for a hand-typed or old link.
// Built from: useAuth (context/AuthContext.jsx) for the role name and logout.

import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import styles from './ErrorPage.module.css';

export function UnauthorizedPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  // Wait for logout to finish (it revokes the refresh token on the server and
  // clears the stored tokens) before leaving, so /login starts clean.
  async function handleLogout() {
    await logout();
    navigate('/login');
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <span className={styles.code}>403</span>
        <h1 className={styles.title}>Access Denied</h1>
        <p className={styles.message}>
          {/* user is null when nobody is signed in, so the role shows blank. */}
          Your role <strong>{user?.role}</strong> does not have permission to access this resource.
        </p>
        <button className={styles.btn} onClick={handleLogout}>
          Sign out and switch account
        </button>
      </div>
    </div>
  );
}
