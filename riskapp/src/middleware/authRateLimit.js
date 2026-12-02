'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Brute-force throttle for sign-in and the code-checking routes, per address.
// Hardening backlog H-03. Per-IP fixed window; tune via env:
//   AUTH_RATE_LIMIT_MAX      max attempts per window (default 50)
//
// H-13 (v188): the per-ACCOUNT hold (auth/signInHold.js) now does the real
// work against password guessing, so this is looser than it was (20), and it
// no longer covers /auth/refresh: a renewal token is a long random value, so
// guessing one is pointless, and an office of more than 20 people behind one
// address renewed often enough to be signed out.
//   AUTH_RATE_LIMIT_WINDOW_MIN  window length in minutes (default 15)
// Disabled under NODE_ENV=test so the test suites aren't throttled.

// Exports one express-rate-limit middleware instance. Mounted by app.js on
// /api/v1/auth/login and by auth/authRouter.js on /totp/confirm, /totp/disable
// and /totp/recovery-codes. Being one instance, those routes share ONE counter
// per address. Counters live in this process's memory and reset on restart.
// Over the limit the caller gets
//   429 {"error":"Too many attempts. Please wait and try again."}
// with RateLimit-* headers saying when to retry. Nothing is logged.
// Behind a reverse proxy the "address" is right only with NODE_ENV=production
// (app.js sets trust proxy then); otherwise everyone shares the proxy's.

const { rateLimit } = require('express-rate-limit');

// Read once, when this file is first loaded: changing the variables needs a
// restart. Set whole numbers: anything else parses to NaN, which nothing here
// checks for.
const windowMin = parseInt(process.env.AUTH_RATE_LIMIT_WINDOW_MIN || '15', 10);
const max       = parseInt(process.env.AUTH_RATE_LIMIT_MAX || '50', 10);

const authRateLimit = rateLimit({
  windowMs: windowMin * 60 * 1000,
  max,
  standardHeaders: true,   // RateLimit-* headers
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many attempts. Please wait and try again.' },
});

module.exports = authRateLimit;
