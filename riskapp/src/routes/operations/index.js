'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// /api/v1/operations — the risk heat maps, the risk register lists behind them,
// probability signals and the owner's trend counts. Read only.
//
// This file only wires URLs to controllers (SQL is in the files beside it):
//   GET /operations/probability-signals   probabilitySignalsController.js
//   GET /operations/risk-heatmap          riskHeatmapController.js
//   GET /operations/risk-heatmap/current  riskHeatmapDetailController.js (validated risks)
//   GET /operations/risk-heatmap/future   riskHeatmapDetailController.js (pending/returned)
//   GET /operations/my-risk-trends        myRiskTrendsController.js
//
// Unlike most routers, authenticate is applied per route rather than with
// router.use, because GET / below is left open.

const { Router }   = require('express');
const authenticate = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');

const { getProbabilitySignals }           = require('./probabilitySignalsController');
const { getRiskHeatmap }                  = require('./riskHeatmapController');
const { getCurrentRisks, getFutureRisks } = require('./riskHeatmapDetailController');
const { getMyRiskTrends }                 = require('./myRiskTrendsController');

const router = Router();

// Placeholder from early development: no sign-in needed, returns a fixed
// message. Nothing in the frontend calls it.
router.get('/', (req, res) => {
  res.status(200).json({ message: 'Operations API — coming soon.' });
});

// GET /api/v1/operations/probability-signals
// risk_analyst only (probability_signals.read).
router.get(
  '/probability-signals',
  authenticate,
  requireCapability('probability_signals.read'),
  getProbabilitySignals
);

// GET /api/v1/operations/risk-heatmap
// Dashboard summary — max probability/impact per risk, role-scoped.
// No capability guard: the controller decides by role, from its own hard-coded
// lists (ciso, risk_analyst, meeting_secretary, soc_analyst, security_architect
// see everything; IAM and IAO their department; anyone else, admin included,
// gets 403).
router.get(
  '/risk-heatmap',
  authenticate,
  getRiskHeatmap
);

// GET /api/v1/operations/risk-heatmap/current
// risk_heatmap.read; the controller then narrows IAM/IAO to their department.
router.get(
  '/risk-heatmap/current',
  authenticate,
  requireCapability('risk_heatmap.read'),
  getCurrentRisks
);

// GET /api/v1/operations/risk-heatmap/future
router.get(
  '/risk-heatmap/future',
  authenticate,
  requireCapability('risk_heatmap.read'),
  getFutureRisks
);

// GET /api/v1/operations/my-risk-trends
// Trend counts (new / increased / reduced / eliminated) since last SWG.
// IAO + IAM hold risk_trends.read. The counts cover the departments where the
// caller is the accountable risk owner (v108: a risk belongs to the department
// that owns its system, and its owner is that department's IAO). An IAM is not
// a risk owner, so an IAM gets all-zero counts.
router.get(
  '/my-risk-trends',
  authenticate,
  requireCapability('risk_trends.read'),
  getMyRiskTrends
);

module.exports = router;