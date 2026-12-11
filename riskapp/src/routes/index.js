'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The API's URL map: every route folder is mounted here under its prefix.
// app.js mounts this router at /api/v1, so e.g. the departments router below
// answers /api/v1/departments/... . To find the code behind a URL, take the
// first path segment after /api/v1 and open the matching folder's index.js.
//
// Nothing here checks who the caller is: each router applies authenticate and
// its own capability guards. Order matters only where two prefixes could
// overlap, and none here do. Sign-in throttling for /auth/login is added in
// app.js, before this router.

const { Router }          = require('express');
const authRouter           = require('../auth/authRouter');
const governanceRouter     = require('./governance/index');
const operationsRouter     = require('./operations/index');
const controlsRouter       = require('./controls/index');
const componentsRouter     = require('./components/index');
const bilRouter            = require('./bil/index');
const servicesRouter       = require('./services/index');
const departmentsRouter    = require('./departments/index');
const assetsRouter         = require('./assets/index');
const systemsRouter        = require('./systems/index');
const usersRouter          = require('./users/index');
const risksRouter          = require('./risks/index');
const threatsRouter        = require('./threats/index');
const adminRouter          = require('./admin/index');
const exceptionsRouter     = require('./exceptions/index');
const actionsRouter        = require('./actions/index');
const meetingsRouter       = require('./meetings/index');
const orgRouter            = require('./org/index');
const knowledgeRouter      = require('./knowledge/index');
const soaRouter            = require('./soa/index');
const standardsRouter      = require('./standards/index');
const scopesRouter         = require('./scopes/index');
const cyclesRouter         = require('./cycles/index');
const helpRouter           = require('./help/index');
const findingsRouter       = require('./findings/index');
const suppliersRouter      = require('./suppliers/index');
const reportsRouter        = require('./reports/index');
const architectureRouter   = require('./architecture/index');

const router = Router();

router.use('/auth',        authRouter);
router.use('/governance',  governanceRouter);
router.use('/operations',  operationsRouter);
router.use('/controls',    controlsRouter);
router.use('/components',  componentsRouter);
router.use('/bil',         bilRouter);
router.use('/services',    servicesRouter);
router.use('/departments', departmentsRouter);
router.use('/assets',      assetsRouter);
router.use('/systems',     systemsRouter);
router.use('/users',       usersRouter);
router.use('/risks',       risksRouter);
router.use('/threats',     threatsRouter);
router.use('/admin',       adminRouter);
router.use('/exceptions',  exceptionsRouter);
router.use('/actions',     actionsRouter);
router.use('/meetings',    meetingsRouter);
router.use('/org',         orgRouter);
router.use('/knowledge',   knowledgeRouter);
router.use('/soa',         soaRouter);
router.use('/standards',   standardsRouter);
router.use('/scopes',      scopesRouter);
router.use('/cycles',      cyclesRouter);
router.use('/help',        helpRouter);
router.use('/findings',    findingsRouter);
router.use('/suppliers',   suppliersRouter);
router.use('/reports',     reportsRouter);
router.use('/architecture', architectureRouter);

module.exports = router;
