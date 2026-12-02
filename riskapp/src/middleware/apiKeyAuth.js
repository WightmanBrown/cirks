'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Machine authentication via the `X-API-Key` header (SOC enrichment — Stage 3).
//
// On success populates req.user with the SAME shape the JWT path (authenticate.js)
// produces, so the can() resolver and requireCapability run unchanged. The key's
// role (default soc_integration since v111; soc_analyst before) drives
// authorization. Adds req.user.isMachine + the key id for the request log /
// audit. On failure → 401 (or 429 when a limit is hit), never 403.
//
// Exports the middleware function. Used only through
// middleware/authenticateAny.js. Reads api_keys through the database
// function verify_api_key() (auth/apiKeys.js) and stamps last_used_at.
//
// What the caller sees:
//   401 "Missing X-API-Key header."
//   401 "Invalid, revoked, or expired API key."   wrong text, no `cirks_sk_` prefix,
//                                                 revoked_at set, or past expires_at
//   429 "Too many wrong API keys from this address. ..."   API_KEY_FAILURE_LIMIT
//   429 "Too many requests for this API key: ..."          API_KEY_RATE_LIMIT_PER_MIN
// A database failure goes to next(err) and so to app.js's error handler
// ("[error] ..." on the console, 500 to the caller).

const { findLiveByKey, touchLastUsed } = require('../auth/apiKeys');
const { badKeyLimited, badKeySeen, keyLimited } = require('./requestLimits');

/** Standard Express middleware. On success sets req.user and calls next(). */
async function apiKeyAuth(req, res, next) {
  // The full key as the caller sent it (plaintext; never stored or logged).
  const presented = req.headers['x-api-key'];
  if (!presented) {
    return res.status(401).json({ error: 'Missing X-API-Key header.' });
  }
  // H-13: an address presenting wrong keys is turned away before the lookup,
  // and a good key is limited per minute.
  if (badKeyLimited(req, res)) return;
  try {
    const key = await findLiveByKey(presented);
    if (!key) {
      badKeySeen(req);
      return res.status(401).json({ error: 'Invalid, revoked, or expired API key.' });
    }
    if (keyLimited(req, res, key.id)) return;
    touchLastUsed(key.id); // fire-and-forget; does not block the response
    // `id` here is the api_keys.id, NOT a users.id: code that treats
    // req.user.id as a person (a foreign key to users) does not hold for a
    // machine call. `email` is a made-up label for logs, e.g. "apikey:SIEM".
    req.user = {
      id:       key.id,
      email:    `apikey:${key.label}`,
      role:     key.role,
      isMachine: true,
      apiKeyId: key.id,
    };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = apiKeyAuth;
