'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// An account that keeps failing to sign in is held for a while, never locked
// (H-13, v188; owner, 2026-11-25). Counted by the email as typed, so an email
// nobody has gets the same answers. A success starts the count again and says
// how many attempts failed; an admin can lift a hold.

const bcrypt = require('bcrypt');
const crypto = require('crypto');
const { authenticator } = require('otplib');
const { app, request, query, tokenFor } = require('./helpers');

const PASSWORD = 'Hold-test-password-1';
const created = [];
const keys = [];

async function makeUser(label) {
  const email = `${label}-${crypto.randomUUID().slice(0, 8)}@hold.test`;
  const { rows: [u] } = await query(
    `INSERT INTO users (email, full_name, password_hash, role, is_active, password_set_at)
     VALUES ($1, $2, $3, 'risk_analyst', TRUE, now()) RETURNING id, email`,
    [email, `Hold ${label}`, await bcrypt.hash(PASSWORD, 4)]);
  created.push(u.id); keys.push(email);
  return u;
}
const login = (email, password, totp_code) => request(app).post('/api/v1/auth/login').send({ email, password, totp_code });
async function fail(email, n) {
  for (let i = 0; i < n; i++) expect((await login(email, 'wrong-password-xx')).status).toBe(401);
}
const strip = (msg) => msg.replace(/\d+ minutes?/, 'N minutes');

afterAll(async () => {
  await query('DELETE FROM sign_in_failures WHERE email_key = ANY($1)', [keys]);
  await query('DELETE FROM sign_in_holds WHERE email_key = ANY($1)', [keys]);
  await query('DELETE FROM audit_log WHERE entity_label = ANY($1) OR entity_id = ANY($2::uuid[])', [keys, created]);
  await query('DELETE FROM refresh_tokens WHERE user_id = ANY($1::uuid[])', [created]);
  await query('DELETE FROM api_request_log WHERE user_id = ANY($1::uuid[])', [created]);
  await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [created]);
});

test('ten failures hold the account: even the right password is refused, with Retry-After, audited', async () => {
  const u = await makeUser('ten');
  await fail(u.email, 9);
  expect((await login(u.email, PASSWORD)).status).toBe(200);   // nine is not enough… and a success resets
  await fail(u.email, 10);
  const res = await login(u.email, PASSWORD);
  expect(res.status).toBe(429);
  expect(res.body.sign_in_held).toBe(true);
  expect(res.body.error).toMatch(/Too many failed sign-in attempts\. Wait about 15 minutes/);
  expect(Number(res.headers['retry-after'])).toBeGreaterThan(800);
  const { rows } = await query(`SELECT human_narrative FROM audit_log WHERE entity_id = $1 AND human_narrative LIKE 'Sign-in held%'`, [u.id]);
  expect(rows).toHaveLength(1);
  expect(rows[0].human_narrative).toMatch(/after 10 failed attempts/);
});

test('an email nobody has gets exactly the same answers and the same hold', async () => {
  const real = await makeUser('real');
  const ghost = `ghost-${crypto.randomUUID().slice(0, 8)}@hold.test`;
  keys.push(ghost);
  await fail(real.email, 10);
  await fail(ghost, 10);
  const a = await login(real.email, 'anything-at-all');
  const b = await login(ghost, 'anything-at-all');
  expect(a.status).toBe(429);
  expect(b.status).toBe(429);
  expect(strip(a.body.error)).toBe(strip(b.body.error));
});

test('a success says how many attempts failed since the last sign-in, and starts the count again', async () => {
  const u = await makeUser('notice');
  expect((await login(u.email, PASSWORD)).body.failed_sign_ins_since_last).toBe(0);
  await fail(u.email, 4);
  const ok = await login(u.email, PASSWORD);
  expect(ok.status).toBe(200);
  expect(ok.body.failed_sign_ins_since_last).toBe(4);
  await fail(u.email, 9);                                      // 4 + 9 would pass 10: the count restarted
  expect((await login(u.email, PASSWORD)).status).toBe(200);
});

test('wrong authenticator codes count too', async () => {
  const u = await makeUser('codes');
  const { body: s } = await login(u.email, PASSWORD);
  const setup = await request(app).post('/api/v1/auth/totp/setup').set('Authorization', `Bearer ${s.access_token}`);
  await request(app).post('/api/v1/auth/totp/confirm').set('Authorization', `Bearer ${s.access_token}`)
    .send({ code: authenticator.generate(setup.body.secret) });
  for (let i = 0; i < 10; i++) expect((await login(u.email, PASSWORD, '000000')).status).toBe(401);
  const res = await login(u.email, PASSWORD, authenticator.clone({ epoch: Date.now() + 30000 }).generate(setup.body.secret));
  expect(res.status).toBe(429);
  const { rows } = await query(`SELECT kind, count(*)::int AS n FROM sign_in_failures WHERE email_key = $1 GROUP BY kind`, [u.email]);
  expect(rows).toEqual([{ kind: 'code', n: 10 }]);
});

test('Account Management shows the hold, and an admin lifts it early, audited', async () => {
  const u = await makeUser('lift');
  await fail(u.email, 10);
  const list = await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${tokenFor('admin')}`);
  const row = list.body.find((x) => x.id === u.id);
  expect(new Date(row.sign_in_held_until) > new Date()).toBe(true);

  const lift = await request(app).post(`/api/v1/admin/users/${u.id}/lift-sign-in-hold`).set('Authorization', `Bearer ${tokenFor('admin')}`);
  expect(lift.status).toBe(200);
  expect((await login(u.email, PASSWORD)).status).toBe(200);
  const again = await request(app).post(`/api/v1/admin/users/${u.id}/lift-sign-in-hold`).set('Authorization', `Bearer ${tokenFor('admin')}`);
  expect(again.status).toBe(409);
  const { rows } = await query(`SELECT 1 FROM audit_log WHERE entity_id = $1 AND human_narrative LIKE 'Sign-in hold lifted%'`, [u.id]);
  expect(rows).toHaveLength(1);

  const analyst = await request(app).post(`/api/v1/admin/users/${u.id}/lift-sign-in-hold`).set('Authorization', `Bearer ${tokenFor('analyst')}`);
  expect(analyst.status).toBe(403);
});

test('a hold ends by itself, and the count starts again after it', async () => {
  const u = await makeUser('ends');
  await fail(u.email, 10);
  expect((await login(u.email, PASSWORD)).status).toBe(429);
  await query(`UPDATE sign_in_holds SET held_from = held_from - interval '20 minutes', held_until = now() - interval '1 second' WHERE email_key = $1`, [u.email]);
  await query(`UPDATE sign_in_failures SET failed_at = failed_at - interval '20 minutes' WHERE email_key = $1`, [u.email]);
  await fail(u.email, 9);
  expect((await login(u.email, PASSWORD)).status).toBe(200);
});
