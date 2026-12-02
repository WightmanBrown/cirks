// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
'use strict';

// Where a control objective applies, from the Statement of Applicability (v185,
// owner 2026-11-23): the one rule, derived on read. It replaced the typed
// controls.is_baseline flag ("Baseline" / "Specific").
//
//   applicability  organisation | scopes | not_applicable | not_decided
//   applies_in     the scopes' names, when it applies only in named scopes
//
// These are SQL fragments, not a route: controlsController.js and
// controlDetailController.js paste them into their SELECT lists. They only
// work in a query whose controls row is aliased `c`. Read-only: they read
// soa_entries (the SoA decision for each objective), soa_entry_scopes and
// scopes; they write nothing.
//
// The four answers, in plain English:
//   not_decided     no SoA entry exists for the objective yet
//   not_applicable  the SoA entry says it does not apply
//   scopes          it applies, but only in the named scopes (soa_entry_scopes rows exist)
//   organisation    it applies everywhere (an applicable entry with no scopes)

// The SoA's answer, as `organisation`/`scopes`/... or, for sorting, as a rank
// (what applies everywhere first, then in scopes, not decided, ruled out).
//
// The arguments are the SQL literals to emit for each case, so one CASE serves
// both as the label ('organisation', ...) and as the sort rank (0, 1, ...).
// `FROM (SELECT 1) one LEFT JOIN soa_entries` guarantees exactly one row even
// when the objective has no SoA entry, so se.control_id IS NULL means
// "not decided" rather than the subquery returning nothing.
const answer = (organisation, scopes, notDecided, notApplicable) => `
  (SELECT CASE
            WHEN se.control_id IS NULL THEN ${notDecided}
            WHEN NOT se.applicable THEN ${notApplicable}
            WHEN EXISTS (SELECT 1 FROM soa_entry_scopes x WHERE x.control_id = c.id) THEN ${scopes}
            ELSE ${organisation}
          END
     FROM (SELECT 1) one LEFT JOIN soa_entries se ON se.control_id = c.id)`;

// Two output columns: `applicability` (the label above) and `applies_in`
// (the scope names, alphabetical; an empty array unless it applies in scopes).
const APPLICABILITY_COLUMNS = `
  ${answer("'organisation'", "'scopes'", "'not_decided'", "'not_applicable'")} AS applicability,
  ARRAY(SELECT sc.name FROM soa_entry_scopes x JOIN scopes sc ON sc.id = x.scope_id
         WHERE x.control_id = c.id ORDER BY lower(sc.name)) AS applies_in`;

// For ORDER BY: organisation-wide first (0), then scoped (1), not decided (2),
// not applicable last (3).
const APPLICABILITY_RANK = answer(0, 1, 2, 3);

module.exports = { APPLICABILITY_COLUMNS, APPLICABILITY_RANK };
