'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// After a write that can change what a security solution delivers — a
// component's state, a solution's parts, a rule, a choice, a threat identified —
// bring every system's security record up to date before the response goes out
// (v152): implied objectives recorded, complete solutions counted as chosen,
// each objective's status set from its solution. settle_system_security() audits
// each change with its reason.
//
// It runs for the whole register, not one system: a part on a security system or
// an organisation-wide component changes every system that relies on it. Before
// the response ends, so the page's own re-read sees the settled state.
//
// Most saves change nothing it reads (a risk, an action, a meeting), so since
// v193 settle_system_security() first checks whether any table it reads has
// changed since it last ran, or the day has, and returns at once if not: a
// risk save went from about 200 ms to 7. The check is in the database, beside
// the triggers that note the changes, so a save made any other way counts too.
//
// SETTLE_AFTER_WRITE=off skips it — for bulk loads that drive the API thousands
// of times and settle once at the end.

//
// Exports the middleware function. Mounted by the architecture, components,
// controls, risks, suppliers, systems and threats routers. Calls the database
// function settle_system_security(), which writes system_controls,
// system_solution_choices and audit_log.
//
// How: it wraps res.end, the last thing Express calls to send a response, so
// that the settle runs after the route has finished its work and before the
// answer leaves. A refused write (status 400 or above) is not settled.
// A failure in the settle does not fail the request (the write already
// happened); the console shows
//   [settle] <PostgreSQL error>
// and the record catches up on the next write or read that settles.

const { query } = require('../db/pool');

module.exports = function settleAfterWrite(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS'
      || process.env.SETTLE_AFTER_WRITE === 'off') return next();
  // The original res.end, kept so the wrapper can call it and put it back.
  const end = res.end;
  res.end = function settleThenEnd(...args) {
    res.end = end;
    if (res.statusCode >= 400) return end.apply(res, args);
    query('SELECT settle_system_security()')
      .catch((err) => console.error('[settle]', err.message))
      .finally(() => end.apply(res, args));
    return res;
  };
  return next();
};
