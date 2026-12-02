'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * H-12 — tokens are accepted only when signed with HS256.
 *
 * A token signed with the RIGHT secret but another HMAC algorithm (HS384) was
 * accepted while jwt.verify named no algorithm: the token's own header chose.
 * Both verify sites pin HS256 now; these tests fail without the pin.
 */

const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../db/pool', () => {
  const mockQuery = jest.fn();
  return { pool: { query: mockQuery, on: jest.fn() }, query: mockQuery };
});
const { query: mockQuery } = require('../db/pool');

jest.mock('../middleware/requestLogger', () => {
  return (req, res, next) => { res.on('finish', () => {}); next(); };
});

require('./setup');
const createApp = require('../app');
const app = createApp();

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

const accessToken = (algorithm) => jwt.sign(
  { sub: '00000000-0000-0000-0000-000000000001', email: 'ciso@org.local', role: 'ciso' },
  process.env.JWT_ACCESS_SECRET, { algorithm, expiresIn: '15m' });

describe('H-12: access tokens', () => {
  test('an HS256 token is accepted', async () => {
    const res = await request(app).get('/api/v1/departments').set('Authorization', `Bearer ${accessToken('HS256')}`);
    expect(res.status).not.toBe(401);
  });

  test('a token signed with the right secret but HS384 is refused', async () => {
    const res = await request(app).get('/api/v1/departments').set('Authorization', `Bearer ${accessToken('HS384')}`);
    expect(res.status).toBe(401);
  });

  test('an unsigned token (alg none) is refused', async () => {
    const none = jwt.sign({ sub: 'x', email: 'x@org.local', role: 'admin' }, null, { algorithm: 'none' });
    const res = await request(app).get('/api/v1/departments').set('Authorization', `Bearer ${none}`);
    expect(res.status).toBe(401);
  });
});

describe('H-12: refresh tokens', () => {
  test('a refresh token signed with the right secret but HS384 is refused before the database is asked', async () => {
    const token = jwt.sign({ sub: '00000000-0000-0000-0000-000000000001', family: 'f', jti: 'j' },
      process.env.JWT_REFRESH_SECRET, { algorithm: 'HS384', expiresIn: '1d' });
    const res = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: token });
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
