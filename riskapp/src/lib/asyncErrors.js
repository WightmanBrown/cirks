'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * An async route that throws is an error answer, never the end of the server
 * (H-07). Requiring this file is enough; app.js does, before any route.
 *
 * Express 4 ignores the promise an async handler returns. One that threw
 * outside its own try block therefore rejected with nobody listening, and Node
 * ends the process on an unhandled rejection: any signed-in person could stop
 * CIRKS for everyone with `POST /auth/switch-role {"role": 5}` (found and
 * confirmed 2026-12-01). Docker restarts it, but the request can be sent again.
 *
 * This passes the rejection to the error handler in app.js, which is what
 * Express 5 does by itself: drop this file when CIRKS moves to Express 5.
 */

// Every handler and middleware, on every router, is called through a Layer.
const Layer = require('express/lib/router/layer');

Layer.prototype.handle_request = function handleRequest(req, res, next) {
  const fn = this.handle;
  if (fn.length > 3) return next();          // an error handler: not for a normal request
  try {
    const result = fn(req, res, next);
    if (result && typeof result.catch === 'function') {
      // A rejection with no reason must still reach the error handler:
      // next(undefined) would carry on as if nothing had happened.
      result.catch((err) => next(err || new Error('A request handler failed without a reason.')));
    }
  } catch (err) {
    next(err);
  }
};
