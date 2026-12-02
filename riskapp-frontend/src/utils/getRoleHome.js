// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// riskapp-frontend/src/utils/getRoleHome.js

/**
 * Maps a role string to the default landing route for that role.
 * Used by RoleHomeRedirect (the bare address /), ProtectedRoute (where a
 * refused page sends people), SelectRolePage (after choosing a role) and Shell.
 *
 * Every role currently lands on /dashboard, which shows that role's widgets;
 * the switch is kept so one role can be given a different home later.
 *
 * Add new roles here as slices are built — do not duplicate this logic elsewhere.
 */
export function getRoleHome(role) {
  switch (role) {
    case 'ciso':               return '/dashboard';
    case 'risk_analyst':       return '/dashboard';
    case 'siro':               return '/dashboard';
    case 'information_asset_manager': return '/dashboard';
    case 'information_asset_owner':      return '/dashboard';
    case 'meeting_secretary':  return '/dashboard';
    case 'security_consultant':return '/dashboard';
    case 'admin':              return '/dashboard';
    default:                   return '/dashboard';
  }
}