'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Is a copy of the audit trail leaving the host? (H-21, v189.) Mounted under
 * the admin router, so admin.manage. Read only: shipping is switched on by the
 * log shipper's configuration and off on the host (db/log-shipping.js), never
 * from the app — the app's database role has no privilege on it.
 *
 *   GET /admin/log-shipping  { state, enabled, ship_requests, destination, changed_at,
 *                              shipper_seen_at, last_delivered_at, delivered_total,
 *                              last_error, last_error_at, queued, oldest_queued_at,
 *                              db_log_status, db_log_behind_bytes, db_log_delivered_total,
 *                              db_log_last_delivered_at }
 *
 * db_log_status (H-06, v194) is the database's own audit log: reading, no_log
 * (the shipper finds none), off (LOG_SHIP_DB_AUDIT=false), or null.
 *
 * state:
 *   off            nothing is copied anywhere; the database holds the only copy
 *   delivering     on, and keeping up
 *   not_delivering on, but rows have waited over WAIT_MINUTES, or the last try failed
 *   shipper_silent on, but the shipper has not been heard from in SILENT_MINUTES
 */

const { Router } = require('express');
const { query } = require('../../db/pool');

const WAIT_MINUTES = 5;
const SILENT_MINUTES = 3;

// How the page labels shipping (see the list above). s is one row of
// log_shipping_status(); now is injectable for tests.
function stateOf(s, now = Date.now()) {
  if (!s.enabled) return 'off';
  // Minutes since timestamp t; a missing timestamp counts as "for ever".
  const ago = (t) => (t ? (now - new Date(t).getTime()) / 60_000 : Infinity);
  if (ago(s.shipper_seen_at) > SILENT_MINUTES) return 'shipper_silent';
  const failedLast = s.last_error_at && (!s.last_delivered_at || new Date(s.last_error_at) > new Date(s.last_delivered_at));
  const waitedTooLong = s.oldest_queued_at && ago(s.oldest_queued_at) > WAIT_MINUTES;
  if (failedLast || waitedTooLong) return 'not_delivering';
  return 'delivering';
}

// The status row with its state added. queued and delivered_total arrive as
// strings (bigint) and are turned into numbers.
async function current() {
  const { rows: [s] } = await query('SELECT * FROM log_shipping_status()');
  return {
    state: stateOf(s), ...s, queued: Number(s.queued), delivered_total: Number(s.delivered_total),
    db_log_behind_bytes: s.db_log_behind_bytes == null ? null : Number(s.db_log_behind_bytes),
    db_log_delivered_total: Number(s.db_log_delivered_total || 0),
  };
}

const router = Router();

// Returns: 200 the object above. Errors go to the error handler (500).
router.get('/', async (req, res, next) => {
  try { res.json(await current()); } catch (e) { next(e); }
});

module.exports = router;
module.exports.stateOf = stateOf;
module.exports.current = current;
module.exports.WAIT_MINUTES = WAIT_MINUTES;
module.exports.SILENT_MINUTES = SILENT_MINUTES;
