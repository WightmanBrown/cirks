'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * validate({ body, query }) — check a request's shape before the route sees it
 * (H-07).
 *
 *   const { z } = require('zod');
 *   const body = z.object({ name: z.string().max(200).optional() });
 *   router.patch('/:id', validate({ body }), handler);
 *
 * Why: each route checks its own inputs, and checks them well for what it
 * expects (a reason given, a value from a list), but seldom the TYPE. A number
 * where text belongs reached `name.trim()` and came back as a 500, and the
 * meeting-attachment path traversal (H-09) was an unchecked value doing harm.
 * A schema next to the route says what each field must be, once.
 *
 * What it does:
 *   - refuses a field of the wrong type, or too long, with a 400 that names it;
 *   - drops fields the schema does not name, so a route only ever sees what it
 *     declared (z.object strips unknown keys by default);
 *   - replaces req.body / req.query with the checked values.
 *
 * What it deliberately leaves to the route: whether a field is required, and
 * the rules that need the database or carry their own wording ("say why this
 * rule is being switched off"). Schemas mark most fields optional for that
 * reason, so a route's own messages, and the tests that pin them, stay as
 * they are.
 *
 * New routes declare a schema. Existing ones gain one when next worked on; the
 * sign-in, admin and API-key routes have them (owner, 2026-12-01).
 */

const LABELS = {
  string: 'text', number: 'a number', boolean: 'true or false',
  array: 'a list', object: 'an object', null: 'null',
};

// One readable sentence for the first problem: "role must be text."
function describe(issue) {
  const field = issue.path.length ? issue.path.join('.') : 'The request body';
  switch (issue.code) {
    case 'invalid_type':
      return `${field} must be ${LABELS[issue.expected] || issue.expected}.`;
    case 'too_big':
      return issue.origin === 'array'
        ? `${field} may hold at most ${issue.maximum} entries.`
        : `${field} is too long (at most ${issue.maximum} characters).`;
    case 'too_small':
      return issue.origin === 'array'
        ? `${field} must hold at least ${issue.minimum} entries.`
        : `${field} is too short (at least ${issue.minimum} characters).`;
    case 'invalid_format':
      return `${field} is not a valid ${issue.format === 'guid' ? 'id' : issue.format}.`;
    case 'invalid_value':
      return `${field} must be one of: ${issue.values.join(', ')}.`;
    default:
      return `${field}: ${issue.message}`;
  }
}

function validate({ body, query } = {}) {
  return function checkRequest(req, res, next) {
    for (const [where, schema] of [['body', body], ['query', query]]) {
      if (!schema) continue;
      // An empty or missing body is checked as {}, so optional fields pass.
      const result = schema.safeParse(req[where] ?? {});
      if (!result.success) {
        const issue = result.error.issues[0];
        return res.status(400).json({ error: describe(issue), field: issue.path.join('.') || null });
      }
      req[where] = result.data;
    }
    next();
  };
}

module.exports = validate;
module.exports.describe = describe;
