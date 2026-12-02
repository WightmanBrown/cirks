'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// v195: the SIRO reads everything except administration, organisation-wide, and
// the reads bring no write with them.

const { as, query } = require('./helpers');

test('the SIRO sees every system the CISO sees, and opens one', async () => {
  const siro = await as('siro', 'get', '/api/v1/systems');
  const ciso = await as('ciso', 'get', '/api/v1/systems');
  expect(siro.status).toBe(200);
  const ids = (r) => (r.body.systems || r.body).map((s) => s.id).sort();
  expect(ids(siro).length).toBeGreaterThan(0);
  expect(ids(siro)).toEqual(ids(ciso));
  expect((await as('siro', 'get', `/api/v1/systems/${ids(siro)[0]}`)).status).toBe(200);
  expect((await as('siro', 'get', `/api/v1/systems/${ids(siro)[0]}/security`)).status).toBe(200);
});

test('the SIRO sees the whole risk register, and opens a risk', async () => {
  for (const view of ['current', 'future']) {
    const siro = await as('siro', 'get', `/api/v1/operations/risk-heatmap/${view}`);
    const ciso = await as('ciso', 'get', `/api/v1/operations/risk-heatmap/${view}`);
    expect(siro.status).toBe(200);
    expect(siro.body.count).toBe(ciso.body.count);
  }
  const { rows: [risk] } = await query('SELECT id FROM risks WHERE is_active LIMIT 1');
  expect((await as('siro', 'get', `/api/v1/risks/${risk.id}`)).status).toBe(200);
  expect((await as('siro', 'get', `/api/v1/risks/${risk.id}/answer`)).status).toBe(200);
});

test.each(['services', 'assets', 'controls', 'components', 'scopes', 'soa', 'suppliers', 'architecture', 'controls/solutions'])(
  'the SIRO opens /%s and sees what the CISO sees', async (path) => {
    const siro = await as('siro', 'get', `/api/v1/${path}`);
    expect(siro.status).toBe(200);
    const rows = (b) => (Array.isArray(b) ? b : Object.values(b).find(Array.isArray) || []).length;
    expect(rows(siro.body)).toBe(rows((await as('ciso', 'get', `/api/v1/${path}`)).body));
  });

test('administration stays closed to the SIRO', async () => {
  for (const path of ['users', 'rbac', 'audit', 'api-keys']) {
    expect((await as('siro', 'get', `/api/v1/admin/${path}`)).status).toBe(403);
  }
  expect((await as('siro', 'post', '/api/v1/controls/import')).status).toBe(403);
});

test('the SIRO still writes to none of it', async () => {
  const { rows: [sys] } = await query('SELECT id FROM systems LIMIT 1');
  expect((await as('siro', 'put', `/api/v1/systems/${sys.id}`).send({ name: 'x' })).status).toBe(403);
  expect((await as('siro', 'post', '/api/v1/risks').send({})).status).toBe(403);
  for (const path of ['services', 'assets', 'controls', 'components', 'systems', 'threats', 'suppliers']) {
    expect((await as('siro', 'post', `/api/v1/${path}`).send({})).status).toBe(403);
  }
  // Guarded by controls.read, decided inside: naming an owner needs controls.write.
  const { rows: [ctl] } = await query('SELECT id FROM controls LIMIT 1');
  const { rows: [me] } = await query("SELECT id FROM users WHERE role = 'siro' LIMIT 1");
  expect((await as('siro', 'patch', `/api/v1/controls/${ctl.id}/maturity-cap`).send({ owner_user_id: me.id })).status).toBe(403);
});
