'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * The request limits that are not about passwords (H-13): per signed-in
 * person (audited on the first refusal of each minute), per machine API key,
 * and per address presenting wrong keys. Off under test unless set, so each
 * test sets the limit it checks.
 */

const request = require('supertest');
const { makeToken } = require('./setup');

jest.mock('../db/pool', () => {
  const mockQuery = jest.fn();
  return { pool: { query: mockQuery, on: jest.fn() }, query: mockQuery };
});
const { query: mockQuery } = require('../db/pool');

jest.mock('../middleware/requestLogger', () => {
  return (req, res, next) => { res.on('finish', () => {}); next(); };
});

const { resetAll } = require('../middleware/requestLimits');
const createApp = require('../app');
let app;
beforeAll(() => { app = createApp(); });

const ENV = ['USER_RATE_LIMIT_PER_MIN', 'API_KEY_RATE_LIMIT_PER_MIN', 'API_KEY_FAILURE_LIMIT'];
beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  resetAll();
  for (const k of ENV) delete process.env[k];
});
afterAll(() => { for (const k of ENV) delete process.env[k]; });

const auditCalls = () => mockQuery.mock.calls.filter(([sql]) => /INSERT INTO audit_log/.test(sql));

describe('per signed-in person', () => {
  const token = makeToken({ role: 'ciso', sub: 'user-limit-uuid' });
  const get = () => request(app).get('/api/v1/departments').set('Authorization', `Bearer ${token}`);

  test('off under test unless set', async () => {
    for (let i = 0; i < 5; i++) expect((await get()).status).toBe(200);
  });

  test('beyond the limit: 429 with Retry-After, audited once per minute', async () => {
    process.env.USER_RATE_LIMIT_PER_MIN = '3';
    for (let i = 0; i < 3; i++) expect((await get()).status).toBe(200);
    const refused = await get();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(refused.body.error).toMatch(/more than 3 in a minute/);
    expect((await get()).status).toBe(429);
    expect(auditCalls()).toHaveLength(1);
    expect(auditCalls()[0][1][2]).toMatch(/Request limit reached/);
  });

  test('counted per person: another person is not refused', async () => {
    process.env.USER_RATE_LIMIT_PER_MIN = '1';
    expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(429);
    const other = makeToken({ role: 'ciso', sub: 'someone-else-uuid' });
    expect((await request(app).get('/api/v1/departments').set('Authorization', `Bearer ${other}`)).status).toBe(200);
  });
});

describe('machine API keys', () => {
  const enrich = (key) => request(app).get('/api/v1/knowledge/enrich?q=10.0.0.1').set('X-API-Key', key);

  test('an address presenting wrong keys is turned away before the lookup', async () => {
    process.env.API_KEY_FAILURE_LIMIT = '2';
    expect((await enrich('cirks_sk_wrong1')).status).toBe(401);
    expect((await enrich('cirks_sk_wrong2')).status).toBe(401);
    const lookupsBefore = mockQuery.mock.calls.filter(([sql]) => /verify_api_key/.test(sql)).length;
    const res = await enrich('cirks_sk_wrong3');
    expect(res.status).toBe(429);
    expect(mockQuery.mock.calls.filter(([sql]) => /verify_api_key/.test(sql)).length).toBe(lookupsBefore);
  });

  test('a good key is limited per minute', async () => {
    process.env.API_KEY_RATE_LIMIT_PER_MIN = '2';
    mockQuery.mockImplementation(async (sql) => (/verify_api_key/.test(sql)
      ? { rows: [{ id: 'key-1', label: 'soc', role: 'soc_analyst' }], rowCount: 1 }
      : { rows: [], rowCount: 0 }));
    expect((await enrich('cirks_sk_good')).status).not.toBe(429);
    expect((await enrich('cirks_sk_good')).status).not.toBe(429);
    const res = await enrich('cirks_sk_good');
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/this API key/);
  });
});
