'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// H-22: a separation-of-duties refusal reaches the person as a 403 that names
// the rule and says why — in production too, where any other error is hidden
// behind "An unexpected error occurred".

const request = require('supertest');

jest.mock('../db/pool', () => {
  const mockQuery = jest.fn();
  return { pool: { query: mockQuery, on: jest.fn() }, query: mockQuery };
});
const { query: mockQuery } = require('../db/pool');
jest.mock('../middleware/requestLogger', () => (req, res, next) => { res.on('finish', () => {}); next(); });

const { makeToken } = require('./setup');
const { sodRefusal } = require('../lib/sodRefusal');
const createApp = require('../app');

const SOD = Object.assign(new Error('SoD[risk.validate]: a risk cannot be validated by the person who identified it'), { code: 'P0001' });

describe('sodRefusal', () => {
  test('turns the trigger message into the rule and a sentence', () => {
    expect(sodRefusal(SOD)).toEqual({ status: 403, body: {
      rule: 'risk.validate',
      error: 'Separation of duties: A risk cannot be validated by the person who identified it. Someone else must do this.',
    } });
  });
  test('ignores anything else', () => {
    expect(sodRefusal(new Error('duplicate key value'))).toBeNull();
    expect(sodRefusal(undefined)).toBeNull();
  });
});

describe('the API answers a refusal with 403, in production as well', () => {
  const env = process.env.NODE_ENV;
  afterEach(() => { process.env.NODE_ENV = env; });

  test.each(['development', 'production'])('%s', async (mode) => {
    process.env.NODE_ENV = mode;
    const app = createApp();
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql) => {
      if (/validate_risk/.test(sql)) throw SOD;
      return { rows: [], rowCount: 0 };
    });
    const res = await request(app).post('/api/v1/governance/risks/66666666-0000-0000-0000-000000000001/validate')
      .set('Authorization', `Bearer ${makeToken({ role: 'ciso' })}`).send({ action: 'validate' });
    expect(res.status).toBe(403);
    expect(res.body.rule).toBe('risk.validate');
    expect(res.body.error).toMatch(/^Separation of duties: A risk cannot be validated/);
  });
});
