'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Holding an account that keeps failing to sign in (H-13, v188). See
// db/migrations/0188_sign_in_holds.sql for why it is a hold and not a lock, and
// why it is counted by the email as typed.
//
//   SIGNIN_HOLD_FAILURES   failures that start a hold     (default 10)
//   SIGNIN_HOLD_WINDOW_MIN within how many minutes        (default 15)
//   SIGNIN_HOLD_MIN        how long the hold lasts        (default 15)

// Exports emailKey, heldUntil, recordFailure, heldResponse,
// failuresSinceLastSignIn and settings. Used by auth/authController.js.
// Tables: sign_in_failures and sign_in_holds, written only by the database
// functions record_sign_in_failure() and read via sign_in_held_until()
// (migration 0188); sign_in_failures and users are read directly by
// failuresSinceLastSignIn.
//
// A held account sees
//   429 {"error":"Too many failed sign-in attempts. Wait about 12 minutes and try again,
//        or ask an administrator to lift the hold.","sign_in_held":true}
// An administrator lifts it with POST /admin/users/:id/lift-sign-in-hold.
//
// Read on every call (settings() is a function), so the tests can vary them.

const { query } = require('../db/pool');

// The whole-number value of environment variable `name` if it is above 0,
// else `dflt`. So 0 cannot switch the hold off.
const num = (name, dflt) => {
  const v = parseInt(process.env[name] || '', 10);
  return Number.isFinite(v) && v > 0 ? v : dflt;
};
const settings = () => ({
  failures: num('SIGNIN_HOLD_FAILURES', 10),
  windowMin: num('SIGNIN_HOLD_WINDOW_MIN', 15),
  holdMin: num('SIGNIN_HOLD_MIN', 15),
});

// What a failure is counted against: the email as typed, trimmed, in lower
// case, cut to 320 characters (the longest an email address can be). Counted
// by the typed email, not the user id, so an email nobody has is held exactly
// like a real one and a hold reveals nothing.
const emailKey = (email) => String(email ?? '').trim().toLowerCase().slice(0, 320);

/** The end of the hold on this email now, or null. */
async function heldUntil(key) {
  const { rows: [r] } = await query('SELECT sign_in_held_until($1) AS until', [key]);
  return r?.until || null;
}

/**
 * Record one failed attempt against `key` (from emailKey). kind is
 * 'password', 'code' or 'recovery_code'; ip the client address. The database
 * function starts a hold when the failures in the window reach the limit.
 * Resolves to nothing; throws on a database error.
 */
async function recordFailure(key, kind, ip) {
  const s = settings();
  await query('SELECT record_sign_in_failure($1, $2, $3, $4, $5, $6)',
    [key, kind, ip || null, s.failures, s.windowMin, s.holdMin]);
}

/** The same words for every email, real or not, so a hold tells nobody whether an account exists. */
// `until` is the hold's end (a timestamp); answers 429 with Retry-After in seconds.
function heldResponse(res, until) {
  const minutes = Math.max(1, Math.ceil((new Date(until) - Date.now()) / 60000));
  res.set('Retry-After', String(minutes * 60));
  return res.status(429).json({
    error: `Too many failed sign-in attempts. Wait about ${minutes} minute${minutes === 1 ? '' : 's'} and try again, or ask an administrator to lift the hold.`,
    sign_in_held: true,
  });
}

/**
 * Failed attempts on this account since it last signed in: told to the
 * person at this sign-in. Read BEFORE last_login_at moves on.
 */
// Returns a whole number. With no previous sign-in, counts the last 30 days.
// The email comparison is lower(u.email) against the stored key, so failures
// typed with extra spaces or different case still count.
async function failuresSinceLastSignIn(userId) {
  const { rows: [r] } = await query(
    `SELECT count(*)::int AS n FROM sign_in_failures f, users u
      WHERE u.id = $1 AND f.email_key = lower(u.email)
        AND f.failed_at > COALESCE(u.last_login_at, now() - interval '30 days')`, [userId]);
  return r?.n ?? 0;
}

module.exports = { emailKey, heldUntil, recordFailure, heldResponse, failuresSinceLastSignIn, settings };
