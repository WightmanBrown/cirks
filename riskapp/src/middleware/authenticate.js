'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The sign-in check for every human API call. Exports the middleware function
// itself (`module.exports = authenticate`), plus authenticate.allowingGate and
// authenticate.GATE. Used by nearly every router under routes/ and by
// auth/authRouter.js; middleware/authenticateAny.js picks between this and an
// API key. Touches no table (the per-person limit it calls may write audit_log).
//
// What the caller sees when it refuses (all JSON {"error": ...}):
//   401 "Missing or malformed Authorization header."  no "Authorization: Bearer <token>"
//                                                     header at all (or a different scheme)
//   401 "Access token expired."                        the token was good but is older than
//                                                     JWT_ACCESS_EXPIRES_IN (15 min); the web
//                                                     page renews it silently via /auth/refresh
//   401 "Invalid access token."                        anything else jwt.verify rejects: wrong
//                                                     signature (signed with another
//                                                     JWT_ACCESS_SECRET, e.g. after the secret
//                                                     was changed or from another install), not
//                                                     HS256, garbled, or a REFRESH token sent by
//                                                     mistake (it is signed with the other secret)
//   403 totp_setup_required: true                      a gatekeeper token (see below) on a route
//                                                     other than the two-factor set-up ones
//   429 "Too many requests: ..."                       the per-person limit (middleware/requestLimits.js)
// None of these is logged to the console; each shows in api_request_log with
// its status code.

const jwt = require('jsonwebtoken');
const { VERIFY_OPTIONS } = require('../auth/jwtAlgorithm');
const { userLimit } = require('./requestLimits');

/**
 * authenticate — Express middleware.
 *
 * Verifies the Bearer access token from the Authorization header.
 * On success, populates req.user = { id, email, role }.
 * On failure, returns 401 — never 403 (role enforcement is requireRole's job),
 * except for a gatekeeper token (below).
 *
 * THE GATEKEEPER (H-05, v187). While two-factor sign-in is required, a password
 * alone earns a token marked `gate: 'totp_setup'`. It opens only the routes that
 * set two-factor sign-in up, which use `authenticate.allowingGate`; everything
 * else answers 403 `{ totp_setup_required: true }`. The check is here, in the
 * one place every token is verified, so no route can forget it.
 */
const GATE = 'totp_setup';

/** The normal check: refuses a gatekeeper token. Standard Express (req, res, next). */
function authenticate(req, res, next) {
  return verify(req, res, next, false);
}

/** For the two-factor set-up routes only: a gatekeeper token is accepted. */
authenticate.allowingGate = function authenticateAllowingGate(req, res, next) {
  return verify(req, res, next, true);
};

authenticate.GATE = GATE;

/**
 * The shared check behind authenticate and authenticate.allowingGate.
 * allowGate: true lets a gatekeeper token through. On success sets req.user
 * and passes on to the per-person request limit, which calls next(). On
 * failure answers 401/403 itself and does not call next().
 */
function verify(req, res, next, allowGate) {
  const header = req.headers['authorization'];

  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or malformed Authorization header.' });
  }

  const token = header.slice(7); // strip "Bearer "

  try {
    // Checks the signature with JWT_ACCESS_SECRET, that the algorithm is
    // HS256 (VERIFY_OPTIONS, H-12) and that `exp` has not passed. Throws if not.
    // The token is NOT looked up in the database: a valid access token works
    // until it expires even if the account is deactivated or signed out in
    // the meantime (at most 15 minutes by default).
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET, VERIFY_OPTIONS);

    // Attach the minimal identity object routes and middleware rely on.
    // `sub` (subject) is the users.id UUID; `role` is the ACTIVE role, which
    // may be an additional role chosen with /auth/switch-role rather than
    // users.role.
    req.user = {
      id:   payload.sub,
      email: payload.email,
      role:  payload.role,
      // The refresh-token family this access token belongs to — i.e. WHICH
      // session (v105). switch-role needs it to record the elevation against
      // this session rather than the person, so signing in elsewhere does not
      // inherit it. Absent on tokens issued before v105; callers must cope.
      family: payload.fam || null,
      // true only for a gatekeeper token (password right, two-factor not set up yet).
      gate:   payload.gate === GATE,
    };

    if (req.user.gate && !allowGate) {
      return res.status(403).json({
        error: 'Set up two-factor sign-in to continue. Nothing else in CIRKS opens until it is set up.',
        totp_setup_required: true,
      });
    }

    // The per-person request limit (H-13): here, so it covers every route.
    return userLimit(req, res, next);
  } catch (err) {
    // jsonwebtoken names its errors: TokenExpiredError, JsonWebTokenError
    // (bad signature, malformed, wrong algorithm), NotBeforeError.
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Access token expired.' });
    }
    return res.status(401).json({ error: 'Invalid access token.' });
  }
}

module.exports = authenticate;
