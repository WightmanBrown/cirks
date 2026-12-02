// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// hooks/useMenuMode.js — whether this person sees the simple or the full menu.
// API calls: GET and PUT /users/me/menu-mode. Used by Shell (draws the menu and
// the switch at the foot of each dropdown) and MyAccountPage (the setting).
// The menu mode never changes what a person may do, only what is listed.
import { useCallback, useEffect, useState } from 'react';
import { getMenuMode, putMenuMode } from '../api';
import { useAuth } from '../context/AuthContext';

// The simple or full menu (v183, owner 2026-11-18). Fetched once per person and
// role, and shared by every Shell on the page: the Shell remounts on each
// navigation, and the menu must not flicker or refetch each time.
// The same defaults as the server (routes/users MENU_SIMPLE_ROLES), used until the
// person's own choice has loaded, so an owner's menu does not flash full first.
export const MENU_SIMPLE_ROLES = new Set([
  'information_asset_owner', 'information_asset_manager', 'siro', 'meeting_secretary', 'soc_analyst',
]);
const roleDefaultOf = (role) => (MENU_SIMPLE_ROLES.has(role) ? 'simple' : 'full');

// One answer shared by every component using the hook, kept outside React so
// it survives the Shell remounting on each page change.
//   key     — `${user id}:${active role}` the answer belongs to
//   value   — the API's { menu_mode, chosen, role_default }, or null
//   promise — the fetch in flight, so a second Shell does not start another
let cache = { key: null, value: null, promise: null };
// The setState function of every mounted component using the hook; publish()
// calls each one so they all redraw with the new answer.
const listeners = new Set();

// Store a new answer and tell every mounted user of the hook.
function publish(key, value) {
  cache = { key, value, promise: null };
  for (const listener of listeners) listener(value);
}

// Returns { simple, menuMode, chosen, roleDefault, setMenuMode }:
//   simple      — true when the simple menu should be drawn
//   menuMode    — 'simple' | 'full', the person's choice or else the default
//   chosen      — what the person picked, or null for "the role's default"
//   roleDefault — the default for the active role
//   setMenuMode — save a choice ('simple' | 'full' | null); errors are thrown
//                 to the caller (MyAccountPage shows them; Shell's menu switch
//                 does not catch them).
export function useMenuMode() {
  const { user } = useAuth();
  const key = user ? `${user.id}:${user.role}` : null;
  const [state, setState] = useState(cache.key === key ? cache.value : null); // the API answer, or null until known

  // Subscribe to answers published by any instance; unsubscribe on unmount.
  useEffect(() => {
    listeners.add(setState);
    return () => { listeners.delete(setState); };
  }, []);

  // Fetch once per person and role: reuse a cached answer, or wait for a fetch
  // already running. A failed fetch publishes null, so the role default is
  // used and the next mount tries again. Nothing is shown to the user.
  useEffect(() => {
    if (!key) return;
    if (cache.key === key && cache.value) { setState(cache.value); return; }
    if (cache.key === key && cache.promise) return;
    const promise = getMenuMode()
      .then((answer) => publish(key, answer))
      .catch(() => publish(key, null));
    cache = { key, value: null, promise };
  }, [key]);

  const setMenuMode = useCallback(async (mode) => {
    const answer = await putMenuMode(mode);
    publish(key, answer);
  }, [key]);

  const roleDefault = state?.role_default ?? roleDefaultOf(user?.role);
  const menuMode = state?.menu_mode ?? roleDefault;
  return { simple: menuMode === 'simple', menuMode, chosen: state?.chosen ?? null, roleDefault, setMenuMode };
}

// For tests: forget what was fetched.
export function resetMenuModeCache() { cache = { key: null, value: null, promise: null }; }
