'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// /api/v1/users — the user list for "owner" dropdowns, and the signed-in user's
// own preferences.
//
// Routes:
//   GET /users/me/capabilities      what the caller's ACTIVE role may do (drives the menu)
//   GET /users                      active users, for owner pickers (capability users.read)
//   GET/PUT /users/me/dashboard-layout   where the caller's dashboard widgets sit
//   GET/PUT /users/me/view-mode     'business' or 'expert' display default
//   GET/PUT /users/me/menu-mode     'simple' or 'full' menu (NULL = role default)
//
// Tables: reads users, departments, org_config; writes only the caller's own
// row in users (dashboard_layout, view_mode, menu_mode).
//
// Roles: every /me route is open to any signed-in user and only ever touches
// that user's own row (the id comes from the token, never the request). GET /users
// needs users.read (admin, ciso, IAM, risk_analyst, security_consultant,
// security_architect). The list is NOT department-scoped: an IAM sees every
// active user, which is what an owner picker needs.
//
// Not audited: these columns are personal UI preferences, so they are written
// without withActor and the access-control audit trigger (v190) does not record
// them.

const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const { query }    = require('../../db/pool');
const { capabilitiesForRole } = require('../../auth/permissions');

const router = Router();
router.use(authenticate);

// GET /users/me/capabilities — the resolved capability set for the caller's active
// role, plus the org's department-isolation flag and the caller's home department.
// The frontend uses this to drive nav + route visibility (replacing hardcoded role
// lists). Any authenticated user may read their own capabilities.
//
// Returns { role, department_id, department_isolation, capabilities: [{ key, scope }] }.
// capabilities comes from the in-memory grants (auth/permissions.js), so no
// DB round-trip for that half; the query only fetches the isolation switch and
// the caller's home department. If the caller has no users row (should not
// happen for a real login), department_id is null and isolation reads false.
router.get('/me/capabilities', async (req, res, next) => {
  try {
    const [caps, ctx] = await Promise.all([
      capabilitiesForRole(req.user.role),
      query(
        `SELECT (SELECT department_isolation FROM org_config LIMIT 1) AS department_isolation,
                u.department_id
         FROM users u WHERE u.id = $1`,
        [req.user.id]
      ),
    ]);
    res.json({
      role: req.user.role,
      department_id: ctx.rows[0]?.department_id ?? null,
      department_isolation: ctx.rows[0]?.department_isolation ?? false,
      capabilities: caps,
    });
  } catch (err) { next(err); }
});

const canView = requireCapability('users.read');

// GET /users — active user list for owner dropdowns. Includes department + role
// so callers can show "name — department — role" and default a risk owner to the
// system's IAO (the active information_asset_owner of the system's department).
// Returns an array of { id, full_name, email, role, department_id, department_name }.
// role is the PRIMARY role only (users.role); extra roles in user_roles are not
// listed. LEFT JOIN so users with no department still appear (department_name null).
router.get('/', canView, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT u.id, u.full_name, u.email, u.role,
              u.department_id, d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
        WHERE u.is_active = TRUE
        ORDER BY u.full_name`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── Dashboard layout (per-user UI preference) ──────────────────────────────────
// Stores react-grid-layout positions keyed by breakpoint. Only position/order
// is persisted; widget heights are auto-fit to content on the client.

// Validate the layout payload: { <breakpoint>: [ { i, x, y, w }, ... ], ... }
// i is the widget's id; x, y, w are grid column, row and width, which must be
// whole numbers >= 0. Extra fields on an item (h, minW...) are allowed and are
// stored as sent. Returns true when the payload may be saved.
function isValidLayout(layout) {
  if (layout === null) return true;                       // null = reset to default
  if (typeof layout !== 'object' || Array.isArray(layout)) return false;

  for (const items of Object.values(layout)) {
    if (!Array.isArray(items)) return false;
    for (const it of items) {
      if (typeof it !== 'object' || it === null) return false;
      if (typeof it.i !== 'string') return false;
      for (const k of ['x', 'y', 'w']) {
        if (!Number.isInteger(it[k]) || it[k] < 0) return false;
      }
    }
  }
  return true;
}

// GET /users/me/dashboard-layout → { layout: <jsonb|null> }
// null means "never saved, or reset": the client then uses its built-in default.
router.get('/me/dashboard-layout', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT dashboard_layout FROM users WHERE id = $1`,
      [req.user.id]
    );
    res.json({ layout: rows[0]?.dashboard_layout ?? null });
  } catch (err) { next(err); }
});

// PUT /users/me/dashboard-layout  body: { layout: <object|null> }
// Saves (or, with null, clears) the caller's layout and echoes back what was
// stored. 400 when the payload is not the shape isValidLayout accepts — a
// missing layout field counts as invalid, so it never wipes a layout by accident.
router.put('/me/dashboard-layout', async (req, res, next) => {
  try {
    const { layout } = req.body;
    if (!isValidLayout(layout)) {
      return res.status(400).json({ error: 'Invalid layout payload.' });
    }
    const { rows } = await query(
      `UPDATE users SET dashboard_layout = $1 WHERE id = $2 RETURNING dashboard_layout`,
      [layout === null ? null : JSON.stringify(layout), req.user.id]
    );
    res.json({ layout: rows[0]?.dashboard_layout ?? null });
  } catch (err) { next(err); }
});

// ── View mode preference ───────────────────────────────────────────────────────
// Stores whether the user defaults to 'business' or 'expert' display mode.
// Users can switch per-session on any relevant page; this is their account-
// wide default that pages initialise from.

// GET /users/me/view-mode → { view_mode: 'business' | 'expert' }
router.get('/me/view-mode', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT view_mode FROM users WHERE id = $1`,
      [req.user.id]
    );
    res.json({ view_mode: rows[0]?.view_mode ?? 'business' });
  } catch (err) { next(err); }
});

// PUT /users/me/view-mode  body: { view_mode: 'business' | 'expert' }
// 400 for any other value. Returns the saved { view_mode }.
router.put('/me/view-mode', async (req, res, next) => {
  try {
    const { view_mode } = req.body;
    if (!['business', 'expert'].includes(view_mode)) {
      return res.status(400).json({ error: "view_mode must be 'business' or 'expert'." });
    }
    await query(
      `UPDATE users SET view_mode = $1 WHERE id = $2`,
      [view_mode, req.user.id]
    );
    res.json({ view_mode });
  } catch (err) { next(err); }
});

// ── Menu: simple or full (v183, owner 2026-11-18) ─────────────────────────────
// The simple menu leaves out the design and library pages most owners never
// need. NULL = the default for the ACTIVE role, so switching role moves it.
// menuBody builds the reply for both routes: menu_mode is what the menu should
// show now, chosen is what the user saved (null = never chose / reset), and
// role_default is what null resolves to for the role they are acting as.
const MENU_SIMPLE_ROLES = new Set([
  'information_asset_owner', 'information_asset_manager', 'siro', 'meeting_secretary', 'soc_analyst',
]);
const menuDefault = (role) => (MENU_SIMPLE_ROLES.has(role) ? 'simple' : 'full');
const menuBody = (chosen, role) => ({ menu_mode: chosen || menuDefault(role), chosen: chosen || null, role_default: menuDefault(role) });

// GET /users/me/menu-mode → { menu_mode, chosen, role_default }
router.get('/me/menu-mode', async (req, res, next) => {
  try {
    const { rows } = await query('SELECT menu_mode FROM users WHERE id = $1', [req.user.id]);
    res.json(menuBody(rows[0]?.menu_mode, req.user.role));
  } catch (err) { next(err); }
});

// PUT /users/me/menu-mode  body: { menu_mode: 'simple' | 'full' | null }  (null = my role's default)
// 400 for anything else, including a body with no menu_mode at all (undefined
// is not null), so a stray empty PUT cannot reset the choice.
router.put('/me/menu-mode', async (req, res, next) => {
  try {
    const menuMode = (req.body || {}).menu_mode;
    if (menuMode !== null && !['simple', 'full'].includes(menuMode)) {
      return res.status(400).json({ error: "menu_mode must be 'simple', 'full' or null." });
    }
    await query('UPDATE users SET menu_mode = $1 WHERE id = $2', [menuMode, req.user.id]);
    res.json(menuBody(menuMode, req.user.role));
  } catch (err) { next(err); }
});

module.exports = router;
