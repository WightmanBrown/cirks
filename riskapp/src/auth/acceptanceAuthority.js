'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Authority ladder for accepting a risk at a given score. Roles not listed
// cannot accept at all. Numeric acceptance authority (numbers-only banding):
// ciso/siro/admin may accept any risk; information_asset_owner up to
// exception_accept_owner_max; risk_analyst up to exception_accept_analyst_max.
// Caps are scores (1–25) read from org_config.
//
// security_consultant is phase-dependent (v75): while the org is in SETUP
// (org_config.setup_phase_active), the consultant stands up the initial risk
// picture and may accept any risk; once a consultant moves the org to
// OPERATIONAL (one-way), the consultant is capped at the same authority as a
// risk_analyst.
//
// Shared by the risk routes (which enforce it: routes/risks/index.js, accept
// and renew an exception) and the reports (routes/reports/index.js,
// reports/systems.js, reports/department.js), which show whether each
// acceptance in force is still within its accepter's authority. No DB access
// here: callers read the caps from org_config and pass them in.

/**
 * May `role` accept a risk scoring `score`?
 * @param {number}  score             the risk score, 1-25
 * @param {string}  role              the role ACCEPTING (the caller's active
 *                                    role, or exceptions.accepted_role in reports)
 * @param {number}  analystMax        org_config.exception_accept_analyst_max
 * @param {number}  ownerMax          org_config.exception_accept_owner_max
 * @param {boolean} setupPhaseActive  org_config.setup_phase_active
 * @returns {boolean}  true = within authority. Never throws. Any other role
 *   (information_asset_manager, security_architect, meeting_secretary, ...)
 *   gets false. A cap that is null/undefined refuses every score, because
 *   `score <= null` is `score <= 0` in JavaScript.
 */
function canAcceptRiskAtScore(score, role, analystMax, ownerMax, setupPhaseActive = false) {
  switch (role) {
    case 'ciso':
    case 'siro':
    case 'admin':
      return true;
    case 'security_consultant':
      return setupPhaseActive ? true : score <= analystMax;
    case 'information_asset_owner':
      return score <= ownerMax;
    case 'risk_analyst':
      return score <= analystMax;
    default:
      return false;
  }
}

module.exports = { canAcceptRiskAtScore };
