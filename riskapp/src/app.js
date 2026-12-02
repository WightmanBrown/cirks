'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

require('./lib/asyncErrors');   // first: an async route that throws must not end the process (H-07)
const express       = require('express');
const helmet        = require('helmet');
const path          = require('path');
const requestLogger = require('./middleware/requestLogger');
const authRateLimit = require('./middleware/authRateLimit');
const apiRouter     = require('./routes/index');
const { sodRefusal } = require('./lib/sodRefusal');

// The Express application: every middleware and router, in the order a request
// meets them. Exports one function, createApp(), used by server.js (which
// listens) and by the Jest suites (which call it and drive it with supertest,
// so no port is opened). Touches no table itself; requestLogger writes
// api_request_log for every request.
//
// Order a request passes through:
//   helmet (security headers) -> JSON body parser -> requestLogger
//   -> /health and /api/v1/meta (no sign-in)
//   -> sign-in throttle on /api/v1/auth/login
//   -> /api/v1 routers (routes/index.js; each route adds authenticate and its
//      own role/capability check)
//   -> the built React app, if present
//   -> JSON 404 -> the error handler at the bottom.
//
// THE ERROR HANDLER at the bottom is where every error a route passes to
// next(err) ends up. It is the one place to look when an API call answers
// 500. Its log line is
//     [error] <the Error object, with its stack>
// on the server's console (docker compose logs app). A PostgreSQL error shows
// there with its message, e.g. 'relation "x" does not exist'. In production
// the client is told only "An unexpected error occurred."; elsewhere it gets
// err.message. An async route that throws without calling next() ends up here
// too: Express 4 ignores the promise, so lib/asyncErrors.js (required first)
// passes the rejection on.
//
// Note: CLAUDE.md says this file mounts CORS. It does not; the API is served
// from the same origin as the page (or through the Vite proxy in development),
// so no CORS middleware is used.

// PostgreSQL's "this value cannot be read as that type" errors, and what to
// tell the person. Each means a value in the request was not what the column
// holds: text where an id or a number belongs, a date that is not one, a value
// too long or too large. TypeErrors are deliberately NOT here: a request
// can cause one, but so can a bug, and calling a bug the client's fault would
// hide it. A schema on the route is the answer to those (middleware/validate.js).
const BAD_INPUT = {
  '22P02': 'A value in the request is not in the form expected (for example, text where an id or a number belongs).',
  '22007': 'A date or time in the request is not valid.',
  '22008': 'A date or time in the request is out of range.',
  '22003': 'A number in the request is too large.',
  '22001': 'A value in the request is too long.',
};

/**
 * Build a new Express app with all middleware and routes attached.
 * Takes nothing; returns the app (not yet listening). Calling it twice gives
 * two independent apps sharing the same database pool and in-memory limits.
 */
function createApp() {
  const app = express();

  // ── Security headers (helmet, hardening H-04) ─────────────────────────────
  // CSP tuned for the SPA: external JS modules (script 'self'), React inline
  // styles + Google Fonts ('unsafe-inline' + the font CDNs), same-origin XHR.
  // useDefaults:false so we DON'T emit `upgrade-insecure-requests` — that would
  // break a plain-HTTP (e.g. localhost) deploy by forcing asset URLs to https.
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc:     ["'self'"],
        scriptSrc:      ["'self'"],
        scriptSrcAttr:  ["'none'"],
        styleSrc:       ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc:        ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc:         ["'self'", 'data:'],
        connectSrc:     ["'self'"],
        objectSrc:      ["'none'"],
        baseUri:        ["'self'"],
        formAction:     ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  }));

  // ── Body parsing ──────────────────────────────────────────────────────────
  // JSON bodies only, express's default 100 kB limit. A body that is not valid
  // JSON is answered 400 by the error handler below (body-parser sets
  // err.status = 400); in production the text is still the generic
  // "An unexpected error occurred.", which makes it look like a server fault.
  app.use(express.json());

  // ── Trust proxy ───────────────────────────────────────────────────────────
  // Set to 1 if running behind a single reverse proxy (nginx, Caddy, etc.)
  // so req.ip resolves to the real client IP rather than the proxy address.
  // Only under NODE_ENV=production. Elsewhere req.ip is the address of
  // whatever connected directly, so behind a proxy every request appears to
  // come from the proxy: the sign-in throttle and the wrong-API-key limit,
  // which count per address, then treat all users as one.
  if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }

  // ── API-layer request logging (layer 2 of three-layer audit strategy) ─────
  app.use(requestLogger);

  // ── Health check — unauthenticated, not logged ────────────────────────────
  // Answers 200 whenever the process is up. It does NOT touch the database,
  // so "ok" here does not prove PostgreSQL is reachable. requestLogger skips
  // this path so container health probes do not fill api_request_log.
  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // ── About CIRKS: licence and source ───────────────────────────────────────
  // Shown on the login screen beside the copyright and trademark notice. The
  // Apache License does not require a source offer; the link is a courtesy.
  // It is read from the environment so that an operator running a modified
  // CIRKS can point it at their own repository instead of upstream's.
  //
  // Unauthenticated by necessity — the login screen is shown before anyone has
  // signed in.
  const UPSTREAM_SOURCE_URL = 'https://github.com/WightmanBrown/cirks';
  // CIRKS_SOURCE_URL: where the "source" link points. Default: upstream.
  app.get('/api/v1/meta', (req, res) => {
    const sourceUrl = process.env.CIRKS_SOURCE_URL || UPSTREAM_SOURCE_URL;
    res.status(200).json({
      name:       'CIRKS',
      license:    'Apache-2.0',
      source_url: sourceUrl,
      // "Modified" means the source on offer is NOT upstream's — not merely that
      // an operator set the variable. A deployment running stock CIRKS may point
      // at the upstream repository explicitly (a private instance publishing the
      // real URL, say) and is not thereby a modified version.
      modified:   sourceUrl !== UPSTREAM_SOURCE_URL,
    });
  });

  // ── Brute-force throttle on sign-in, per address (H-03; refresh left out, H-13) ──
  // Answers 429 {"error":"Too many attempts. Please wait and try again."}
  // once one address passes AUTH_RATE_LIMIT_MAX attempts in the window
  // (middleware/authRateLimit.js). The per-account hold is separate
  // (auth/signInHold.js) and answers 429 with sign_in_held: true.
  app.use('/api/v1/auth/login', authRateLimit);

  // ── API routes ────────────────────────────────────────────────────────────
  app.use('/api/v1', apiRouter);

  // ── Serve built React bundle ──────────────────────────────────────────────
  // Runs AFTER all API routes so /api/** is never shadowed.
  // Build the frontend first: cd riskapp-frontend && npm run build
  // Output lands in public/ at the top of the repository, beside riskapp/ and
  // riskapp-frontend/ (vite.config.js: outDir '../public'); this file is in
  // riskapp/src, hence '../../public'.
  // Guard: only activates when the built index.html actually exists, so
  // running the backend alone (without a build) stays unaffected.
  const staticDir = path.join(__dirname, '../../public');
  const fs = require('fs');
  if (fs.existsSync(path.join(staticDir, 'index.html'))) {
    // Serve hashed JS/CSS assets with long-lived cache.
    app.use(
      '/assets',
      express.static(path.join(staticDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );

    // Serve remaining static files (favicon, manifest, etc.)
    app.use(express.static(staticDir, { maxAge: '1h' }));

    // SPA fallback — let React Router handle all non-API paths. Skip /api/*
    // so unknown API routes still hit the JSON 404 handler below.
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  // ── 404 handler ───────────────────────────────────────────────────────────
  // Reached when no route matched. The answer names the method and path, e.g.
  // {"error":"Route not found: GET /api/v1/sytems"}: usually a typo in the
  // path, a missing /api/v1 prefix, or the wrong HTTP method.
  app.use((req, res) => {
    res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
  });

  // ── Global error handler ──────────────────────────────────────────────────
  // Must have 4 params so Express recognises it as an error handler.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    // Part of the answer has already gone: only Express can end it, by closing
    // the connection. Answering again would throw here.
    if (res.headersSent) return next(err);

    // A separation-of-duties rule refused the act: say so, never a 500 (H-22).
    // sodRefusal recognises the database error a separation-of-duties trigger
    // raises and turns it into a 403 naming the rule (lib/sodRefusal.js).
    // Such refusals are expected, so they are NOT logged.
    const sod = sodRefusal(err);
    if (sod) return res.status(sod.status).json(sod.body);

    // The safety net for routes without a schema (H-07): a value the database
    // could not read as what its column holds is the request's mistake, not
    // the server's, so it is a 400, not a 500. Still logged, because a route
    // passing the wrong thing itself would show up the same way.
    if (BAD_INPUT[err.code]) {
      console.warn('[bad input]', req.method, req.originalUrl, err.code, err.message);
      return res.status(400).json({ error: BAD_INPUT[err.code] });
    }

    console.error('[error]', err);
    // A route may set err.status (or a library err.statusCode) to choose the
    // HTTP code; anything else is a 500. In production the generic
    // message below replaces the text, unless the error is marked `expose`.
    const status = err.status || err.statusCode || 500;
    // A client error the library marked safe to show (malformed JSON, a body
    // too large) keeps its message in production too; anything else does not.
    const message = process.env.NODE_ENV === 'production' && !(err.expose && status < 500)
      ? 'An unexpected error occurred.'
      : err.message;
    res.status(status).json({ error: message });
  });

  return app;
}

module.exports = createApp;