'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The API server's entry point: `npm start` runs `node src/server.js`
// (`npm run dev` runs it under nodemon). It exports nothing.
//
// Start-up order, and what makes it refuse to start (exit code 1):
//   1. Read riskapp/.env into process.env (dotenv; a variable already set in
//      the real environment wins over the file).
//   2. Refuse to start if JWT_ACCESS_SECRET or JWT_REFRESH_SECRET is missing,
//      or still holds the `REPLACE_...` placeholder from .env.example. Without
//      them no token can be signed or checked, so nobody could sign in.
//      Log line:  [startup] Missing required environment variable: JWT_ACCESS_SECRET
//   3. Build the Express app (app.js). This also opens the database pool
//      (db/pool.js) but does not connect yet.
//   4. Run `SELECT 1` against the database. If that fails, stop.
//      Log line:  [startup] Cannot reach database: <reason from PostgreSQL / node-postgres>
//      Common reasons: "connect ECONNREFUSED 127.0.0.1:5432" (PostgreSQL not
//      running or wrong DB_HOST/DB_PORT), "password authentication failed for
//      user ..." (DB_USER/DB_PASSWORD), "database ... does not exist" (DB_NAME).
//   5. Load the role-permission table from the database. A failure here does
//      NOT stop the server: it carries on with the built-in defaults in
//      auth/capabilityDefaults.js, which may differ from what an administrator
//      has set on the Roles page.
//      Log line:  [startup] RBAC refresh failed; using built-in defaults: <reason>
//   6. Run the two daily jobs once (expire overdue risk exceptions, capture
//      this month's board figures) and start their 24-hour timers. Neither can
//      stop the server; a failure is logged as
//      "[exceptions:startup] failed: ..." or "[metrics:startup] failed: ...".
//   7. Listen on PORT.
//
// Nothing else validates the environment. A wrong DB_* setting shows up at
// step 4; a missing optional variable just takes its default.
//
// Surprising: `start()` has no .catch(). An error thrown outside the try
// blocks (for example a port already in use, which Node reports as an
// 'error' event on the server) is not turned into a friendly log line.

require('dotenv').config();

// Validate required secrets before starting — fail fast with a clear message.
// JWT_ACCESS_SECRET signs the 15-minute access tokens; JWT_REFRESH_SECRET
// signs the 30-day refresh tokens (auth/authController.js). No default: each
// installation must set its own long random values.
const required = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
for (const key of required) {
  // A value starting `REPLACE_` is the placeholder copied from .env.example,
  // so it counts as missing.
  if (!process.env[key] || process.env[key].startsWith('REPLACE_')) {
    console.error(`[startup] Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

const createApp = require('./app');
const { pool }  = require('./db/pool');

// PORT: the TCP port the API listens on. Default 3000 (the Vite dev server
// proxies /api to localhost:3000).
const PORT = parseInt(process.env.PORT || '3000', 10);
const app  = createApp();

/**
 * Check the database, load settings, run the start-up jobs, then listen.
 * Takes nothing and returns a promise nobody waits on. Exits the process
 * (code 1) if the database cannot be reached.
 */
async function start() {
  // Verify DB connectivity before accepting traffic.
  try {
    await pool.query('SELECT 1');
    console.info('[startup] Database connection OK.');
  } catch (err) {
    console.error('[startup] Cannot reach database:', err.message);
    process.exit(1);
  }

  // Load the configurable-RBAC matrix + department_isolation flag from the DB
  // (overrides the in-memory defaults). Keeps defaults if the tables are empty.
  try {
    await require('./auth/permissions').refreshFromDb();
    console.info('[startup] RBAC permissions loaded.');
  } catch (err) {
    console.warn('[startup] RBAC refresh failed; using built-in defaults:', err.message);
  }

  // Expire any overdue risk exceptions at boot, then keep a daily timer running.
  // (Also runs lazily on the exception read endpoints, so the UI is never stale.)
  // safeExceptionSweep never throws: it logs and returns 0 on failure.
  const { safeExceptionSweep, startExceptionSweepTimer } = require('./jobs/exceptionSweep');
  await safeExceptionSweep('startup');
  startExceptionSweepTimer();

  // Keep this month's board figures for the trend (v168): at boot, then daily;
  // a month already held is left alone. safeCapture never throws either.
  const { safeCapture, startMetricCaptureTimer } = require('./jobs/metricCapture');
  await safeCapture('startup');
  startMetricCaptureTimer();

  // The "localhost" in this line is only wording: Express listens on every
  // network interface unless told otherwise.
  app.listen(PORT, () => {
    console.info(`[startup] riskapp listening on http://localhost:${PORT}`);
    // NODE_ENV: "production" hides error details from API answers and trusts
    // one reverse proxy for the client address (app.js); "development" logs
    // every query's timing (db/pool.js); "test" switches the rate limits off.
    console.info(`[startup] Environment: ${process.env.NODE_ENV || 'development'}`);
  });
}

start();
