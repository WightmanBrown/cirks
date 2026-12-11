'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Review cycles from the screens (v197): created as a draft, edited while
// draft or active, opened (draft → active) one at a time; opening creates the
// cycle's security action plan (trg_cycle_create_sap). cycles.manage: CISO,
// meeting secretary, admin.
//
// The fixture has two ACTIVE cycles (E2E Active Cycle, E2E Minutes Cycle).
// The "only one active" test sets them aside for its own duration and puts
// them back.

const { app, request, tokenFor, query } = require('./helpers');

const as = (role) => `Bearer ${tokenFor(role)}`;
const call = (method, path, body, role = 'ciso') =>
  request(app)[method](path).set('Authorization', as(role)).send(body);

const SEEDED_ACTIVE = ['88888888-0000-0000-0000-000000000002', '88888888-0000-0000-0000-000000000003'];
let cycleId;

afterAll(async () => {
  await query(`UPDATE review_cycles SET status = 'active' WHERE id = ANY($1)`, [SEEDED_ACTIVE]);
  const mine = `SELECT id FROM review_cycles WHERE name LIKE 'RC-TEST %'`;
  await query(`DELETE FROM security_action_plans WHERE cycle_id IN (${mine})`);
  await query(`DELETE FROM review_cycles WHERE name LIKE 'RC-TEST %'`);
});

describe('creating a review cycle', () => {
  it('needs cycles.manage; reading the list does not', async () => {
    const body = { name: 'RC-TEST nope', start_date: '2027-01-01' };
    expect((await call('post', '/api/v1/cycles', body, 'analyst')).status).toBe(403);
    expect((await call('post', '/api/v1/cycles', body, 'siro')).status).toBe(403);
    expect((await call('get', '/api/v1/cycles', undefined, 'analyst')).status).toBe(200);
  });

  it('refuses a missing name and impossible dates, each in words', async () => {
    const r1 = await call('post', '/api/v1/cycles', { name: '  ', start_date: '2027-01-01' });
    expect(r1.status).toBe(400); expect(r1.body.error).toMatch(/needs a name/);
    const r2 = await call('post', '/api/v1/cycles', { name: 'RC-TEST x', start_date: '2027-02-30' });
    expect(r2.status).toBe(400); expect(r2.body.error).toMatch(/start date/);
    const r3 = await call('post', '/api/v1/cycles', { name: 'RC-TEST x', start_date: '2027-03-01', end_date: '2027-01-01' });
    expect(r3.status).toBe(400); expect(r3.body.error).toMatch(/before the start/);
    const r4 = await call('post', '/api/v1/cycles', { name: 42, start_date: '2027-01-01' });
    expect(r4.status).toBe(400);
  });

  it('the meeting secretary creates a draft, and it is audited', async () => {
    const res = await call('post', '/api/v1/cycles',
      { name: 'RC-TEST Q1 2027', start_date: '2027-01-01', end_date: '2027-03-31', description: 'First quarter' }, 'secretary');
    expect(res.status).toBe(201);
    expect(res.body.cycle).toMatchObject({ name: 'RC-TEST Q1 2027', status: 'draft', start_date: '2027-01-01', end_date: '2027-03-31', meeting_count: 0 });
    cycleId = res.body.cycle.id;
    const a = await query(`SELECT action, user_id FROM audit_log WHERE entity_type = 'review_cycle' AND entity_id = $1`, [cycleId]);
    expect(a.rows).toEqual([{ action: 'create', user_id: '11111111-0000-0000-0000-000000000008' }]);
    const list = await call('get', '/api/v1/cycles', undefined, 'owner');
    expect(list.body.cycles.map((c) => c.id)).toContain(cycleId);
  });

  it('its dates change while draft, one audit row per field', async () => {
    const res = await call('patch', `/api/v1/cycles/${cycleId}`, { end_date: '2027-04-07', name: 'RC-TEST Q1 2027 (long)' });
    expect(res.status).toBe(200);
    expect(res.body.cycle).toMatchObject({ end_date: '2027-04-07', name: 'RC-TEST Q1 2027 (long)' });
    const a = await query(`SELECT field_name, old_value, new_value FROM audit_log
                            WHERE entity_type = 'review_cycle' AND entity_id = $1 AND action = 'update' ORDER BY field_name`, [cycleId]);
    expect(a.rows).toEqual([
      { field_name: 'end_date', old_value: '2027-03-31', new_value: '2027-04-07' },
      { field_name: 'name', old_value: 'RC-TEST Q1 2027', new_value: 'RC-TEST Q1 2027 (long)' },
    ]);
    const bad = await call('patch', `/api/v1/cycles/${cycleId}`, { start_date: '2027-05-01' });
    expect(bad.status).toBe(400);
  });
});

describe('opening a review cycle', () => {
  it('is refused while another cycle is active, naming it', async () => {
    const res = await call('post', `/api/v1/cycles/${cycleId}/open`);
    expect(res.status).toBe(409);
    expect(res.body.active_cycle).toMatch(/^E2E /);
  });

  it('opens once the others have gone to review, and creates its action plan', async () => {
    await query(`UPDATE review_cycles SET status = 'under_review' WHERE id = ANY($1)`, [SEEDED_ACTIVE]);
    const res = await call('post', `/api/v1/cycles/${cycleId}/open`, undefined, 'admin');
    expect(res.status).toBe(200);
    expect(res.body.cycle.status).toBe('active');
    const sap = await query(`SELECT title FROM security_action_plans WHERE cycle_id = $1`, [cycleId]);
    expect(sap.rows).toEqual([{ title: 'Security Action Plan — RC-TEST Q1 2027 (long)' }]);
    const a = await query(`SELECT old_value, new_value FROM audit_log
                            WHERE entity_type = 'review_cycle' AND entity_id = $1 AND field_name = 'status'`, [cycleId]);
    expect(a.rows).toEqual([{ old_value: 'draft', new_value: 'active' }]);
    // It now shows up as a cycle a meeting can be linked to.
    const avail = await call('get', '/api/v1/meetings/cycles/available', undefined, 'secretary');
    expect(avail.body.cycles.map((c) => c.id)).toContain(cycleId);
  });

  it('cannot be opened twice', async () => {
    expect((await call('post', `/api/v1/cycles/${cycleId}/open`)).status).toBe(409);
  });

  it('a cycle gone to review keeps its name and dates', async () => {
    await query(`UPDATE review_cycles SET status = 'under_review' WHERE id = $1`, [cycleId]);
    const res = await call('patch', `/api/v1/cycles/${cycleId}`, { name: 'RC-TEST renamed' });
    expect(res.status).toBe(409);
  });

  it('answers 404 for a cycle that does not exist', async () => {
    const U = '00000000-0000-0000-0000-000000000000';
    expect((await call('post', `/api/v1/cycles/${U}/open`)).status).toBe(404);
    expect((await call('patch', `/api/v1/cycles/${U}`, { name: 'x' })).status).toBe(404);
  });
});
