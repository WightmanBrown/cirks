'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Integration test — POST /api/v1/auth/login
 *
 * Proves:
 *   1. Returns 400 when email or password is missing.
 *   2. Returns 401 when user is not found.
 *   3. Returns 401 when password is wrong.
 *   4. Returns 401 when account is inactive.
 *   5. Returns 401 when TOTP is enabled but no code is supplied.
 *   6. Returns 401 when TOTP code is invalid.
 *   7. Returns 200 with access_token and user on success (no TOTP); the
 *      refresh token is set as an HttpOnly cookie, never in the body (H-02).
 *   8. Returns 200 on success when TOTP is enabled and code is valid.
 *   9. user object contains id, email, full_name, role, and roles array.
 *   10. Returns 500 on unexpected database error.
 */

const request = require('supertest');
const bcrypt  = require('bcrypt');
const jwt     = require('jsonwebtoken');

// ── Mock otplib before app loads ──────────────────────────────────────────────

jest.mock('otplib', () => ({
  totp: {
    options: {},
    check: jest.fn(),
  },
}));

const { totp } = require('otplib');

// ── Mock pg pool ──────────────────────────────────────────────────────────────

jest.mock('../db/pool', () => {
  const mockQuery = jest.fn();
  return {
    pool:  { query: mockQuery, on: jest.fn() },
    query: mockQuery,
  };
});

const { query: mockQuery } = require('../db/pool');

// ── Mock requestLogger ────────────────────────────────────────────────────────

// The per-account hold (H-13) has its own integration test; here it is never on.
jest.mock('../auth/signInHold', () => ({
  emailKey: (e) => String(e ?? '').trim().toLowerCase(),
  heldUntil: jest.fn(async () => null),
  recordFailure: jest.fn(async () => {}),
  heldResponse: jest.fn(),
  failuresSinceLastSignIn: jest.fn(async () => 0),
}));

jest.mock('../middleware/requestLogger', () => {
  return (req, res, next) => {
    res.on('finish', () => {});
    next();
  };
});

// ── App under test ────────────────────────────────────────────────────────────

const createApp = require('../app');
const app       = createApp();

// ── Fixtures ──────────────────────────────────────────────────────────────────

// Pre-hashed password — generated once to keep tests fast.
// Plaintext: 'correct-password'
const PASSWORD_HASH = bcrypt.hashSync('correct-password', 4); // low rounds for speed

const BASE_USER = {
  id:            'user-ciso-uuid',
  email:         'ciso@example.com',
  full_name:     'Chris CISO',
  role:          'ciso',
  // v112 (H-17): the controller no longer selects a hash. It calls
  // verify_user_credentials(), which does the bcrypt comparison inside the
  // database and returns a verdict. The fixture is that verdict.
  password_ok:   true,
  totp_enabled:  false,
  is_active:     true,
};

const ROLE_ROWS = [
  { role: 'ciso' },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Set up mockQuery for a successful login sequence:
 *   1. User fetch         → userRow
 *   1b. (no second factor) org_config.totp_required → false
 *   2. Roles fetch        → roleRows
 *   3. Insert token       → { rows: [] }
 *   4. Update last_login  → { rows: [] }
 */
function dbSuccessfulLogin({ userRow = BASE_USER, roleRows = ROLE_ROWS } = {}) {
  mockQuery.mockResolvedValueOnce({ rows: [userRow],  rowCount: 1 });  // user fetch
  // No second factor on the account: is two-factor sign-in required? (v187) No.
  if (!userRow.totp_enabled) mockQuery.mockResolvedValueOnce({ rows: [{ totp_required: false }], rowCount: 1 });
  mockQuery
    .mockResolvedValueOnce({ rows: roleRows,   rowCount: roleRows.length }) // roles
    .mockResolvedValueOnce({ rows: [],         rowCount: 1 })  // insert token
    .mockResolvedValueOnce({ rows: [],         rowCount: 1 }); // last_login_at
}

function dbUserNotFound() {
  // No row back: an unknown email, or a wrong password. The function does the
  // constant-cost bcrypt internally, so the controller just sees nothing.
  mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
}

function dbThrows() {
  mockQuery.mockRejectedValueOnce(new Error('connection refused'));
}

// ── Setup ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  totp.check.mockReturnValue(false);
});

// ── Body validation ───────────────────────────────────────────────────────────

describe('POST /api/v1/auth/login — body validation', () => {

  test('returns 400 when email is missing', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ password: 'correct-password' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/email and password are required/i);
  });

  test('returns 400 when password is missing', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/email and password are required/i);
  });

});

// ── Credential validation ─────────────────────────────────────────────────────

describe('POST /api/v1/auth/login — email case-insensitivity', () => {

  test('looks up the user case-insensitively (mixed-case stored emails)', async () => {
    dbSuccessfulLogin();

    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'S.Topping@MIG.local', password: 'correct-password' });

    // Stored emails can be mixed-case (CSV-imported), so the lookup MUST be
    // case-insensitive — a case-sensitive match silently 401s valid users.
    //
    // v112 moved that lowering INSIDE verify_user_credentials, which does
    // lower(btrim(...)) on both sides. A mocked test cannot see into the
    // function, so all it can pin here is that the controller passes the
    // address through UNMANGLED and lets the database normalise it. The
    // behaviour itself is pinned for real in
    // integration/authLogin.integration.test.js, against actual mixed-case rows.
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/verify_user_credentials/);
    expect(params[0]).toBe('S.Topping@MIG.local');
  });

});

describe('POST /api/v1/auth/login — credential validation', () => {

  test('returns 401 when user is not found', async () => {
    dbUserNotFound();

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'correct-password' });

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/invalid credentials/i);
  });

  test('returns 401 when password is wrong', async () => {
    // The verdict now comes FROM the database, so a wrong password is a row
    // with password_ok false — not an absent row, which is the unknown-email
    // case above. Both must 401 with the same message.
    mockQuery.mockResolvedValueOnce({ rows: [{ ...BASE_USER, password_ok: false }], rowCount: 1 });

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'wrong-password' });

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/invalid credentials/i);
  });

  test('returns 401 when account is inactive', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ ...BASE_USER, is_active: false }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password' });

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/invalid credentials/i);
  });

});

// ── TOTP ──────────────────────────────────────────────────────────────────────

describe('POST /api/v1/auth/login — TOTP', () => {

  // v166 (H-05): the code is checked by verify_user_totp() INSIDE the database,
  // because the app role holds no SELECT on the secret (H-17). These tests pin
  // the controller's side: no code → asked for one; a wrong code → refused;
  // no token is ever issued down a refused path. The SQL itself is tested
  // against otplib in totp.integration.test.js.
  const TOTP_USER = { ...BASE_USER, totp_enabled: true };

  test('without a code, the account is asked for one and no database check runs', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [TOTP_USER], rowCount: 1 });
    const res = await request(app).post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password' });
    expect(res.status).toBe(401);
    expect(res.body.totp_required).toBe(true);
    expect(res.body.access_token).toBeUndefined();
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('a code the database rejects is refused, and no token is issued', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [TOTP_USER], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ ok: false }], rowCount: 1 });
    const res = await request(app).post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password', totp_code: '123456' });
    expect(res.status).toBe(401);
    expect(res.body.totp_required).toBe(true);
    expect(res.body.error).toMatch(/not right/);
    expect(res.body).not.toHaveProperty('refresh_token');
    expect(mockQuery.mock.calls[1][0]).toMatch(/verify_user_totp/);
    expect(mockQuery.mock.calls[1][1]).toEqual([TOTP_USER.id, '123456']);
  });

  test('a wrong password never reaches the code check', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ ...TOTP_USER, password_ok: false }], rowCount: 1 });
    const res = await request(app).post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'wrong', totp_code: '123456' });
    expect(res.status).toBe(401);
    expect(res.body.totp_required).toBeUndefined();
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

});

// ── Happy path ────────────────────────────────────────────────────────────────

describe('POST /api/v1/auth/login — success', () => {

  test('returns 200 with access_token, token_type, expires_in and user; the refresh token only as a cookie', async () => {
    dbSuccessfulLogin();

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password' });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('access_token');
    // H-02: no script on the page may read the refresh token, so it is not in
    // the body; it is an HttpOnly, SameSite=Strict cookie for /api/v1/auth only.
    expect(res.body).not.toHaveProperty('refresh_token');
    const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('cirks_refresh='));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(res.body).toHaveProperty('token_type', 'Bearer');
    expect(res.body).toHaveProperty('expires_in');
    expect(res.body).toHaveProperty('user');
  });

  // Behind Caddy (production trusts one proxy, app.js) the request arrives as
  // HTTPS, and the cookie must then be Secure so the browser never sends it
  // over plain HTTP. On a developer machine (http://localhost) it cannot be.
  test('the refresh cookie is Secure when the request came over HTTPS through the proxy', async () => {
    const saved = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    let prodApp;
    try { prodApp = createApp(); } finally { process.env.NODE_ENV = saved; }
    dbSuccessfulLogin();
    const res = await request(prodApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-Proto', 'https')
      .send({ email: 'ciso@example.com', password: 'correct-password' });
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie'].find((c) => c.startsWith('cirks_refresh='))).toMatch(/; Secure/);
  });

  test('over plain HTTP (a developer machine) the cookie is not Secure, or the browser would drop it', async () => {
    dbSuccessfulLogin();
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password' });
    expect(res.headers['set-cookie'].find((c) => c.startsWith('cirks_refresh='))).not.toMatch(/Secure/);
  });

  test('user object contains id, email, full_name, role, and roles array', async () => {
    dbSuccessfulLogin();

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password' });

    expect(res.body.user).toMatchObject({
      id:        'user-ciso-uuid',
      email:     'ciso@example.com',
      full_name: 'Chris CISO',
      role:      'ciso',
    });
    expect(Array.isArray(res.body.user.roles)).toBe(true);
    expect(res.body.user.roles).toContain('ciso');
  });

  test('access token payload contains correct sub, email, and role', async () => {
    dbSuccessfulLogin();

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password' });

    const decoded = jwt.verify(res.body.access_token, process.env.JWT_ACCESS_SECRET);
    expect(decoded.sub).toBe('user-ciso-uuid');
    expect(decoded.email).toBe('ciso@example.com');
    expect(decoded.role).toBe('ciso');
  });

});

// ── Error handling ────────────────────────────────────────────────────────────

describe('POST /api/v1/auth/login — two-factor sign-in required (H-05, v187)', () => {
  test('a password alone gives a gatekeeper token, and no session', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [BASE_USER], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ totp_required: true }], rowCount: 1 });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password' });
    expect(res.status).toBe(200);
    expect(res.body.totp_setup_required).toBe(true);
    expect(res.body).not.toHaveProperty('access_token');
    expect(res.body).not.toHaveProperty('refresh_token');
    const payload = jwt.decode(res.body.setup_token);
    expect(payload).toMatchObject({ sub: BASE_USER.id, gate: 'totp_setup' });
    expect(mockQuery.mock.calls.some(([sql]) => /refresh_tokens/.test(sql))).toBe(false);

    const blocked = await request(app).get('/api/v1/users').set('Authorization', `Bearer ${res.body.setup_token}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.totp_setup_required).toBe(true);
  });
});

describe('POST /api/v1/auth/login — error handling', () => {

  test('returns 500 on unexpected database error', async () => {
    dbThrows();

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ciso@example.com', password: 'correct-password' });

    expect(res.status).toBe(500);
  });

});
