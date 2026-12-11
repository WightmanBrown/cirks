'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The sign-in routes, mounted at /api/v1/auth by routes/index.js. Exports the
// Express router. Login, refresh and logout need no token (they are how one
// is obtained or given up); the others need one.
//
// Note: /login is also throttled per address, by app.js, which mounts
// authRateLimit on /api/v1/auth/login before this router.

const { Router } = require('express');
const { login, refresh, logout } = require('./authController');
const { switchRole }             = require('./switchRoleController');
const totp                       = require('./totpController');
const { changeOwnPassword }      = require('./passwordController');
const authRateLimit              = require('../middleware/authRateLimit');
const authenticate               = require('../middleware/authenticate');
const { requireJson }            = require('./refreshCookie');
const validate                   = require('../middleware/validate');
const { z }                      = require('zod');

const router = Router();

// What each request may carry (H-07). Every field may be left out or null: the controllers
// say what is required, in their own words; these only refuse the wrong type
// or an absurd length before a controller calls .trim() on a number.
const code = z.string().max(64).nullish();          // an authenticator or recovery code
const schemas = {
  login: z.object({
    email:     z.string().max(254).nullish(),
    password:  z.string().max(1024).nullish(),       // the policy's 72-byte limit is checked where passwords are set
    totp_code: code,
  }),
  switchRole: z.object({ role: z.string().max(64).nullish() }),
  code:       z.object({ code }),
  disable:    z.object({ password: z.string().max(1024).nullish(), code }),
  password:   z.object({ current_password: z.string().max(1024).nullish(), new_password: z.string().max(1024).nullish() }),
};

router.post('/login',       validate({ body: schemas.login }), login);
// Refresh and logout read the session from its cookie (H-02); requireJson
// refuses a request another site's form could have sent (refreshCookie.js).
router.post('/refresh',     requireJson, refresh);
router.post('/logout',      requireJson, logout);
router.post('/switch-role', authenticate, validate({ body: schemas.switchRole }), switchRole);

// Two-factor sign-in on the signed-in account (H-05, v166). Confirming and
// switching off take a code, so they share the sign-in throttle.
// The first three also open to the gatekeeper token (v187): while two-factor
// sign-in is required, a password alone reaches only these.
router.get('/totp',          authenticate.allowingGate, totp.status);
router.post('/totp/setup',   authenticate.allowingGate, totp.setup);
router.post('/totp/confirm', authRateLimit, authenticate.allowingGate, validate({ body: schemas.code }), totp.confirm);
router.post('/totp/disable', authRateLimit, authenticate, validate({ body: schemas.disable }), totp.disable);
router.post('/totp/recovery-codes', authRateLimit, authenticate, validate({ body: schemas.code }), totp.recoveryCodes);
// Change your own password (2026-12-09): auth/passwordController.js.
router.post('/password', authRateLimit, authenticate, validate({ body: schemas.password }), changeOwnPassword);

module.exports = router;
