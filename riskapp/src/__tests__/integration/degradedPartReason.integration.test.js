'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// A part marked degraded on a system says why (v199): PATCH
// /systems/:id/components/:cid and applying a standard build refuse degraded
// without a reason; the reason is kept with who stated it and when, returned
// by GET /systems/:id, and cleared when a state is set without one.

const { app, request, tokenFor, query, USERS, IT_DEPT } = require('./helpers');

const call = (method, path, body, role = 'analyst') =>
  request(app)[method](path).set('Authorization', `Bearer ${tokenFor(role)}`).send(body);

let systemId, componentId, buildId, buildComponentId;

beforeAll(async () => {
  systemId = (await query(`INSERT INTO systems (name, department_id) VALUES ('DPR system', $1) RETURNING id`, [IT_DEPT])).rows[0].id;
  componentId = (await query(
    `INSERT INTO control_components (name, component_type, status, created_by)
     VALUES ('DPR agent', 'technology', 'operational', $1) RETURNING id`, [USERS.analyst.id])).rows[0].id;
  await query(`INSERT INTO system_components (system_id, component_id) VALUES ($1, $2)`, [systemId, componentId]);
  buildComponentId = (await query(
    `INSERT INTO control_components (name, component_type, status, created_by)
     VALUES ('DPR build part', 'technology', 'operational', $1) RETURNING id`, [USERS.analyst.id])).rows[0].id;
  buildId = (await query(`INSERT INTO system_builds (name, created_by) VALUES ('DPR build', $1) RETURNING id`, [USERS.analyst.id])).rows[0].id;
  await query(`INSERT INTO system_build_components (build_id, component_id) VALUES ($1, $2)`, [buildId, buildComponentId]);
});

afterAll(async () => {
  await query(`DELETE FROM system_components WHERE system_id = $1`, [systemId]);
  await query(`DELETE FROM system_build_components WHERE build_id = $1`, [buildId]);
  await query(`DELETE FROM system_builds WHERE id = $1`, [buildId]);
  await query(`DELETE FROM systems WHERE id = $1`, [systemId]);
  await query(`DELETE FROM control_components WHERE id = ANY($1)`, [[componentId, buildComponentId]]);
});

const row = async (cid = componentId) => (await query(
  `SELECT status, status_reason, status_set_by FROM system_components WHERE system_id = $1 AND component_id = $2`,
  [systemId, cid])).rows[0];

test('degraded without a reason is refused, and nothing changes', async () => {
  const res = await call('patch', `/api/v1/systems/${systemId}/components/${componentId}`, { status: 'degraded' });
  expect(res.status).toBe(400);
  expect(res.body.error).toMatch(/why/i);
  expect((await row()).status).toBe('unknown');
  const blank = await call('patch', `/api/v1/systems/${systemId}/components/${componentId}`, { status: 'degraded', status_reason: '   ' });
  expect(blank.status).toBe(400);
});

test('degraded with a reason is kept with who said so, and the system page returns it', async () => {
  const res = await call('patch', `/api/v1/systems/${systemId}/components/${componentId}`,
    { status: 'degraded', status_reason: ' Agents two versions behind the manager. ' });
  expect(res.status).toBe(204);
  expect(await row()).toEqual({ status: 'degraded', status_reason: 'Agents two versions behind the manager.', status_set_by: USERS.analyst.id });
  const sys = await call('get', `/api/v1/systems/${systemId}`);
  const c = (sys.body.components || []).find((x) => x.id === componentId);
  expect(c).toMatchObject({ system_status: 'degraded', status_reason: 'Agents two versions behind the manager.' });
  expect(c.status_set_by_name).toBeTruthy();
});

test('a state set without a reason clears the old one', async () => {
  expect((await call('patch', `/api/v1/systems/${systemId}/components/${componentId}`, { status: 'operational' })).status).toBe(204);
  expect(await row()).toMatchObject({ status: 'operational', status_reason: null });
});

test('a reason must be text, and not too long', async () => {
  expect((await call('patch', `/api/v1/systems/${systemId}/components/${componentId}`, { status: 'degraded', status_reason: 7 })).status).toBe(400);
  expect((await call('patch', `/api/v1/systems/${systemId}/components/${componentId}`, { status: 'degraded', status_reason: 'x'.repeat(1001) })).status).toBe(400);
});

test('applying a standard build as degraded needs a reason too, and keeps it', async () => {
  const bad = await call('post', `/api/v1/systems/${systemId}/builds/${buildId}/apply`, { status: 'degraded' });
  expect(bad.status).toBe(400);
  const ok = await call('post', `/api/v1/systems/${systemId}/builds/${buildId}/apply`, { status: 'degraded', status_reason: 'Installed, not yet configured' });
  expect(ok.status).toBe(201);
  expect(await row(buildComponentId)).toMatchObject({ status: 'degraded', status_reason: 'Installed, not yet configured' });
});
