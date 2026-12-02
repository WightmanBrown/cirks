'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Router for /api/v1/controls — the control objective library and everything
// that hangs off one objective: its components, threat links, rating, owner,
// withdrawal, and the security solutions (delivery patterns) that deliver it.
// The handlers live in the sibling *Controller.js files; this file only wires
// URLs to them and puts a capability guard in front of each.
//
// Who can use it (default role matrix in auth/capabilityDefaults.js; an admin can
// change it in role_permissions):
//   controls.read   — admin, ciso, risk_analyst, security_consultant, IAM, IAO,
//                     soc_analyst, security_architect
//   controls.write  — admin, ciso, risk_analyst
//   controls.import — admin
//
// Two pieces of middleware apply to every route here:
//   - settleAfterWrite: after any successful non-GET request it runs
//     settle_system_security(), which brings every system's security record up
//     to date (objective statuses that follow a security solution, solutions
//     counted as chosen) before the response is sent. So a write here can change
//     system_controls rows the handler never touched, and those changes are
//     audited by the database function.
//   - uuidParam: :patternId and :partId must be UUIDs (400 otherwise). Note that
//     :id, :controlId, :componentId and :threatLinkId are NOT guarded, so a
//     malformed value there reaches Postgres and comes back as a 500.
//
// ORDER MATTERS: Express matches routes top to bottom, so fixed paths such as
// /solutions and /import are registered before the '/:id' patterns, or ':id'
// would swallow the word "solutions" as an id.

const { Router }            = require('express');
const authenticate          = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const { getControls }       = require('./controlsController');
const { getControl }        = require('./controlDetailController');
const { createControl }     = require('./createControlController');
const { importControls }    = require('./importControlsController');
const {
  getControlComponents,
  createControlComponent,
  updateControlComponent,
  unlinkControlComponent,
} = require('./controlComponentsController');
const { rateControl }     = require('./rateControlController');
const updateControl       = require('./updateControlController');
const { previewWithdrawal, withdrawControl } = require('./withdrawControlController');
const setMaturityCap      = require('./maturityCapController');
const { linkControlThreat, unlinkControlThreat } = require('./controlThreatsController');
const patterns = require('./deliveryPatternsController');

const router = Router();

router.use(authenticate);
// v152: a write here can change what a security solution delivers.
router.use(require('../../middleware/settleAfterWrite'));
for (const [name, guard] of require('../../middleware/uuidParam')('patternId', 'partId')) router.param(name, guard);

// canCreate guards every write, not just creation: it is controls.write.
const canView   = requireCapability('controls.read');
const canCreate = requireCapability('controls.write');
const adminOnly = requireCapability('controls.import');

router.get('/',        canView,   getControls);
// The security solutions library (v147) — registered before '/:id' routes.
router.get('/solutions', canView, patterns.listSolutions);
router.get('/solutions/recorded-on', canView, patterns.recordedOn);
// The security solution patterns (v176): what each needs, shipped with the code.
router.get('/solution-patterns', canView, patterns.listSolutionPatterns);
// One solution, seen from its own page (/security-solutions/:id).
router.post('/solutions',                                    canCreate, patterns.createSolution);
router.get('/solutions/:patternId',                          canView,   patterns.getSolution);
router.patch('/solutions/:patternId',                        canCreate, patterns.updateSolution);
router.delete('/solutions/:patternId',                       canCreate, patterns.deleteSolution);
router.post('/solutions/:patternId/objectives',              canCreate, patterns.addSolutionObjective);
router.delete('/solutions/:patternId/objectives/:controlId', canCreate, patterns.removeSolutionObjective);
router.post('/solutions/:patternId/parts',                   canCreate, patterns.addSolutionPart);
router.patch('/solutions/:patternId/parts/:partId',          canCreate, patterns.setSolutionPartSlot);
router.delete('/solutions/:patternId/parts/:partId',         canCreate, patterns.removeSolutionPart);
router.post('/import', adminOnly, importControls);
router.post('/',       canCreate, createControl);

router.get('/:id/components',                       canView,   getControlComponents);
router.post('/:id/components',                      canCreate, createControlComponent);
router.patch('/:controlId/components/:componentId', canCreate, updateControlComponent);
router.delete('/:controlId/components/:componentId',canCreate, unlinkControlComponent);

router.post('/:id/threats',              canCreate, linkControlThreat);
router.delete('/:id/threats/:threatLinkId', canCreate, unlinkControlThreat);

router.patch('/:id/rate', canCreate, rateControl);

// Delivery patterns (v145): the valid ways an objective is delivered.
router.post('/:id/patterns',                              canCreate, patterns.createPattern);
router.post('/:id/patterns/cirks',                        canCreate, patterns.useCirks);
router.patch('/:id/patterns/:patternId',                  canCreate, patterns.updatePattern);
router.delete('/:id/patterns/:patternId',                 canCreate, patterns.deletePattern);
router.post('/:id/patterns/:patternId/parts',             canCreate, patterns.addPart);
router.delete('/:id/patterns/:patternId/parts/:partId',   canCreate, patterns.removePart);
// Sets the objective's responsible owner. Guarded only by canView here, but the
// handler itself refuses anyone without controls.write (403), so in effect it
// needs controls.write. (An earlier version also let the control's owner edit
// the old per-system maturity cap; that path was retired with the cap.)
router.patch('/:id/maturity-cap', canView, setMaturityCap);
// Withdrawing a control from use (v131): one act, a required reason, and a
// preview of what it would do — including which risks rise when it goes.
router.get('/:id/withdrawal', canCreate, previewWithdrawal);
router.post('/:id/withdraw',  canCreate, withdrawControl);
router.patch('/:id',      canCreate, updateControl);

// Set how several controls are delivered at once (v127) — e.g. marking every
// governance objective organisation-wide in one act.
router.post('/delivery', canCreate, require('./bulkDeliveryController'));
router.get('/:id',        canView,   getControl);

module.exports = router;
