'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// /api/v1/components — the component library: the people, processes,
// information (including policies and documents), technology and facilities
// that systems are built from and that security solutions use ("PPITF").
//
// This file wires URLs to componentController.js, where the SQL is:
//   GET    /components              search / list           (components.read)
//   POST   /components              create                  (components.write)
//   GET    /components/:id          full detail             (components.read)
//   PATCH  /components/:id          edit                    (components.write)
//   DELETE /components/:id          delete, only if unused  (components.write)
//   POST   /components/:id/ips      add an IP to a host     (components.write)
//   DELETE /components/:id/ips/:ipId remove one             (components.write)
//
// components.read: admin, ciso, IAM, risk_analyst, security_consultant,
// soc_analyst, security_architect. components.write: admin, ciso, IAM,
// risk_analyst, security_architect. Not department-scoped (see the controller).
//
const { Router }               = require('express');
const authenticate             = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const { searchComponents,
        createComponent,
        updateComponent,
        getComponentDetail,
        addComponentIp,
        removeComponentIp,
        deleteComponent }      = require('./componentController');

const router = Router();

router.use(authenticate);
// v152: a write here can change what a security solution delivers.
// settleAfterWrite runs settle_system_security() after every successful
// non-GET request, before the response is sent.
router.use(require('../../middleware/settleAfterWrite'));

const canView = requireCapability('components.read');
const canEdit = requireCapability('components.write');

router.get('/',                                          canView, searchComponents);
router.post('/',                                         canEdit, createComponent);
router.get('/:id',                                       canView, getComponentDetail);
router.patch('/:id',                                     canEdit, updateComponent);
router.delete('/:id',                                    canEdit, deleteComponent);
router.post('/:id/ips',                                  canEdit, addComponentIp);
router.delete('/:id/ips/:ipId',                          canEdit, removeComponentIp);

module.exports = router;
