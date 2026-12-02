'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// A separation-of-duties refusal from the database (the v65 triggers raise
// "SoD[<rule>]: <why>") as the answer a person gets: 403, saying which rule
// refused and why, in every environment. It was a 500 "An unexpected error
// occurred" in production, which reads as a crash (H-22, 2026-11-24).
//
// Used by the app.js error handler (every route that calls next(err)) and by
// routes that catch DB errors themselves (e.g. routes/findings).
// Rule names raised by the triggers today: action.complete, action.verify,
// exception.accept, impact_table.publish, risk.validate, role.grant.
//
// The pattern: "SoD[" + rule name (lower-case letters, '_' and '.' only) +
// "]:" + the reason. The `s` flag lets the reason run over several lines.
// A rule name with a digit or capital would NOT match and would fall through
// to the 500 path.
const PATTERN = /^SoD\[([a-z_.]+)\]:\s*(.*)$/s;

/**
 * Turn a database SoD refusal into the HTTP answer to send.
 * @param {Error|any} err  whatever was caught (a pg error carries the trigger's
 *                         RAISE text in err.message)
 * @returns {null | { status: 403, body: { error, rule } }}
 *   null when err is not an SoD refusal (the caller handles it as usual).
 *   body.error reads e.g. "Separation of duties: A risk cannot be validated
 *   by the person who identified it. Someone else must do this."; body.rule is the rule name.
 */
function sodRefusal(err) {
  const sodMatch = PATTERN.exec((err && err.message) || '');
  if (!sodMatch) return null;
  // The trigger's reason, without a trailing full stop (one is added below).
  const why = sodMatch[2].trim().replace(/\.$/, '');
  return {
    status: 403,
    body: {
      error: `Separation of duties: ${why.charAt(0).toUpperCase()}${why.slice(1)}. Someone else must do this.`,
      rule: sodMatch[1],
    },
  };
}

module.exports = { sodRefusal };
