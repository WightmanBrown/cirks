'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * An async route that throws is an error answer, never the end of the server
 * (H-07, lib/asyncErrors.js). Without it the rejection has no listener: the
 * request is never answered, and outside Jest the Node process ends.
 */

const request = require('supertest');
const express = require('express');
const { makeToken } = require('./setup');

jest.mock('../db/pool', () => {
  const mockQuery = jest.fn();
  return { pool: { query: mockQuery, on: jest.fn() }, query: mockQuery };
});
const { query: mockQuery } = require('../db/pool');
jest.mock('../middleware/requestLogger', () => (req, res, next) => { res.on('finish', () => {}); next(); });

const createApp = require('../app');

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('a real route: switching role with a number is answered, not left hanging', async () => {
  const res = await request(createApp()).post('/api/v1/auth/switch-role')
    .set('Authorization', `Bearer ${makeToken({ role: 'ciso' })}`).send({ role: 5 });
  // 500 from the error handler; 400 once the route has a schema (H-07).
  expect([400, 500]).toContain(res.status);
});

function appWith(handler) {
  const a = express();
  a.get('/x', handler);
  // eslint-disable-next-line no-unused-vars
  a.use((err, req, res, next) => res.status(500).json({ error: err.message }));
  return a;
}

test('a handler that throws reaches the error handler', async () => {
  const res = await request(appWith(async () => { throw new Error('boom'); })).get('/x');
  expect(res.status).toBe(500);
  expect(res.body.error).toBe('boom');
});

test('so does one that rejects with no reason', async () => {
  expect((await request(appWith(() => Promise.reject())).get('/x')).status).toBe(500);
});

test('async middleware is covered too', async () => {
  const a = express();
  a.use(async () => { throw new Error('in middleware'); });
  // eslint-disable-next-line no-unused-vars
  a.use((err, req, res, next) => res.status(500).json({ error: err.message }));
  expect((await request(a).get('/x')).body.error).toBe('in middleware');
});

test('a handler that answers normally is left alone', async () => {
  const res = await request(appWith(async (req, r) => { r.json({ ok: true }); })).get('/x');
  expect(res.body).toEqual({ ok: true });
});
