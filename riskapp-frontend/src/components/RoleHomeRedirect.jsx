// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/RoleHomeRedirect.jsx — what the bare address "/" shows. It sends
// the visitor on: to /login when nobody is signed in, to /select-role when the
// person holds more than one role, otherwise to their role's home page
// (utils/getRoleHome.js; today every role's home is /dashboard).
// Used by: App.jsx, as the element of the "/" route (not inside ProtectedRoute).
// No props, no API calls.
import { Navigate } from 'react-router-dom';
import { useAuth }  from '../context/AuthContext';
import { getRoleHome } from '../utils/getRoleHome';

// Renders only a redirect, never any content.
export function RoleHomeRedirect() {
  const { user } = useAuth();

  if (!user) return <Navigate to="/login" replace />;

  // Multi-role users must select a role first.
  if (user.roles && user.roles.length > 1) {
    return <Navigate to="/select-role" replace />;
  }

  // Single-role users go straight to their dashboard.
  return <Navigate to={getRoleHome(user.role)} replace />;
}
