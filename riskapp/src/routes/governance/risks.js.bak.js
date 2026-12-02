'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// UNUSED LEFTOVER. Nothing requires this file, and it could not be loaded if
// something did: it points at ../../controllers/governance/risksController,
// which does not exist. The live route is GET /governance/risks/pending in
// index.js, served by ./risksController.js and guarded by governance.review.

const { Router }         = require('express');
const authenticate       = require('../../middleware/authenticate');
const requireRole        = require('../../middleware/requireRole');
const { getPendingRisks } = require('../../controllers/governance/risksController');

const router = Router();

// GET /api/v1/governance/risks/pending
// CISO only. Backed by v_pending_risks.
router.get(
  '/pending',
  authenticate,
  requireRole('ciso'),
  getPendingRisks
);

module.exports = router;
