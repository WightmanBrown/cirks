// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * components/ProtectedRoute.jsx
 *
 * Redirects to /login if the user is not authenticated.
 * Gating (redirects to the user's role home if authenticated but not permitted):
 *   - `capability` — preferred: requires the resolved RBAC capability (Phase 4).
 *   - `requiredRole` — legacy role check, kept for the few routes without a clean
 *     capability mapping.
 * UI gating is convenience only; the backend enforces authorization regardless.
 *
 * Used by: App.jsx, as the element of a parent <Route> whose child routes are
 * the pages it guards (rendered through <Outlet />).
 * Props:
 *   requiredRole — a role string or an array of them; the ACTIVE role
 *                  (user.role) must be one of them.
 *   capability   — one capability key, checked with hasCapability().
 * Both may be omitted, which means "signed in" is enough.
 *
 * Note the redirect is silent: a person without the capability lands on their
 * home page with no message. Wizards and long forms use CapabilityGate instead,
 * which explains what is missing (CLAUDE.md, CapabilityGate).
 * No API calls.
 */
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth }          from '../context/AuthContext';
import { getRoleHome }      from '../utils/getRoleHome';

export function ProtectedRoute({ requiredRole, capability }) {
  const { user, loading, hasCapability, capabilitiesReady } = useAuth();

  // Still restoring the session from localStorage: draw nothing rather than
  // bounce a signed-in person to /login.
  if (loading) return null;

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  // Don't decide a capability gate until the capability set is actually loaded —
  // otherwise a not-yet-loaded set reads as "denied" and bounces the user away
  // (e.g. a hard refresh before the background capability fetch resolves).
  if (capability && !capabilitiesReady) return null;

  if (capability && !hasCapability(capability)) {
    return <Navigate to={getRoleHome(user.role)} replace />;
  }

  // Normalise requiredRole to an array, or null when there is no role rule.
  const roles = Array.isArray(requiredRole) ? requiredRole : requiredRole ? [requiredRole] : null;
  if (roles && !roles.includes(user.role)) {
    return <Navigate to={getRoleHome(user.role)} replace />;
  }

  return <Outlet />;
}