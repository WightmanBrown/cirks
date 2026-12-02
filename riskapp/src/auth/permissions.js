'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Configurable-RBAC resolver. Single source of truth for "can this role do X?".
// (RBAC = role-based access control: what you may do depends on your role.)
//
// Exports: can(), requireCapability() (Express guard), capabilitiesForRole(),
// refreshFromDb(), isDepartmentIsolationEnabled(), isSetupPhaseActive(), and
// three _test helpers. Used by nearly every router under routes/, by
// auth/scoping.js, by server.js (refreshFromDb at start-up) and by
// routes/admin/rbac.js and routes/org/index.js (refreshFromDb after an edit).
// Tables read: role_permissions, org_config (both only in refreshFromDb).
//
// Grants are held IN MEMORY in this process. They start as the shipped defaults
// in capabilityDefaults.js, so route guards add no per-request DB round-trip and
// unit tests that mock the pool are unaffected.
//
// The DB table role_permissions is the admin-editable OVERRIDE layer.
// refreshFromDb() replaces the in-memory grants with that table; it runs at
// start-up (server.js) and after an admin edit (routes/admin/rbac.js) or the
// move to operational (routes/org/index.js). If the start-up refresh fails,
// server.js logs "[startup] RBAC refresh failed; using built-in defaults" and
// the defaults stay in force.
//
// Surprising: the cache is per Node process. If CIRKS ever runs as more than
// one process, an admin edit only reaches the process that handled it until
// the others restart.
//
// Authorization follows the caller's ACTIVE role (req.user.role) — switching role
// (elevation) changes which capabilities apply, exactly as requireRole did.
// A refusal is a 403 JSON body { error: 'Missing capability: <key>' } sent
// straight from requireCapability() below; it is not logged by this file
// (the request logger records the 403 in api_request_log).

const DEFAULTS = require('./capabilityDefaults');

// The live grant table. role -> Map(capabilityKey -> scope), where scope is
// 'all_depts' or 'own_dept' (see capabilityDefaults.js).
const grants = new Map();

// Non-removable floor: the admin role always retains these, regardless of what the
// matrix says, so an admin can never edit away their own ability to manage RBAC.
const ADMIN_FLOOR = new Map([['admin', new Set(['admin.manage'])]]);

// Setup-phase-only capabilities: granted but ONLY effective while the org is in
// setup (org_config.setup_phase_active = TRUE). The security_consultant is an
// external onboarding role — it needs write access to stand up the initial asset/
// system/service/threat picture during setup, but that authority should lapse once
// the org goes operational (the internal team owns the live picture thereafter).
// This is a resolver-level GUARDRAIL, not a grant: it composes on top of whatever
// role_permissions says, and is deliberately code-level (mirrors v75's
// canAcceptRiskAtScore security_consultant setup case) so an admin RBAC edit can't
// silently clobber it. When operational, can() denies these and they drop out of
// the role's effective capability set (/me/capabilities).
const SETUP_PHASE_ONLY = {
  security_consultant: new Set([
    'assets.write', 'systems.write', 'services.write', 'services.delete', 'threats.write',
  ]),
};

// True when this capability is one the role only holds during setup.
function isSetupGated(role, capabilityKey) {
  return SETUP_PHASE_ONLY[role]?.has(capabilityKey) === true;
}

// Whether department isolation is enforced org-wide. Default TRUE so that, before
// the org_config value is loaded (and in unit tests), department-scoped controllers
// behave exactly as they did historically. refreshFromDb() loads the real value
// (server startup); when false, own_dept scoping is not enforced (spreadsheet mode).
let isolationEnabled = true;

// Whether the org is still in its setup phase. Default TRUE so that, before the
// org_config value is loaded (and in unit tests), setup-phase-only capabilities
// behave as granted — historical behaviour. refreshFromDb() loads the real value;
// go_operational flips it FALSE (the org route calls refreshFromDb so it applies live).
let setupPhaseActive = true;

// Fill `grants` from capabilityDefaults.js, discarding anything loaded from
// the DB. Runs once when this module is first required, and from the test
// helper _resetToDefaults().
function loadDefaults() {
  grants.clear();
  for (const [role, caps] of Object.entries(DEFAULTS)) {
    grants.set(role, new Map(caps.map((c) => [c.key, c.scope])));
  }
}
loadDefaults();

/**
 * Does `role` hold `capabilityKey`? Checks, in order: the admin floor (always
 * allowed), the grant table (no grant = refused), then the setup-phase rule
 * (a setup-only grant is refused once the org is operational). Never throws.
 * @param {string} role            the caller's ACTIVE role (req.user.role)
 * @param {string} capabilityKey   e.g. 'risks.write'
 * @returns {{allowed: boolean, scope: 'all_depts'|'own_dept'|null}}
 *   scope is null when refused. Callers that care about departments read it.
 */
function can(role, capabilityKey) {
  if (ADMIN_FLOOR.get(role)?.has(capabilityKey)) return { allowed: true, scope: 'all_depts' };
  const m = grants.get(role);
  if (!m || !m.has(capabilityKey)) return { allowed: false, scope: null };
  // Setup-phase-only grant, but the org is operational → no longer effective.
  if (!setupPhaseActive && isSetupGated(role, capabilityKey)) return { allowed: false, scope: null };
  return { allowed: true, scope: m.get(capabilityKey) };
}

/**
 * Express guard factory: router.get('/x', requireCapability('x.read'), handler).
 * Sends, and stops the request:
 *   401 { error: 'Authentication required' }  no req.user — the route was
 *       mounted without authenticate (or authenticateAny) in front of it.
 *   403 { error: 'Missing capability: <key>' } the active role lacks the grant,
 *       or it is a setup-only grant and the org has gone operational.
 * Otherwise calls next(). It does not check departments; that is scoping.js.
 */
function requireCapability(capabilityKey) {
  return (req, res, next) => {
    if (!req.user || !req.user.role) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!can(req.user.role, capabilityKey).allowed) {
      return res.status(403).json({ error: `Missing capability: ${capabilityKey}` });
    }
    next();
  };
}

/**
 * All capabilities a role holds right now, as [{ key, scope }] sorted by key.
 * Serves /me/capabilities (routes/users), from which the frontend decides
 * which buttons to show. Same rules as can(): setup-only grants are dropped
 * once operational, the admin floor is always added. Unknown role -> [].
 */
function capabilitiesForRole(role) {
  const out = grants.has(role)
    ? [...grants.get(role).entries()]
        // Drop setup-phase-only caps once operational so /me/capabilities (and the
        // UI affordances derived from it) reflect what the role can actually do now.
        .filter(([key]) => setupPhaseActive || !isSetupGated(role, key))
        .map(([key, scope]) => ({ key, scope }))
    : [];
  for (const key of ADMIN_FLOOR.get(role) ?? []) {
    if (!out.some((c) => c.key === key)) out.push({ key, scope: 'all_depts' });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Reload the grants and the two org flags from the database.
 *
 *   role_permissions  replaces ALL in-memory grants when it has any rows; when it
 *                     is empty the current grants (normally the defaults) stay.
 *                     A role with no rows in a non-empty table ends up with no
 *                     capabilities at all.
 *   org_config        department_isolation (only exactly TRUE counts as on) and
 *                     setup_phase_active (only exactly FALSE counts as finished).
 *                     If there is no org_config row both flags keep their values.
 *
 * Called at start-up by server.js and after edits by routes/admin/rbac.js and
 * routes/org/index.js. Throws whatever the pool throws (DB unreachable, table
 * missing); the callers decide what to do: server.js logs a warning and keeps
 * the defaults, the admin routes pass it to the error handler (500).
 */
async function refreshFromDb() {
  const { query } = require('../db/pool');
  const { rows } = await query('SELECT role, capability_key, scope FROM role_permissions');
  if (rows.length) {
    // Build the new table fully before swapping it in, so a request running
    // meanwhile never sees a half-loaded set.
    const loadedGrants = new Map();
    for (const r of rows) {
      if (!loadedGrants.has(r.role)) loadedGrants.set(r.role, new Map());
      loadedGrants.get(r.role).set(r.capability_key, r.scope);
    }
    grants.clear();
    for (const [role, m] of loadedGrants) grants.set(role, m);
  }
  const cfg = await query('SELECT department_isolation, setup_phase_active FROM org_config LIMIT 1');
  if (cfg.rows.length) {
    isolationEnabled = cfg.rows[0].department_isolation === true;
    setupPhaseActive = cfg.rows[0].setup_phase_active !== false; // default TRUE
  }
}

/** Is department isolation enforced? Controllers gate own_dept row-filtering on this. */
function isDepartmentIsolationEnabled() {
  return isolationEnabled;
}

/** Is the org still in its setup phase? Setup-phase-only caps are effective only when true. */
function isSetupPhaseActive() {
  return setupPhaseActive;
}

/** Test helper: restore the in-memory grants to the shipped defaults. */
function _resetToDefaults() {
  loadDefaults();
}

/** Test helper: set the department-isolation flag directly (bypassing the DB). */
function _setDepartmentIsolation(enabled) {
  isolationEnabled = enabled === true;
}

/** Test helper: set the setup-phase flag directly (bypassing the DB). */
function _setSetupPhase(active) {
  setupPhaseActive = active === true;
}

module.exports = {
  can,
  requireCapability,
  capabilitiesForRole,
  isDepartmentIsolationEnabled,
  isSetupPhaseActive,
  refreshFromDb,
  _resetToDefaults,
  _setDepartmentIsolation,
  _setSetupPhase,
};
