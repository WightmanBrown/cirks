#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * The log shipper (H-21): sends a copy of audit_log and api_request_log, as it
 * is written, to a log server or SIEM outside the CIRKS host — and the
 * database's own audit log, pgaudit's lines in the server log (H-06,
 * src/logShipper/dbLog.js).
 *
 * Runs as its own container (docker-compose.yml, profile `log-shipping`) with
 * its own database role (db/grant-log-shipper.sql), on a network that can
 * reach the destination. The app container stays without any way out (H-19).
 *
 *   LOG_DESTINATION=syslog+tls://logs.example.org:6514  or  https://collector:4318/v1/logs
 *
 * See src/logShipper/config.js for every setting, docs/INSTALL.md for how to
 * switch it on.
 *
 * Run as `node src/logShipper/index.js` (the container's command). Exports
 * nothing. Its own settings: DATABASE_URL (required: the connection string for
 * the shipper's own role) and the LOG_* variables in config.js.
 *
 * WHAT IT PRINTS, and what each means (docker compose logs log-shipper):
 *   [log-shipper] LOG_DESTINATION is not set ... / ... is not a URL / ... not supported
 *       config.js refused the settings; the process exits 1 (and the container
 *       restarts and says it again).
 *   [log-shipper] DATABASE_URL is not set ...           exits 1.
 *   [log-shipper] cannot start yet: <reason>
 *       start() failed: the database is not up yet, or the role or the
 *       log_shipping table does not exist yet (migration 0189, the app's
 *       entrypoint creates the role). Retried every 3 s, printed every 30 s.
 *       Persisting "permission denied ..." means db/grant-log-shipper.sql was
 *       not applied.
 *   [log-shipper] sending to <destination>; heartbeat every 5 min.   running.
 *   [log-shipper] not delivered, kept queued, retrying in N s: <reason>
 *       a send failed. Printed on the first failure and then each time the
 *       wait reaches 60 s. Reasons come from transports.js, e.g. "no answer
 *       from ... in 15 s", "... answered 401: ...", "self-signed certificate",
 *       "connect ECONNREFUSED", "getaddrinfo ENOTFOUND <host>" (name not found).
 *       Also printed when the database query fails, with the database error.
 *   [log-shipper] delivering again.                     the failure has cleared.
 *   [log-shipper] database: <reason>                    an idle connection failed.
 *   [log-shipper] stopped.                              SIGTERM/SIGINT handled.
 */

require('dotenv').config();
const { Pool } = require('pg');
const config = require('./config');
const { transportFor } = require('./transports');
const { start, turn, beat } = require('./shipper');
const { turnDbLog } = require('./dbLog');

// After a failure the wait before retrying doubles, 1 s, 2 s, 4 s ... up to this.
const MAX_BACKOFF_MS = 60_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Read settings, wait for the database, then loop: send a batch, beat, sleep. */
async function main() {
  let cfg;
  try { cfg = config.load(); } catch (e) {
    console.error(`[log-shipper] ${e.message}`);
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) {
    console.error('[log-shipper] DATABASE_URL is not set (the shipper connects as its own role, LOG_SHIPPER_DB_USER).');
    process.exit(1);
  }
  // Its own small pool (at most 2 connections), separate from the app's db/pool.js.
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: '-c jit=off' });
  db.on('error', (err) => console.error('[log-shipper] database:', err.message));
  const transport = transportFor(cfg);

  // Set by SIGTERM (docker stop) or SIGINT (Ctrl-C). The loop checks it only
  // between turns, so a stop can wait out the current sleep (up to 60 s
  // while backing off; Docker kills the process after 10 s by default).
  let stopping = false;
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => { stopping = true; });
  }

  // Wait for the database and the role (the app's entrypoint creates it).
  for (let i = 0; ; i++) {
    try { await start(db, cfg); break; } catch (e) {
      if (stopping) return;
      if (i % 10 === 0) console.error(`[log-shipper] cannot start yet: ${e.message}`);
      await sleep(3000);
    }
  }
  console.log(`[log-shipper] sending to ${cfg.describe}`
    + `${cfg.shipRequests ? '' : ' (audit trail only)'}${cfg.dbLog ? ', with the database audit log' : ''}`
    + `; heartbeat every ${cfg.heartbeatMs / 60_000} min.`);

  let backoff = 0;      // ms to wait after the latest failure; 0 while delivering
  let lastBeat = 0;     // when the last heartbeat went (ms timestamp)
  let failing = false;  // true from a failure until the next success
  while (!stopping) {
    try {
      const n = await turn(db, transport, cfg);
      const d = await turnDbLog(db, transport, cfg);
      if (Date.now() - lastBeat >= cfg.heartbeatMs) { await beat(db, transport); lastBeat = Date.now(); }
      if (failing) { console.log('[log-shipper] delivering again.'); failing = false; }
      backoff = 0;
      // A full batch of either kind suggests more is waiting, so go again at once.
      if (n < cfg.batch && d < cfg.batch) await sleep(cfg.pollMs);
    } catch (e) {
      backoff = Math.min(MAX_BACKOFF_MS, backoff ? backoff * 2 : 1000);
      if (!failing || backoff === MAX_BACKOFF_MS) {
        console.error(`[log-shipper] not delivered, kept queued, retrying in ${backoff / 1000} s: ${e.message}`);
      }
      failing = true;
      await sleep(backoff);
    }
  }
  transport.close();
  await db.end();
  console.log('[log-shipper] stopped.');
}

if (require.main === module) {
  main().catch((e) => { console.error('[log-shipper]', e); process.exit(1); });
}
