// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * context/AuthContext.jsx
 *
 * Stores auth state in React context.
 * The user object is persisted to localStorage and kept in state. The tokens
 * are not (H-02): the refresh token is an HttpOnly cookie the page cannot read,
 * and the access token is held in memory by api/client.js, which fetches a new
 * one from the cookie after a reload. So on mount this rehydrates the user, and
 * the first request it makes gets the token; if the cookie no longer opens a
 * session, client.js clears the user and goes to the sign-in page.
 *
 * Also holds the caller's resolved RBAC capability set (GET /users/me/capabilities)
 * so nav + route visibility derive from capabilities rather than hardcoded role
 * lists. Capabilities follow the ACTIVE role, so they are refreshed on login and
 * on role switch.
 *
 * API calls: POST /auth/login, /auth/logout, /auth/switch-role,
 *            GET /users/me/capabilities.
 * Used by: App.jsx wraps the whole app in <AuthProvider>; any component reads
 *          it with useAuth() (route guards, Shell's menu, every page that
 *          hides a button the role may not use).
 *
 * localStorage keys this file reads and writes (also read by api/client.js,
 * so do not rename them): user, capabilities, department_isolation. No token is
 * kept there (H-02, api/client.js). sessionStorage: sign_in_notice.
 *
 * Hiding a button here is a convenience; the API checks every request itself.
 * If the screen offers something the API then refuses with 403, the cached
 * capability list is out of date or the page checks the wrong capability.
 */
import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import {
  login as apiLogin,
  logout as apiLogout,
  switchRole as apiSwitchRole,
  getMyCapabilities,
} from '../api';
import { setAccessToken, clearAuthStorage } from '../api/client';

const AuthContext = createContext(null);

// Holds the session for everything inside it. State:
//   user          — { id, email, full_name, role, roles, … } from the login
//                   response; `role` is the ACTIVE role, `roles` every role
//                   the person holds. null when signed out.
//   capabilities  — what the active role may do, e.g. 'controls.write'.
//   departmentIsolation — the organisation setting that limits department
//                   roles to their own department's records.
//   loading       — true only until the first read of localStorage finishes,
//                   so guards do not send a signed-in user to /login on a
//                   page refresh.
export function AuthProvider({ children }) {
  const [user,         setUser]         = useState(null);
  const [capabilities, setCapabilities] = useState([]);     // array of capability keys
  const [departmentIsolation, setDepartmentIsolation] = useState(false);
  const [loading,      setLoading]      = useState(true);
  // True once we have a definitive capability set for the current user (loaded
  // from localStorage or fetched). Capability-gated routes must wait for this
  // before deciding — otherwise "not yet loaded" reads as "denied" and bounces
  // the user away (the ProtectedRoute race).
  const [capabilitiesReady, setCapabilitiesReady] = useState(false);

  // Store a /users/me/capabilities answer in state and in localStorage (so a
  // page refresh can gate routes at once, before the next fetch returns).
  const applyCaps = useCallback((data) => {
    const keys = (data?.capabilities || []).map((c) => c.key);
    setCapabilities(keys);
    setDepartmentIsolation(!!data?.department_isolation);
    setCapabilitiesReady(true);
    localStorage.setItem('capabilities', JSON.stringify(keys));
    localStorage.setItem('department_isolation', JSON.stringify(!!data?.department_isolation));
  }, []);

  // Re-read the capability list from the API. Exposed in the context so a page
  // that changes permissions (the RBAC admin page) can call it.
  const refreshCapabilities = useCallback(async () => {
    try {
      applyCaps(await getMyCapabilities());
    } catch {
      // Keep whatever we have; backend still enforces regardless of UI gating.
      // Unblock route gating either way so we don't hang on a failed fetch.
      setCapabilitiesReady(true);
    }
  }, [applyCaps]);

  // ── Rehydrate from localStorage on first render ───────────────────────────
  // Runs once: refreshCapabilities never changes identity (its only
  // dependency, applyCaps, has none).
  useEffect(() => {
    try {
      // Tokens left by a version before H-02 are dropped: they are no longer
      // used, and a session they belonged to has no cookie, so it ends at the
      // first request (client.js sends the person to the sign-in page).
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
      const raw = localStorage.getItem('user');
      // The stored user is only a hint that a session may exist. Whether it
      // does is the cookie's answer: the capability fetch below is the first
      // request, and a refused refresh clears the user and goes to sign-in, so
      // a user object with no session behind it cannot loop LoginPage and
      // /dashboard into each other.
      if (raw) {
        setUser(JSON.parse(raw));
        const storedCaps = localStorage.getItem('capabilities');
        if (storedCaps) {
          // We have a known set from last session — gating can proceed now.
          setCapabilities(JSON.parse(storedCaps));
          setCapabilitiesReady(true);
        }
        const storedIsolation = localStorage.getItem('department_isolation'); // "true"/"false" as JSON
        if (storedIsolation) setDepartmentIsolation(JSON.parse(storedIsolation));
        // Refresh in the background in case the matrix changed since last load.
        // If no cached caps existed, this resolving is what flips capabilitiesReady.
        refreshCapabilities();
      } else {
        // No authenticated user — nothing to gate; ProtectedRoute redirects to login.
        setCapabilitiesReady(true);
      }
    } catch {
      localStorage.removeItem('user');
      setCapabilitiesReady(true);
    } finally {
      setLoading(false);
    }
  }, [refreshCapabilities]);

  // ── login ─────────────────────────────────────────────────────────────────
  // A full session (login, or the gatekeeper once two-factor is set up).
  // `data` is the login response (the refresh token is a cookie): { access_token, user,
  // failed_sign_ins_since_last }.
  const adoptSession = useCallback(async (data) => {
    // The refresh token arrived as a cookie on this same answer (H-02); only
    // the access token is in the body, and it stays in memory.
    setAccessToken(data.access_token);
    localStorage.setItem('user', JSON.stringify(data.user));
    // Failed attempts on this account since it last signed in (H-13): shown
    // once, on the dashboard, by SignInNotice.
    if (data.failed_sign_ins_since_last > 0) sessionStorage.setItem('sign_in_notice', String(data.failed_sign_ins_since_last));
    else sessionStorage.removeItem('sign_in_notice');
    setUser(data.user);
    await refreshCapabilities();
  }, [refreshCapabilities]);

  // Sign in with { email, password, totp_code }. Errors (wrong password, 429
  // too many attempts, a sign-in hold) are not caught here: they reach
  // LoginPage, which shows the API's message.
  const login = useCallback(async (credentials) => {
    const data = await apiLogin(credentials.email, credentials.password, credentials.totp_code);
    // Two-factor sign-in required and not set up (H-05, v187): the answer is a
    // set-up token for the gatekeeper, not a session. Nothing is stored; the
    // login page shows the gatekeeper.
    if (data.totp_setup_required) return data;
    await adoptSession(data);
    return data;
  }, [adoptSession]);

  // ── logout ────────────────────────────────────────────────────────────────
  // Sign out: ask the API to revoke the refresh token, then forget everything
  // locally whether or not the API answered. Callers navigate to /login.
  const logout = useCallback(async () => {
    try {
      // The server ends the session the cookie names and clears the cookie.
      await apiLogout();
    } catch {
      // Always clear locally even if server call fails.
    }
    setAccessToken(null);
    clearAuthStorage();
    setUser(null);
    setCapabilities([]);
    setDepartmentIsolation(false);
    setCapabilitiesReady(false);
  }, []);

  // ── switchRole ────────────────────────────────────────────────────────────
  // Change the active role (for people with more than one). The API returns a
  // new access token carrying the role. The refresh token is kept: the server
  // records the new role against it, so a later refresh keeps the role too.
  const switchRole = useCallback(async (role) => {
    const data = await apiSwitchRole(role);
    setAccessToken(data.access_token);
    localStorage.setItem('user', JSON.stringify(data.user));
    setUser(data.user);
    await refreshCapabilities(); // capabilities follow the active role
    return data;
  }, [refreshCapabilities]);

  // hasCapability('controls.write') → true/false for the active role. Before
  // the list has loaded this answers false, which is why ProtectedRoute waits
  // for capabilitiesReady before using it.
  const hasCapability = useCallback(
    (key) => capabilities.includes(key),
    [capabilities],
  );

  return (
    <AuthContext.Provider value={{
      user, login, adoptSession, logout, switchRole, loading,
      capabilities, hasCapability, capabilitiesReady, departmentIsolation, refreshCapabilities,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

// Read the session from any component. Throws if used outside <AuthProvider>,
// which in the app means a component rendered outside App.jsx's tree (in a
// test, wrap it in AuthProvider or mock this hook).
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}
