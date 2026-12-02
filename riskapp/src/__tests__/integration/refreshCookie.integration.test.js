'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The refresh token lives in an HttpOnly cookie (H-02), against the real
// database.
//
// What this proves, end to end through the real routes:
//   - signing in sets the cookie and puts no refresh token in the body;
//   - a refresh reads the cookie, rotates it, and the old one stops working;
//   - two tabs refreshing with the same cookie at the same moment do not sign
//     the person out (409 refresh_raced, nothing revoked);
//   - the same old cookie sent again later IS treated as theft, and the whole
//     session ends, as before H-02;
//   - signing out ends the session the cookie names and clears the cookie;
//   - a refresh with no cookie, or not sent as JSON, is refused.
// The browser half (memory-only access token, retry on 409) is in
// riskapp-frontend/src/api/client.test.js.

const { query, request, app, USERS, refreshCookieOf, refreshWith } = require('./helpers');

const EMAIL = 'itg-cookie@org.local';
let person;

beforeAll(async () => {
  const { rows } = await query(
    `INSERT INTO users (email, full_name, role, password_hash, is_active, department_id)
     VALUES ($2, 'ITG Cookie', 'risk_analyst',
             (SELECT password_hash FROM users WHERE id = $1), TRUE,
             (SELECT department_id FROM users WHERE id = $1))
     RETURNING id`, [USERS.analyst.id, EMAIL]);
  person = rows[0].id;
});

afterAll(async () => {
  await query('DELETE FROM refresh_tokens WHERE user_id = $1', [person]);
  await query('DELETE FROM users WHERE id = $1', [person]);
});

const signIn = () => request(app).post('/api/v1/auth/login').send({ email: EMAIL, password: 'Riskapp123' });

async function liveTokens() {
  const { rows } = await query('SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL', [person]);
  return rows[0].n;
}

// Moves a rotation back in time, so the old token is past the ten-second
// window in which a second use counts as a race between tabs, not theft.
async function ageRotations() {
  await query(`UPDATE refresh_tokens SET revoked_at = revoked_at - interval '1 minute'
                WHERE user_id = $1 AND revoked_at IS NOT NULL`, [person]);
}

beforeEach(async () => {
  await query('DELETE FROM refresh_tokens WHERE user_id = $1', [person]);
});

test('signing in sets the refresh token as an HttpOnly cookie, never in the body', async () => {
  const res = await signIn();
  expect(res.status).toBe(200);
  expect(res.body.access_token).toBeTruthy();
  expect(res.body.refresh_token).toBeUndefined();
  const raw = res.headers['set-cookie'].find((c) => c.startsWith('cirks_refresh='));
  expect(raw).toMatch(/HttpOnly/);
  expect(raw).toMatch(/SameSite=Strict/);
  expect(raw).toMatch(/Path=\/api\/v1\/auth/);
  expect(refreshCookieOf(res)).toBeTruthy();
});

test('a refresh reads the cookie and rotates it', async () => {
  const first = refreshCookieOf(await signIn());
  const r = await refreshWith(first);
  expect(r.status).toBe(200);
  expect(r.body.access_token).toBeTruthy();
  expect(r.body.refresh_token).toBeUndefined();
  const second = refreshCookieOf(r);
  expect(second).toBeTruthy();
  expect(second).not.toBe(first);
  expect(await liveTokens()).toBe(1);   // the old one is revoked, the new one live
});

test('two tabs refreshing with the same cookie at once: the second is told to retry, nobody is signed out', async () => {
  const cookie = refreshCookieOf(await signIn());
  const [a, b] = await Promise.all([refreshWith(cookie), refreshWith(cookie)]);
  const statuses = [a.status, b.status].sort();
  expect(statuses).toEqual([200, 409]);
  const raced = a.status === 409 ? a : b;
  const won = a.status === 200 ? a : b;
  expect(raced.body.refresh_raced).toBe(true);
  expect(refreshCookieOf(raced)).toBeUndefined();      // the cookie is left alone

  // The retry the page makes carries the cookie the winner set, and works.
  const retry = await refreshWith(refreshCookieOf(won));
  expect(retry.status).toBe(200);
  expect(await liveTokens()).toBe(1);
});

test('an old cookie sent again after the race window is reuse: the whole session ends', async () => {
  const first = refreshCookieOf(await signIn());
  const r = await refreshWith(first);
  const current = refreshCookieOf(r);
  await ageRotations();

  const stolen = await refreshWith(first);
  expect(stolen.status).toBe(401);
  expect(stolen.body.error).toMatch(/reuse/i);
  expect(stolen.headers['set-cookie'].join(';')).toMatch(/cirks_refresh=;/);   // cleared
  expect(await liveTokens()).toBe(0);

  // Including the token the real person holds: they sign in again.
  expect((await refreshWith(current)).status).toBe(401);
});

test('signing out ends the session the cookie names and clears the cookie', async () => {
  const cookie = refreshCookieOf(await signIn());
  const out = await request(app).post('/api/v1/auth/logout').set('Cookie', `cirks_refresh=${cookie}`).send({});
  expect(out.status).toBe(204);
  expect(out.headers['set-cookie'].join(';')).toMatch(/cirks_refresh=;/);
  expect(await liveTokens()).toBe(0);
  expect((await refreshWith(cookie)).status).toBe(401);
});

test('a refresh with no cookie is refused', async () => {
  const res = await request(app).post('/api/v1/auth/refresh').send({});
  expect(res.status).toBe(401);
});

test('a refresh not sent as JSON is refused before the token is looked at', async () => {
  const cookie = refreshCookieOf(await signIn());
  const res = await request(app).post('/api/v1/auth/refresh')
    .set('Cookie', `cirks_refresh=${cookie}`).type('form').send('a=1');
  expect(res.status).toBe(415);
  expect(await liveTokens()).toBe(1);   // untouched
});

test('a refresh token in the body, as before H-02, is ignored', async () => {
  const signedIn = await signIn();
  const cookie = refreshCookieOf(signedIn);
  const res = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: cookie });
  expect(res.status).toBe(401);
});
