'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Baseline capability grants per role: which role may do what, as shipped.
//
// WHAT IT IS
//   A plain data file, no code. Shape: { <role>: [ { key, scope }, ... ] }
//     role   a value of the user_role enum (users.role, user_roles.role,
//            api_keys.role), e.g. 'ciso', 'information_asset_manager'.
//     key    a capability name, '<area>.<verb>' (e.g. 'risks.write',
//            'reports.department'). Routes ask for one with
//            requireCapability('<key>') or can(role, '<key>') in permissions.js.
//     scope  'all_depts' = every department's rows; 'own_dept' = only rows in
//            the caller's own department, and only when department isolation
//            is switched on (org_config.department_isolation). The scope is
//            returned by can(); the department filtering itself is done by the
//            controllers and auth/scoping.js, not here.
//   A role that is not listed, or a key missing from a role's list, is refused.
//   Roles to note: 'soc_integration' is the role machine API keys get by
//   default (auth/apiKeys.js) and holds only knowledge.enrich; 'soc_analyst' is
//   a human read-only role.
//
// WHO READS IT
//   * auth/permissions.js loads it into memory when the module is first
//     required, so it is what applies in unit tests and whenever the database
//     cannot be read.
//   * db/seed.js copies it into the role_permissions table, but ONLY when that
//     table is empty (a fresh install).
//   * The integration tests (permissions.integration.test.js "drift guard")
//     check this file and role_permissions in the test database hold exactly
//     the same grants.
//
// SURPRISING, AND IMPORTANT WHEN CHANGING IT
//   On a running install the role_permissions table wins: at start-up
//   server.js calls permissions.refreshFromDb(), which REPLACES these grants
//   with the table's rows (admins edit the table under /admin/rbac). So adding
//   or removing a grant here does NOT change an existing install by itself:
//   ship a numbered migration that inserts or deletes the matching
//   role_permissions row as well (see db/migrations/0113_grant_knowledge_enrich.sql
//   for an example), or the drift-guard test fails.
//
// History: first generated from the v63 seed (schema/v63_rbac_capabilities.sql);
// it is now the source db/seed.js seeds from. To regenerate it from a database:
//   psql -tAc "SELECT json_object_agg(role, caps ORDER BY role) FROM (SELECT role,
//     json_agg(json_build_object('key',capability_key,'scope',scope) ORDER BY
//     capability_key) AS caps FROM role_permissions GROUP BY role) t;"
// Entries inside a role are not strictly alphabetical; order does not matter.

module.exports = {
  "admin": [
    {
      "key": "cycles.manage",
      "scope": "all_depts"
    },
    {
      "key": "bil.reputational",
      "scope": "all_depts"
    },
    {
      "key": "reports.department",
      "scope": "all_depts"
    },
    {
      "key": "risk_appetite.write",
      "scope": "all_depts"
    },
    {
      "key": "reports.tolerances",
      "scope": "all_depts"
    },
    {
      "key": "reports.read",
      "scope": "all_depts"
    },
    {
      "key": "findings.read",
      "scope": "all_depts"
    },
    {
      "key": "scopes.manage",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.enrich",
      "scope": "all_depts"
    },
    {
      "key": "actions.adopt",
      "scope": "all_depts"
    },
    {
      "key": "actions.adopt_queue",
      "scope": "all_depts"
    },
    {
      "key": "actions.complete",
      "scope": "all_depts"
    },
    {
      "key": "actions.org_view",
      "scope": "all_depts"
    },
    {
      "key": "actions.progress",
      "scope": "all_depts"
    },
    {
      "key": "actions.read",
      "scope": "all_depts"
    },
    {
      "key": "actions.write",
      "scope": "all_depts"
    },
    {
      "key": "admin.manage",
      "scope": "all_depts"
    },
    {
      "key": "assets.delete",
      "scope": "all_depts"
    },
    {
      "key": "assets.read",
      "scope": "all_depts"
    },
    {
      "key": "assets.write",
      "scope": "all_depts"
    },
    {
      "key": "bil.mandatory",
      "scope": "all_depts"
    },
    {
      "key": "bil.publish",
      "scope": "all_depts"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "bil.write",
      "scope": "all_depts"
    },
    {
      "key": "components.read",
      "scope": "all_depts"
    },
    {
      "key": "components.write",
      "scope": "all_depts"
    },
    {
      "key": "controls.import",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "controls.write",
      "scope": "all_depts"
    },
    {
      "key": "architecture.write",
      "scope": "all_depts"
    },
    {
      "key": "departments.write",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.accept",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.revoke",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "meetings.attendees",
      "scope": "all_depts"
    },
    {
      "key": "meetings.decide",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read_pack",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.delete",
      "scope": "all_depts"
    },
    {
      "key": "risks.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.write",
      "scope": "all_depts"
    },
    {
      "key": "services.adopt",
      "scope": "all_depts"
    },
    {
      "key": "services.delete",
      "scope": "all_depts"
    },
    {
      "key": "services.read",
      "scope": "all_depts"
    },
    {
      "key": "services.transfer",
      "scope": "all_depts"
    },
    {
      "key": "services.write",
      "scope": "all_depts"
    },
    {
      "key": "systems.delete",
      "scope": "all_depts"
    },
    {
      "key": "systems.read",
      "scope": "all_depts"
    },
    {
      "key": "systems.write",
      "scope": "all_depts"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "threats.write",
      "scope": "all_depts"
    },
    {
      "key": "users.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.write",
      "scope": "all_depts"
    }
  ],
  "ciso": [
    {
      "key": "cycles.manage",
      "scope": "all_depts"
    },
    {
      "key": "bil.reputational",
      "scope": "all_depts"
    },
    {
      "key": "reports.department",
      "scope": "all_depts"
    },
    {
      "key": "reports.read",
      "scope": "all_depts"
    },
    {
      "key": "findings.read",
      "scope": "all_depts"
    },
    {
      "key": "findings.act",
      "scope": "all_depts"
    },
    {
      "key": "scopes.manage",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.enrich",
      "scope": "all_depts"
    },
    {
      "key": "actions.adopt",
      "scope": "all_depts"
    },
    {
      "key": "actions.adopt_queue",
      "scope": "all_depts"
    },
    {
      "key": "actions.complete",
      "scope": "all_depts"
    },
    {
      "key": "actions.org_view",
      "scope": "all_depts"
    },
    {
      "key": "actions.progress",
      "scope": "all_depts"
    },
    {
      "key": "actions.read",
      "scope": "all_depts"
    },
    {
      "key": "actions.write",
      "scope": "all_depts"
    },
    {
      "key": "assets.delete",
      "scope": "all_depts"
    },
    {
      "key": "assets.read",
      "scope": "all_depts"
    },
    {
      "key": "assets.write",
      "scope": "all_depts"
    },
    {
      "key": "bil.mandatory",
      "scope": "all_depts"
    },
    {
      "key": "bil.publish",
      "scope": "all_depts"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "bil.write",
      "scope": "all_depts"
    },
    {
      "key": "components.read",
      "scope": "all_depts"
    },
    {
      "key": "components.write",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "controls.write",
      "scope": "all_depts"
    },
    {
      "key": "architecture.write",
      "scope": "all_depts"
    },
    {
      "key": "departments.write",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.accept",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.revoke",
      "scope": "all_depts"
    },
    {
      "key": "governance.review",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "meetings.decide",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read_pack",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.delete",
      "scope": "all_depts"
    },
    {
      "key": "risks.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.validate",
      "scope": "all_depts"
    },
    {
      "key": "risks.write",
      "scope": "all_depts"
    },
    {
      "key": "services.adopt",
      "scope": "all_depts"
    },
    {
      "key": "services.delete",
      "scope": "all_depts"
    },
    {
      "key": "services.read",
      "scope": "all_depts"
    },
    {
      "key": "services.transfer",
      "scope": "all_depts"
    },
    {
      "key": "services.write",
      "scope": "all_depts"
    },
    {
      "key": "systems.delete",
      "scope": "all_depts"
    },
    {
      "key": "systems.read",
      "scope": "all_depts"
    },
    {
      "key": "systems.write",
      "scope": "all_depts"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "threats.write",
      "scope": "all_depts"
    },
    {
      "key": "users.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.write",
      "scope": "all_depts"
    }
  ],
  "information_asset_manager": [
    {
      "key": "decisions.record_view",
      "scope": "own_dept"
    },
    {
      "key": "reports.department",
      "scope": "own_dept"
    },
    {
      "key": "findings.read",
      "scope": "own_dept"
    },
    {
      "key": "findings.act",
      "scope": "own_dept"
    },
    {
      "key": "knowledge.enrich",
      "scope": "all_depts"
    },
    {
      "key": "actions.complete",
      "scope": "own_dept"
    },
    {
      "key": "actions.progress",
      "scope": "all_depts"
    },
    {
      "key": "actions.read",
      "scope": "own_dept"
    },
    {
      "key": "assets.read",
      "scope": "own_dept"
    },
    {
      "key": "assets.write",
      "scope": "own_dept"
    },
    {
      "key": "bil.publish",
      "scope": "own_dept"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "bil.write",
      "scope": "own_dept"
    },
    {
      "key": "components.read",
      "scope": "all_depts"
    },
    {
      "key": "components.write",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "own_dept"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read_pack",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "own_dept"
    },
    {
      "key": "risks.read",
      "scope": "own_dept"
    },
    {
      "key": "risk_trends.read",
      "scope": "own_dept"
    },
    {
      "key": "services.adopt",
      "scope": "own_dept"
    },
    {
      "key": "services.read",
      "scope": "own_dept"
    },
    {
      "key": "services.write",
      "scope": "own_dept"
    },
    {
      "key": "systems.read",
      "scope": "own_dept"
    },
    {
      "key": "systems.write",
      "scope": "own_dept"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "users.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "own_dept"
    },
    {
      "key": "suppliers.write",
      "scope": "own_dept"
    }
  ],
  "information_asset_owner": [
    {
      "key": "assets.rate",
      "scope": "own_dept"
    },
    {
      "key": "decisions.record_view",
      "scope": "own_dept"
    },
    {
      "key": "reports.department",
      "scope": "own_dept"
    },
    {
      "key": "findings.read",
      "scope": "own_dept"
    },
    {
      "key": "findings.act",
      "scope": "own_dept"
    },
    {
      "key": "knowledge.enrich",
      "scope": "all_depts"
    },
    {
      "key": "actions.complete",
      "scope": "own_dept"
    },
    {
      "key": "actions.progress",
      "scope": "all_depts"
    },
    {
      "key": "actions.read",
      "scope": "own_dept"
    },
    {
      "key": "assets.read",
      "scope": "own_dept"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "own_dept"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read_pack",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "own_dept"
    },
    {
      "key": "risks.read",
      "scope": "own_dept"
    },
    {
      "key": "risk_trends.read",
      "scope": "own_dept"
    },
    {
      "key": "services.read",
      "scope": "own_dept"
    },
    {
      "key": "systems.read",
      "scope": "own_dept"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "own_dept"
    },
    {
      "key": "suppliers.write",
      "scope": "own_dept"
    }
  ],
  "meeting_secretary": [
    {
      "key": "cycles.manage",
      "scope": "all_depts"
    },
    {
      "key": "findings.read",
      "scope": "all_depts"
    },
    {
      "key": "actions.org_view",
      "scope": "all_depts"
    },
    {
      "key": "actions.progress",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "all_depts"
    },
    {
      "key": "meetings.attendees",
      "scope": "all_depts"
    },
    {
      "key": "meetings.decide",
      "scope": "all_depts"
    },
    {
      "key": "meetings.issue",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read_pack",
      "scope": "all_depts"
    },
    {
      "key": "meetings.write",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.read",
      "scope": "all_depts"
    },
    {
      "key": "systems.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "all_depts"
    }
  ],
  "risk_analyst": [
    {
      "key": "reports.department",
      "scope": "all_depts"
    },
    {
      "key": "reports.read",
      "scope": "all_depts"
    },
    {
      "key": "findings.read",
      "scope": "all_depts"
    },
    {
      "key": "findings.act",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.enrich",
      "scope": "all_depts"
    },
    {
      "key": "actions.complete",
      "scope": "all_depts"
    },
    {
      "key": "actions.progress",
      "scope": "all_depts"
    },
    {
      "key": "actions.read",
      "scope": "all_depts"
    },
    {
      "key": "actions.write",
      "scope": "all_depts"
    },
    {
      "key": "assets.read",
      "scope": "all_depts"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "bil.write",
      "scope": "all_depts"
    },
    {
      "key": "components.read",
      "scope": "all_depts"
    },
    {
      "key": "components.write",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "controls.write",
      "scope": "all_depts"
    },
    {
      "key": "architecture.write",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read_pack",
      "scope": "all_depts"
    },
    {
      "key": "probability_signals.read",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.write",
      "scope": "all_depts"
    },
    {
      "key": "services.adopt",
      "scope": "all_depts"
    },
    {
      "key": "services.delete",
      "scope": "all_depts"
    },
    {
      "key": "services.read",
      "scope": "all_depts"
    },
    {
      "key": "services.write",
      "scope": "all_depts"
    },
    {
      "key": "systems.read",
      "scope": "all_depts"
    },
    {
      "key": "systems.write",
      "scope": "all_depts"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "threats.write",
      "scope": "all_depts"
    },
    {
      "key": "users.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.write",
      "scope": "all_depts"
    }
  ],
  "security_consultant": [
    {
      "key": "findings.read",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.enrich",
      "scope": "all_depts"
    },
    {
      "key": "actions.progress",
      "scope": "all_depts"
    },
    {
      "key": "assets.read",
      "scope": "all_depts"
    },
    {
      "key": "assets.write",
      "scope": "all_depts"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "components.read",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read_pack",
      "scope": "all_depts"
    },
    {
      "key": "services.delete",
      "scope": "all_depts"
    },
    {
      "key": "services.read",
      "scope": "all_depts"
    },
    {
      "key": "services.write",
      "scope": "all_depts"
    },
    {
      "key": "systems.read",
      "scope": "all_depts"
    },
    {
      "key": "systems.write",
      "scope": "all_depts"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "threats.write",
      "scope": "all_depts"
    },
    {
      "key": "users.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.write",
      "scope": "all_depts"
    }
  ],
  "siro": [
    {
      "key": "services.read",
      "scope": "all_depts"
    },
    {
      "key": "assets.read",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "components.read",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "systems.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.read",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "all_depts"
    },
    {
      "key": "reports.department",
      "scope": "all_depts"
    },
    {
      "key": "risk_appetite.write",
      "scope": "all_depts"
    },
    {
      "key": "reports.tolerances",
      "scope": "all_depts"
    },
    {
      "key": "reports.read",
      "scope": "all_depts"
    },
    {
      "key": "findings.read",
      "scope": "all_depts"
    },
    {
      "key": "scopes.manage",
      "scope": "all_depts"
    },
    {
      "key": "actions.adopt_queue",
      "scope": "all_depts"
    },
    {
      "key": "actions.read",
      "scope": "all_depts"
    },
    {
      "key": "bil.mandatory",
      "scope": "all_depts"
    },
    {
      "key": "bil.publish",
      "scope": "all_depts"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.accept",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.revoke",
      "scope": "all_depts"
    },
    {
      "key": "meetings.decide",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read",
      "scope": "all_depts"
    },
    {
      "key": "meetings.read_pack",
      "scope": "all_depts"
    },
    {
      "key": "siro.review",
      "scope": "all_depts"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "all_depts"
    }
  ],
  "soc_integration": [
    {
      "key": "knowledge.enrich",
      "scope": "all_depts"
    }
  ],
  "soc_analyst": [
    {
      "key": "findings.read",
      "scope": "all_depts"
    },
    {
      "key": "actions.read",
      "scope": "all_depts"
    },
    {
      "key": "assets.read",
      "scope": "all_depts"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "components.read",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.read",
      "scope": "all_depts"
    },
    {
      "key": "services.read",
      "scope": "all_depts"
    },
    {
      "key": "systems.read",
      "scope": "all_depts"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.enrich",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "all_depts"
    }
  ],
  "security_architect": [
    {
      "key": "architecture.write",
      "scope": "all_depts"
    },
    {
      "key": "components.write",
      "scope": "all_depts"
    },
    {
      "key": "actions.read",
      "scope": "all_depts"
    },
    {
      "key": "assets.read",
      "scope": "all_depts"
    },
    {
      "key": "bil.read",
      "scope": "all_depts"
    },
    {
      "key": "components.read",
      "scope": "all_depts"
    },
    {
      "key": "controls.read",
      "scope": "all_depts"
    },
    {
      "key": "exceptions.read",
      "scope": "all_depts"
    },
    {
      "key": "findings.read",
      "scope": "all_depts"
    },
    {
      "key": "knowledge.query",
      "scope": "all_depts"
    },
    {
      "key": "risk_heatmap.read",
      "scope": "all_depts"
    },
    {
      "key": "risks.read",
      "scope": "all_depts"
    },
    {
      "key": "services.read",
      "scope": "all_depts"
    },
    {
      "key": "suppliers.read",
      "scope": "all_depts"
    },
    {
      "key": "systems.read",
      "scope": "all_depts"
    },
    {
      "key": "threats.read",
      "scope": "all_depts"
    },
    {
      "key": "users.read",
      "scope": "all_depts"
    }
  ]
};
