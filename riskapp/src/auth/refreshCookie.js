'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The refresh token lives in a cookie the page cannot read (H-02).
//
// The refresh token keeps a person signed in for 30 days. It used to be handed
// to the browser in the login answer and kept in localStorage, where any script
// running on the page could read it. One cross-site scripting bug would then
// have given an attacker a session that outlives the page by a month. Now the
// server sets it as an HttpOnly cookie: the browser sends it back by itself,
// and no script on the page, ours or anyone else's, can read it. The access
// token (15 minutes) is kept in the page's memory only (api/client.js).
//
// How the cookie is set, and why:
//   HttpOnly            scripts cannot read it, which is the point of H-02.
//   SameSite=Strict     the browser sends it only on requests from CIRKS's own
//                       pages, never from a link or form on another site, so
//                       another site cannot make the browser refresh or sign
//                       out (cross-site request forgery).
//   Secure              only over HTTPS. Set from req.secure, which is true
//                       behind Caddy (app.js trusts one proxy in production).
//                       A developer machine on plain http://localhost gets a
//                       cookie without it, or the browser would drop it.
//   Path=/api/v1/auth   sent only to the sign-in routes that need it, not with
//                       every API call.
//
// Belt and braces against forgery: refresh and logout also insist on a JSON
// request (requireJson). A form on another site can only send form or plain
// text bodies; a JSON body from another origin needs the browser to ask the
// server first (a CORS preflight), and CIRKS answers no other origin.

const NAME = 'cirks_refresh';
const PATH = '/api/v1/auth';

function maxAgeMs() {
  const days = parseInt(process.env.JWT_REFRESH_EXPIRES_DAYS || '30', 10);
  return days * 24 * 60 * 60 * 1000;
}

function options(req) {
  return { httpOnly: true, sameSite: 'strict', secure: !!req.secure, path: PATH };
}

/** Give the browser the refresh token, as a cookie it keeps for the session's lifetime. */
function set(req, res, token) {
  res.cookie(NAME, token, { ...options(req), maxAge: maxAgeMs() });
}

/** Tell the browser to forget the refresh token (signed out, or the session is over). */
function clear(req, res) {
  res.clearCookie(NAME, options(req));
}

/**
 * The refresh token the browser sent, or null. Read straight from the Cookie
 * header: this is the only cookie CIRKS uses, so a cookie library would be a
 * dependency for one line.
 */
function read(req) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === NAME) {
      const value = part.slice(eq + 1).trim();
      try { return decodeURIComponent(value) || null; } catch { return null; }
    }
  }
  return null;
}

/**
 * Refuse anything that is not a JSON request (see the forgery note above).
 * The front end always sends JSON; a 415 here means the request did not come
 * from CIRKS's own pages.
 */
function requireJson(req, res, next) {
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'Send this request as JSON (Content-Type: application/json).' });
  }
  next();
}

module.exports = { NAME, PATH, set, clear, read, requireJson };
