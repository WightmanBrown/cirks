'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Request limits that are not about passwords (H-13; owner, 2026-11-25):
//
//   per signed-in person  USER_RATE_LIMIT_PER_MIN     (default 600 a minute)
//   per machine API key   API_KEY_RATE_LIMIT_PER_MIN  (default 600 a minute;
//                                                      a bulk lookup is one)
//   wrong API keys        API_KEY_FAILURE_LIMIT       (default 20 per address
//                                                      in 15 minutes)
//
// 0 switches a limit off. Under NODE_ENV=test they are off unless set, so the
// suites are not throttled. The per-person limit is high enough never to bother
// a person; a session making more requests than that is more likely a stolen
// token crawling the register, so the first refusal in each minute is written
// to the audit log, which is what makes it visible.
//
// Counters live in this process: CIRKS runs one application process, and a
// restart only resets them.

// Exports userLimit (middleware, called from authenticate.js), badKeyLimited,
// badKeySeen and keyLimited (called from apiKeyAuth.js), resetAll (tests) and
// windowCounter (tests). Writes audit_log once a minute per person who goes
// over the limit.
//
// What the caller sees: 429 with a Retry-After header (seconds) and one of
//   "Too many requests: more than 600 in a minute. Wait a moment and try again."
//   "Too many wrong API keys from this address. Wait and try again."
//   "Too many requests for this API key: more than 600 in a minute. ..."
// Console line only if the audit insert fails:
//   [requestLimits] audit failed: <database error>
//
// The variables are read on every call (limitOf sits inside each function),
// which lets the tests change them between cases. A running server still needs
// a restart to pick up a change, as its environment is fixed when it starts.

const { query } = require('../db/pool');

/**
 * The limit set by environment variable `name`: its whole-number value, 0
 * (off) when unset under NODE_ENV=test, or `dflt` when unset or not a
 * non-negative number.
 */
const limitOf = (name, dflt) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return process.env.NODE_ENV === 'test' ? 0 : dflt;
  const v = parseInt(raw, 10);
  return Number.isFinite(v) && v >= 0 ? v : dflt;
};

/**
 * A fixed-window counter per key. hit(key) adds one and returns
 * { n: hits so far in this window, resetAt: ms timestamp the window ends };
 * peek(key) returns the same without adding, or null; reset() empties it.
 * "Fixed window" means the count restarts windowMs after the key's first hit,
 * so up to twice the limit can pass across a window boundary.
 */
function windowCounter(windowMs) {
  // key -> { n, resetAt }. Expired entries are swept out at most once per
  // window, so the map does not grow without bound.
  const counts = new Map();
  let sweptAt = Date.now();
  return {
    hit(key) {
      const now = Date.now();
      if (now - sweptAt > windowMs) {
        for (const [k, v] of counts) if (v.resetAt <= now) counts.delete(k);
        sweptAt = now;
      }
      let c = counts.get(key);
      if (!c || c.resetAt <= now) { c = { n: 0, resetAt: now + windowMs }; counts.set(key, c); }
      c.n += 1;
      return c;
    },
    peek(key) {
      const c = counts.get(key);
      return c && c.resetAt > Date.now() ? c : null;
    },
    reset() { counts.clear(); },
  };
}

const MINUTE = 60 * 1000;
const perUser = windowCounter(MINUTE);       // keyed by users.id
const perKey = windowCounter(MINUTE);        // keyed by api_keys.id
const badKeys = windowCounter(15 * MINUTE);  // keyed by client address (req.ip)

/** Answer 429 with `error`, and Retry-After set to the seconds left in counter c's window. */
function refuse(res, c, error) {
  res.set('Retry-After', String(Math.max(1, Math.ceil((c.resetAt - Date.now()) / 1000))));
  return res.status(429).json({ error });
}

/** Per signed-in person; called by middleware/authenticate.js once the token is good. */
function userLimit(req, res, next) {
  const max = limitOf('USER_RATE_LIMIT_PER_MIN', 600);
  if (!max) return next();
  const c = perUser.hit(req.user.id);
  if (c.n <= max) return next();
  // Audit only the FIRST refused request of the minute, not every one.
  // Fire-and-forget: the refusal does not wait for the insert. The
  // INSERT ... SELECT form writes nothing if the user row no longer exists.
  if (c.n === max + 1) {
    query(
      `INSERT INTO audit_log (user_id, user_role, entity_type, entity_id, entity_label, action, human_narrative, ip_address, user_agent)
       SELECT u.id, $2, 'users', u.id, u.email, 'update', $3, $4, $5 FROM users u WHERE u.id = $1`,
      [req.user.id, req.user.role,
       `Request limit reached: more than ${max} requests in a minute from one session; refused until the minute ends (hardening H-13). If the person did not do this, their session may be in someone else's hands.`,
       req.ip || null, req.headers['user-agent'] || null])
      .catch((err) => console.error('[requestLimits] audit failed:', err.message));
  }
  return refuse(res, c, `Too many requests: more than ${max} in a minute. Wait a moment and try again.`);
}

/** Before looking a machine key up: an address presenting wrong keys is turned away. */
function badKeyLimited(req, res) {
  const max = limitOf('API_KEY_FAILURE_LIMIT', 20);
  if (!max) return false;
  // peek, not hit: only a WRONG key counts (badKeySeen), a good one does not.
  const c = badKeys.peek(req.ip);
  if (c && c.n >= max) { refuse(res, c, 'Too many wrong API keys from this address. Wait and try again.'); return true; }
  return false;
}
/** Count one wrong API key against the caller's address. */
function badKeySeen(req) { if (limitOf('API_KEY_FAILURE_LIMIT', 20)) badKeys.hit(req.ip); }

/** Per machine API key, once the key is known good. */
function keyLimited(req, res, keyId) {
  const max = limitOf('API_KEY_RATE_LIMIT_PER_MIN', 600);
  if (!max) return false;
  const c = perKey.hit(keyId);
  if (c.n <= max) return false;
  refuse(res, c, `Too many requests for this API key: more than ${max} in a minute. Use the bulk lookup, or wait.`);
  return true;
}

/** Empty every counter (used by tests). */
function resetAll() { perUser.reset(); perKey.reset(); badKeys.reset(); }

module.exports = { userLimit, badKeyLimited, badKeySeen, keyLimited, resetAll, windowCounter };
