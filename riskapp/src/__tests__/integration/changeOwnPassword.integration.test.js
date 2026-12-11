'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Changing your own password (2026-12-09): POST /auth/password checks the
// current password in the database, applies the one password rule, records the
// change in the audit log (v190 trigger) and ends every OTHER session.

const bcrypt = require('bcrypt');
const { app, request, query, refreshCookieOf, refreshWith, IT_DEPT } = require('./helpers');

const EMAIL = 'cop.person@org.local';
const OLD = 'Starting-Password-2026';
const NEW = 'My-Own-Password-2026';
let userId;

const signIn = (password) => request(app).post('/api/v1/auth/login').send({ email: EMAIL, password });
const change = (token, body) => request(app).post('/api/v1/auth/password').set('Authorization', `Bearer ${token}`).send(body);

beforeAll(async () => {
  const hash = await bcrypt.hash(OLD, 4);
  userId = (await query(
    `INSERT INTO users (email, full_name, password_hash, role, department_id, password_set_at)
     VALUES ($1, 'COP Person', $2, 'risk_analyst', $3, now())
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_active = TRUE
     RETURNING id`, [EMAIL, hash, IT_DEPT])).rows[0].id;
  await query(`DELETE FROM refresh_tokens WHERE user_id = $1`, [userId]);
});

afterAll(async () => {
  await query(`DELETE FROM refresh_tokens WHERE user_id = $1`, [userId]);
  await query(`UPDATE users SET is_active = FALSE WHERE id = $1`, [userId]);
});

let here, hereCookie, elsewhereCookie;

test('signed in twice, as from two browsers', async () => {
  const a = await signIn(OLD); const b = await signIn(OLD);
  expect(a.status).toBe(200); expect(b.status).toBe(200);
  here = a.body.session?.access_token || a.body.access_token;
  hereCookie = refreshCookieOf(a); elsewhereCookie = refreshCookieOf(b);
  expect(here).toBeTruthy();
});

test('refuses a wrong current password, a weak new one, or the same one', async () => {
  const wrong = await change(here, { current_password: 'not-it', new_password: NEW });
  expect(wrong.status).toBe(400); expect(wrong.body.error).toMatch(/current password is not right/);
  const weak = await change(here, { current_password: OLD, new_password: 'short' });
  expect(weak.status).toBe(400); expect(weak.body.error).toMatch(/at least 12/);
  const same = await change(here, { current_password: OLD, new_password: OLD });
  expect(same.status).toBe(400); expect(same.body.error).toMatch(/different/);
  const none = await change(here, { new_password: NEW });
  expect(none.status).toBe(400);
});

test('changes it, audits it, and ends the other session but not this one', async () => {
  const res = await change(here, { current_password: OLD, new_password: NEW });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: true, other_sessions_ended: 1 });

  expect((await signIn(OLD)).status).toBe(401);
  expect((await signIn(NEW)).status).toBe(200);
  expect((await refreshWith(hereCookie)).status).toBe(200);
  expect((await refreshWith(elsewhereCookie)).status).toBe(401);

  const { rows } = await query(
    `SELECT user_id FROM audit_log WHERE entity_id = $1 AND changes->>'password_hash' = 'changed' ORDER BY created_at DESC LIMIT 1`, [userId]);
  expect(rows[0]?.user_id).toBe(userId);
});

test('needs a signed-in person', async () => {
  expect((await request(app).post('/api/v1/auth/password').send({ current_password: NEW, new_password: 'Another-Password-1' })).status).toBe(401);
});
