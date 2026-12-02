'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Two-factor sign-in required for everyone (H-05, v187; owner, 2026-11-24): "a
// system wide setting which is set by the admin so that nobody can turn it off
// ... username and password access to a gatekeeper which then enforces 2FA."
// And the way back when an authenticator is lost: recovery codes, an admin's
// Reset 2FA, and db/reset-totp.js on the host.

const bcrypt = require('bcrypt');
const crypto = require('crypto');
const { authenticator } = require('otplib');
const { app, request, query, pool, USERS, refreshCookieOf, refreshWith } = require('./helpers');
const resetTotpCli = require('../../../db/reset-totp');

const PASSWORD = 'Two-factor-test-123';
const created = [];

// A code for the step `ahead` steps from now: each code is accepted once, and
// only for a later step than the last one used, so a test moves forward.
const codeAt = (secret, ahead = 0) => authenticator.clone({ epoch: Date.now() + ahead * 30000 }).generate(secret);

async function makeUser(role, label) {
  const email = `${label}-${crypto.randomUUID().slice(0, 8)}@totp.test`;
  const hash = await bcrypt.hash(PASSWORD, 4);
  const { rows: [u] } = await query(
    `INSERT INTO users (email, full_name, password_hash, role, is_active, password_set_at)
     VALUES ($1, $2, $3, $4, TRUE, now()) RETURNING id, email, role`, [email, `Test ${label}`, hash, role]);
  created.push(u.id);
  return u;
}

const login = (u, totp_code) => request(app).post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD, totp_code });
const withToken = (token, method, url) => request(app)[method](url).set('Authorization', `Bearer ${token}`);

/** Sets two-factor sign-in up with the given token (full or gatekeeper); returns the secret and the answer. */
async function enrol(token) {
  const setup = await withToken(token, 'post', '/api/v1/auth/totp/setup');
  expect(setup.status).toBe(200);
  const confirm = await withToken(token, 'post', '/api/v1/auth/totp/confirm').send({ code: codeAt(setup.body.secret) });
  expect(confirm.status).toBe(200);
  return { secret: setup.body.secret, body: confirm.body, cookie: refreshCookieOf(confirm) };
}

let admin;          // an admin who sets two-factor up and then requires it
let adminSecret;
let adminToken;
let adminStep = 1;  // next step ahead to use for the admin's codes

async function setRequired(required, reason = 'integration test') {
  return withToken(adminToken, 'patch', '/api/v1/admin/two-factor').send({ required, reason });
}

beforeAll(async () => {
  await query(`UPDATE org_config SET totp_required = FALSE, totp_required_changed_by = NULL,
                                      totp_required_changed_at = NULL, totp_required_reason = NULL`);
  admin = await makeUser('admin', 'admin');
  const first = await login(admin);
  expect(first.status).toBe(200);
  expect(first.body.access_token).toBeTruthy();   // off: a password is enough
  adminToken = first.body.access_token;
});

afterAll(async () => {
  await query(`UPDATE org_config SET totp_required = FALSE, totp_required_changed_by = NULL,
                                      totp_required_changed_at = NULL, totp_required_reason = NULL`);
  await query(`DELETE FROM audit_log WHERE entity_type = 'org_config' AND field_name = 'totp_required'`);
  const { rows: refs } = await query(
    `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
       FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass AND c.confdeltype IN ('a', 'r')
        AND array_length(c.conkey, 1) = 1`);
  for (const id of created) {
    for (const { tbl, col } of refs) {
      if (tbl === 'refresh_tokens') continue;
      await query(`UPDATE ${tbl} SET ${col} = $2 WHERE ${col} = $1`, [id, USERS.admin.id]);
    }
    await query('DELETE FROM refresh_tokens WHERE user_id = $1', [id]);
    await query('DELETE FROM audit_log WHERE user_id = $1 OR entity_id = $1', [id]);
    await query('DELETE FROM api_request_log WHERE user_id = $1', [id]);
    await query('DELETE FROM users WHERE id = $1', [id]);
  }
});

describe('switching the requirement on', () => {
  test('an admin without two-factor sign-in cannot require it (they would be stopped first)', async () => {
    const res = await setRequired(true);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/your own account first/);
  });

  test('a reason is required', async () => {
    const res = await withToken(adminToken, 'patch', '/api/v1/admin/two-factor').send({ required: true, reason: ' ' });
    expect(res.status).toBe(400);
  });

  test('setting it up gives ten recovery codes', async () => {
    const { secret, body } = await enrol(adminToken);
    adminSecret = secret;
    expect(body.recovery_codes).toHaveLength(10);
    expect(new Set(body.recovery_codes).size).toBe(10);
    for (const c of body.recovery_codes) expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect(body.session).toBeUndefined();   // a full session already: nothing new to hand out
  });

  test('once set up, the admin requires it, with a reason, audited; sessions without a second factor end', async () => {
    const other = await makeUser('risk_analyst', 'signed-in');
    const before = await login(other);
    expect(refreshCookieOf(before)).toBeTruthy();

    const res = await setRequired(true, 'go-live policy');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ required: true, reason: 'go-live policy', you_have_it: true });
    expect(res.body.sessions_ended).toBeGreaterThan(0);

    const { rows: [t] } = await query(
      'SELECT revoked_at FROM refresh_tokens WHERE user_id = $1 ORDER BY issued_at DESC LIMIT 1', [other.id]);
    expect(t.revoked_at).not.toBeNull();
    const { rows: [a] } = await query(
      `SELECT old_value, new_value, human_narrative FROM audit_log
        WHERE entity_type = 'org_config' AND field_name = 'totp_required' ORDER BY created_at DESC LIMIT 1`);
    expect(a).toMatchObject({ old_value: 'off', new_value: 'on' });
    expect(a.human_narrative).toMatch(/Reason: go-live policy/);

    const again = await setRequired(true);
    expect(again.status).toBe(409);
  });
});

describe('the gatekeeper', () => {
  let newcomer;

  test('a password alone gives a gatekeeper token, not a session — as often as it takes', async () => {
    newcomer = await makeUser('information_asset_owner', 'newcomer');
    for (let i = 0; i < 2; i++) {
      const res = await login(newcomer);
      expect(res.status).toBe(200);
      expect(res.body.totp_setup_required).toBe(true);
      expect(res.body.setup_token).toBeTruthy();
      expect(res.body.access_token).toBeUndefined();
      expect(res.body.refresh_token).toBeUndefined();
      expect(refreshCookieOf(res)).toBeUndefined();   // no session cookie either
    }
    const { rows } = await query('SELECT 1 FROM refresh_tokens WHERE user_id = $1', [newcomer.id]);
    expect(rows).toHaveLength(0);
  });

  test('the gatekeeper token opens nothing in CIRKS', async () => {
    const { body } = await login(newcomer);
    for (const url of ['/api/v1/systems', '/api/v1/users/me/capabilities', '/api/v1/risks/current', '/api/v1/departments']) {
      const res = await withToken(body.setup_token, 'get', url);
      expect(res.status).toBe(403);
      expect(res.body.totp_setup_required).toBe(true);
    }
    const sw = await withToken(body.setup_token, 'post', '/api/v1/auth/switch-role').send({ role: 'information_asset_owner' });
    expect(sw.status).toBe(403);
    const off = await withToken(body.setup_token, 'post', '/api/v1/auth/totp/disable').send({});
    expect(off.status).toBe(403);
  });

  test('it opens the set-up, and setting it up leads straight on into CIRKS', async () => {
    const { body } = await login(newcomer);
    const status = await withToken(body.setup_token, 'get', '/api/v1/auth/totp');
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ enabled: false, required: true });

    const { secret, body: done, cookie } = await enrol(body.setup_token);
    expect(done.recovery_codes).toHaveLength(10);
    expect(done.session.access_token).toBeTruthy();
    expect(cookie).toBeTruthy();                    // the refresh token, as a cookie (H-02)
    expect(done.session.user.email).toBe(newcomer.email);

    const caps = await withToken(done.session.access_token, 'get', '/api/v1/users/me/capabilities');
    expect(caps.status).toBe(200);

    // From now on the password needs the code.
    const pw = await login(newcomer);
    expect(pw.status).toBe(401);
    expect(pw.body.totp_required).toBe(true);
    const ok = await login(newcomer, codeAt(secret, 1));
    expect(ok.status).toBe(200);
    expect(ok.body.access_token).toBeTruthy();
  });

  test('a session that renews itself without a second factor is refused', async () => {
    const lagger = await makeUser('risk_analyst', 'lagger');
    await query('UPDATE org_config SET totp_required = FALSE');
    const signedIn = await login(lagger);
    await query('UPDATE org_config SET totp_required = TRUE');   // as if switched on after they signed in
    const res = await refreshWith(refreshCookieOf(signedIn));
    expect(res.status).toBe(401);
    expect(res.body.totp_setup_required).toBe(true);
  });
});

describe('nobody can switch it off for themselves', () => {
  test('switching off is refused while it is required', async () => {
    const res = await withToken(adminToken, 'post', '/api/v1/auth/totp/disable')
      .send({ password: PASSWORD, code: codeAt(adminSecret, adminStep++) });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/required for everyone/);
    const { rows: [u] } = await query('SELECT totp_enabled FROM users WHERE id = $1', [admin.id]);
    expect(u.totp_enabled).toBe(true);
  });
});

describe('a lost authenticator', () => {
  let person;
  let codes;
  let secret;

  beforeAll(async () => {
    person = await makeUser('ciso', 'lost-phone');
    const { body } = await login(person);
    let done;
    ({ secret, body: done } = await enrol(body.setup_token));
    codes = done.recovery_codes;
  });

  test('a recovery code signs in once, is audited, and never works again', async () => {
    const first = await login(person, codes[0].toUpperCase().replace('-', ' '));
    expect(first.status).toBe(200);
    expect(first.body.access_token).toBeTruthy();
    const again = await login(person, codes[0]);
    expect(again.status).toBe(401);
    expect(again.body.error).toMatch(/has been used/);

    const status = await withToken(first.body.access_token, 'get', '/api/v1/auth/totp');
    expect(status.body.recovery_codes_left).toBe(9);
    const { rows } = await query(
      `SELECT human_narrative FROM audit_log WHERE entity_id = $1 AND human_narrative LIKE 'Signed in with a recovery code%'`, [person.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].human_narrative).toMatch(/9 left/);
  });

  test('new recovery codes need a code from the app, and replace the old ones', async () => {
    const { body } = await login(person, codes[1]);
    const refused = await withToken(body.access_token, 'post', '/api/v1/auth/totp/recovery-codes').send({ code: '000000' });
    expect(refused.status).toBe(400);
    const made = await withToken(body.access_token, 'post', '/api/v1/auth/totp/recovery-codes').send({ code: codeAt(secret, 1) });
    expect(made.status).toBe(200);
    expect(made.body.recovery_codes).toHaveLength(10);
    const old = await login(person, codes[2]);
    expect(old.status).toBe(401);
    const fresh = await login(person, made.body.recovery_codes[0]);
    expect(fresh.status).toBe(200);
    codes = made.body.recovery_codes.slice(1);
  });

  test("an admin's Reset 2FA clears the authenticator and the recovery codes; next sign-in is the gatekeeper", async () => {
    const res = await withToken(adminToken, 'post', `/api/v1/admin/users/${person.id}/reset-totp`);
    expect(res.status).toBe(200);
    const { rows: [c] } = await query('SELECT count_recovery_codes($1) AS n', [person.id]);
    expect(c.n).toBe(0);
    const next = await login(person, codes[2]);
    expect(next.body.totp_setup_required).toBe(true);
  });

  test('db/reset-totp.js clears it from the host, ends the sessions, and is audited', async () => {
    const { body } = await login(person);
    const { cookie } = await enrol(body.setup_token);
    expect(cookie).toBeTruthy();

    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await resetTotpCli.main(['node', 'db/reset-totp.js', '--email', person.email.toUpperCase()], pool);
    } finally { log.mockRestore(); }

    const { rows: [u] } = await query('SELECT totp_enabled, count_recovery_codes(id) AS n FROM users WHERE id = $1', [person.id]);
    expect(u).toEqual({ totp_enabled: false, n: 0 });
    const { rows: live } = await query('SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL', [person.id]);
    expect(live).toHaveLength(0);
    const { rows: a } = await query(
      `SELECT 1 FROM audit_log WHERE entity_id = $1 AND human_narrative LIKE '%db/reset-totp.js%'`, [person.id]);
    expect(a).toHaveLength(1);
    await expect(resetTotpCli.main(['node', 'db/reset-totp.js', '--email', 'nobody@totp.test'], pool))
      .rejects.toThrow(/No account/);
  });
});

describe('switching the requirement off', () => {
  test('needs a reason too; then a password is enough again', async () => {
    const res = await setRequired(false, 'test over');
    expect(res.status).toBe(200);
    expect(res.body.required).toBe(false);
    const someone = await makeUser('risk_analyst', 'after');
    const r = await login(someone);
    expect(r.body.access_token).toBeTruthy();
  });

  test('only an admin may change it', async () => {
    const analyst = await makeUser('risk_analyst', 'not-admin');
    const { body } = await login(analyst);
    const res = await withToken(body.access_token, 'patch', '/api/v1/admin/two-factor').send({ required: true, reason: 'x' });
    expect(res.status).toBe(403);
  });
});
