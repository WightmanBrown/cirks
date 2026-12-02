'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Exports the middleware function; mounted once, globally, by app.js.

const { pool } = require('../db/pool');

/**
 * requestLogger — Express middleware.
 *
 * Writes one row to api_request_log per request.  The INSERT is fire-and-forget:
 * a failure never affects the response.  Skips health-check paths to avoid noise.
 *
 * Mounted in app.js BEFORE any route, so before authenticate() has run; it
 * still sees req.user because the row is written when the response finishes,
 * by which time authenticate (if the route uses it) has set req.user.
 * Anonymous requests are also logged (user_id NULL), including failed sign-ins
 * and 401s.
 *
 * What is recorded: the full URL including the query string (so a search term
 * typed into ?q= lands in this table), never the body. ip_address is the
 * client address only when NODE_ENV=production (trust proxy, app.js).
 *
 * When the insert fails, the console shows
 *   [requestLogger] Failed to write log row: <PostgreSQL error>
 * and the request itself is unaffected. Seen when the database is down, or
 * (see the note below) for every machine API-key request.
 *
 * This satisfies layer 2 of the three-layer audit strategy (briefing §13):
 *   Layer 1 — application audit_log (governance mutations)
 *   Layer 2 — API request log (caller, token, endpoint, timestamp)  ← this
 *   Layer 3 — pgaudit, the database's own log (H-06, v194: docker/db)
 */
function requestLogger(req, res, next) {
  const startedAt = Date.now();

  // Record after the response is finished so we can capture status code.
  res.on('finish', () => {
    // Skip noisy internal paths.
    if (req.path === '/health' || req.path === '/favicon.ico') return;

    const duration = Date.now() - startedAt;

    const values = [
      // For a machine API-key call this is the api_keys.id (apiKeyAuth.js),
      // which the users foreign key on api_request_log.user_id refuses.
      req.user?.id   || null,
      req.user?.role || null,
      req.method,
      req.originalUrl,
      res.statusCode,
      duration,
      req.ip || null,
      req.headers['user-agent'] || null,
    ];

    pool.query(
      `INSERT INTO api_request_log
         (user_id, role, method, endpoint, status_code, duration_ms, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      values
    ).catch((err) => {
      // Log to console only — never surface to the client.
      console.error('[requestLogger] Failed to write log row:', err.message);
    });
  });

  next();
}

module.exports = requestLogger;
