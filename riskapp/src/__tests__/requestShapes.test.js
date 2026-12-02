'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Request shapes (H-07): a malformed request is the client's mistake, so it is
 * a 400 that says what is wrong, never a 500.
 *
 * Each route case below was a 500 before H-07: a number or a list reached
 * .trim() or .toLowerCase() (a TypeError), or a value the database could not
 * read came back as a Postgres error. Now the route's schema
 * (middleware/validate.js) or the error handler's database-input safety net
 * (app.js) answers 400.
 */

const request = require('supertest');
const { makeToken } = require('./setup');

jest.mock('../db/pool', () => {
  const mockQuery = jest.fn();
  return { pool: { query: mockQuery, on: jest.fn(), connect: jest.fn() }, query: mockQuery,
           withActor: (_actor, fn) => fn({ query: mockQuery }) };
});
const { query: mockQuery } = require('../db/pool');

jest.mock('../middleware/requestLogger', () => (req, res, next) => { res.on('finish', () => {}); next(); });

const createApp = require('../app');
const validate = require('../middleware/validate');
const { z } = require('zod');

let app;
beforeAll(() => { app = createApp(); });
beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const ADMIN = makeToken({ role: 'admin', sub: 'admin-uuid' });
const CISO  = makeToken({ role: 'ciso',  sub: 'ciso-uuid' });

// ── The middleware on its own ────────────────────────────────────────────────
describe('validate()', () => {
  const schema = z.object({ name: z.string().max(5).optional(), tags: z.array(z.string()).optional() });

  function run(body) {
    const req = { body };
    let status = 200; let sent = null;
    const res = { status(c) { status = c; return res; }, json(b) { sent = b; return res; } };
    const next = jest.fn();
    validate({ body: schema })(req, res, next);
    return { req, status, sent, next };
  }

  it('lets a request of the right shape through', () => {
    const { next, req } = run({ name: 'abc' });
    expect(next).toHaveBeenCalled();
    expect(req.body).toEqual({ name: 'abc' });
  });

  it('drops fields the schema does not name, so the route sees only what it declared', () => {
    const { req } = run({ name: 'abc', is_admin: true });
    expect(req.body).toEqual({ name: 'abc' });
  });

  it('treats a missing body as empty, so optional fields pass', () => {
    expect(run(undefined).next).toHaveBeenCalled();
  });

  it('refuses the wrong type, naming the field', () => {
    const { status, sent, next } = run({ name: 123 });
    expect(next).not.toHaveBeenCalled();
    expect(status).toBe(400);
    expect(sent).toEqual({ error: 'name must be text.', field: 'name' });
  });

  it('refuses a value that is too long', () => {
    expect(run({ name: 'abcdefgh' }).sent.error).toBe('name is too long (at most 5 characters).');
  });

  it('names the position of a bad entry in a list', () => {
    expect(run({ tags: ['a', 7] }).sent).toEqual({ error: 'tags.1 must be text.', field: 'tags.1' });
  });

  it('refuses a body that is a list, not an object', () => {
    expect(run([1, 2]).sent.error).toBe('The request body must be an object.');
  });
});

// ── Routes that used to answer 500 ───────────────────────────────────────────
describe('routes refuse a malformed request with a 400', () => {
  it('sign-in with a list for the email', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: ['a@b.cd'], password: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.field).toBe('email');
  });

  it('switching role with a number for the role', async () => {
    const res = await request(app).post('/api/v1/auth/switch-role')
      .set('Authorization', `Bearer ${CISO}`).send({ role: 5 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'role must be text.', field: 'role' });
  });

  it('creating an account with a number for the name', async () => {
    const res = await request(app).post('/api/v1/admin/users')
      .set('Authorization', `Bearer ${ADMIN}`)
      .send({ email: 'new@org.local', full_name: 123, role: 'risk_analyst' });
    expect(res.status).toBe(400);
    expect(res.body.field).toBe('full_name');
  });

  it('creating an account with a department that is not an id', async () => {
    const res = await request(app).post('/api/v1/admin/users')
      .set('Authorization', `Bearer ${ADMIN}`)
      .send({ email: 'new@org.local', full_name: 'New', role: 'risk_analyst', department_id: 'finance' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'department_id is not a valid id.', field: 'department_id' });
  });

  it('an enrichment lookup with q given twice (a list)', async () => {
    const res = await request(app).get('/api/v1/knowledge/enrich?q=10.0.0.1&q=10.0.0.2')
      .set('Authorization', `Bearer ${CISO}`);
    expect(res.status).toBe(400);
    expect(res.body.field).toBe('q');
  });

  it('a bulk enrichment with a number among the queries', async () => {
    const res = await request(app).post('/api/v1/knowledge/enrich/bulk')
      .set('Authorization', `Bearer ${CISO}`).send({ queries: ['10.0.0.1', 42] });
    expect(res.status).toBe(400);
    expect(res.body.field).toBe('queries.1');
  });
});

// ── The safety net, for routes without a schema ──────────────────────────────
describe('a value the database cannot read is a 400, not a 500', () => {
  // The audit log's own query fails as Postgres would; everything else answers.
  function failAuditQueryWith(code) {
    mockQuery.mockImplementation((sql) => (String(sql).includes('audit_log')
      ? Promise.reject(Object.assign(new Error('pg says no'), { code }))
      : Promise.resolve({ rows: [], rowCount: 0 })));
  }

  it('a date that is not one (22007)', async () => {
    failAuditQueryWith('22007');
    const res = await request(app).get('/api/v1/admin/audit?from=yesterday').set('Authorization', `Bearer ${ADMIN}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('A date or time in the request is not valid.');
  });

  it('text where an id, a number or a listed value belongs (22P02)', async () => {
    failAuditQueryWith('22P02');
    const res = await request(app).get('/api/v1/admin/audit?action=nonsense').set('Authorization', `Bearer ${ADMIN}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not in the form expected/);
  });

  it('any other database error is still a 500', async () => {
    failAuditQueryWith('42P01');
    const res = await request(app).get('/api/v1/admin/audit').set('Authorization', `Bearer ${ADMIN}`);
    expect(res.status).toBe(500);
  });
});

describe('in production, a client error keeps its message', () => {
  const was = process.env.NODE_ENV;
  afterEach(() => { process.env.NODE_ENV = was; });

  it('malformed JSON says so, instead of "An unexpected error occurred."', async () => {
    process.env.NODE_ENV = 'production';
    const res = await request(app).post('/api/v1/auth/login')
      .set('Content-Type', 'application/json').send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.error).not.toBe('An unexpected error occurred.');
  });
});

// ── An async route that throws (lib/asyncErrors.js) ──────────────────────────
// Before H-07 this rejection had no listener: the request never answered, and
// outside Jest the server process ended.
describe('an async handler that throws reaches the error handler', () => {
  const express = require('express');
  function appWith(handler) {
    const a = express();
    a.get('/x', handler);
    // eslint-disable-next-line no-unused-vars
    a.use((err, req, res, next) => res.status(500).json({ error: err.message }));
    return a;
  }

  it('from a handler', async () => {
    const res = await request(appWith(async () => { throw new Error('boom'); })).get('/x');
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('boom');
  });

  it('even when it rejects with no reason', async () => {
    const res = await request(appWith(() => Promise.reject())).get('/x');
    expect(res.status).toBe(500);
  });

  it('leaves a handler that answers normally alone', async () => {
    const res = await request(appWith(async (req, res2) => { res2.json({ ok: true }); })).get('/x');
    expect(res.body).toEqual({ ok: true });
  });
});
