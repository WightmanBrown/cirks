'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// routes/knowledge/index.js — the knowledge routes (mounted at
// /api/v1/knowledge): SOC enrichment (IP or hostname → systems, impact,
// risk), the universal search and the walkable graph. All read only.
// Handlers live in ./enrichmentController.js and ./graphController.js.
//
// Shipped defaults: knowledge.enrich — admin, ciso, risk_analyst,
// security_consultant, soc_analyst, soc_integration (the machine-key role),
// IAM, IAO; knowledge.query — the same humans plus security_architect, but
// not soc_integration.
const { Router }            = require('express');
const authenticateAny       = require('../../middleware/authenticateAny');
const { requireCapability } = require('../../auth/permissions');
const { enrich, enrichBulk, search } = require('./enrichmentController');
const { neighbors } = require('./graphController');
const validate              = require('../../middleware/validate');
const { z }                 = require('zod');

// What each request may carry (H-07). These routes are the API-key path, so
// the one most likely to meet a script's mistakes: `?q=a&q=b` arrives as a
// list and used to fail on .trim() as a 500.
const lookup = z.object({ q: z.string().max(255).optional() });
const bulk   = z.object({ queries: z.array(z.string().max(255)).nullish() });  // the route caps the count

const router = Router();

// Machine (X-API-Key) OR human (JWT) — knowledge is the one surface a SOC
// integration reaches.
router.use(authenticateAny);

// Two capabilities, not one (v111). A machine key answers enrichment questions;
// the universal search and the graph walk are for humans. Before this, one grant
// opened all four, so any API key reached the whole register.
const canQuery  = requireCapability('knowledge.query');   // humans: search + graph
const canEnrich = requireCapability('knowledge.enrich');  // machines + humans

// GET  /knowledge/search?q=                  — universal search (humans)
// GET  /knowledge/graph/:type/:id            — one node and its neighbours (humans)
// GET  /knowledge/enrich?q=<ip|hostname>     — single lookup
// POST /knowledge/enrich/bulk { queries: [] } — batch lookup (primary machine path)
router.get('/search', canQuery, validate({ query: lookup }), search);
router.get('/graph/:type/:id', canQuery, neighbors); // walkable graph: one-hop neighbours
router.get('/enrich', canEnrich, validate({ query: lookup }), enrich);
router.post('/enrich/bulk', canEnrich, validate({ body: bulk }), enrichBulk);

module.exports = router;
