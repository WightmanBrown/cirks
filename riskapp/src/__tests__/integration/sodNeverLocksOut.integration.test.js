'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// With every separation-of-duties rule ON (the shipped state since v186, and the fixture's),
// granting roles is never locked out (owner, 2026-11-24: "we need to avoid the
// problem where nobody can grant roles to anyone"). role.grant stops only a
// self-grant: an admin can always grant to someone else, a new admin can be
// created in the app or on the host, and loading data never reads as a
// self-grant. Also: a refusal reaches the person as a 403 naming the rule,
// never a 500.

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const jwt = require('jsonwebtoken');
const { app, request, tokenFor, query, USERS } = require('./helpers');

const RISK = '66666666-0000-0000-0000-000000000001';   // seed risk, pending, identified by the analyst
const created = [];
let riskBefore;

beforeAll(async () => {
  await query('UPDATE sod_rules SET enabled = TRUE');   // the shipped state (the fixture has it too)
  ({ rows: [riskBefore] } = await query('SELECT identified_by, validation_status FROM risks WHERE id = $1', [RISK]));
});

afterAll(async () => {
  await query('UPDATE risks SET identified_by = $2, validation_status = $3 WHERE id = $1',
    [RISK, riskBefore.identified_by, riskBefore.validation_status]);
  // db/create-admin.js loads the starter documents as the admin it makes when
  // there are none (v165, as in this fixture): remove them, so no other suite
  // sees them, then hand anything else these accounts touched to the fixture's
  // admin so the accounts can go.
  if (created.length) await query('DELETE FROM control_components WHERE created_by = ANY($1::uuid[])', [created]);
  const { rows: refs } = await query(
    `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
       FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass AND c.confdeltype IN ('a', 'r')
        AND array_length(c.conkey, 1) = 1 AND c.conrelid <> 'user_roles'::regclass`);
  for (const id of created) {
    for (const { tbl, col } of refs) {
      await query(`UPDATE ${tbl} SET ${col} = $2 WHERE ${col} = $1`, [id, USERS.admin.id]);
    }
    await query('DELETE FROM user_roles WHERE user_id = $1 OR granted_by = $1', [id]);
    await query('DELETE FROM audit_log WHERE user_id = $1', [id]);
    await query('DELETE FROM api_request_log WHERE user_id = $1', [id]);
    await query('DELETE FROM users WHERE id = $1', [id]);
  }
  await query(`DELETE FROM user_roles WHERE user_id = $1 AND role = 'risk_analyst'`, [USERS.admin.id]);
  await query(`DELETE FROM user_roles WHERE user_id = $1 AND role = 'meeting_secretary'`, [USERS.owner.id]);
});

const asAdmin = (method, url) => request(app)[method](url).set('Authorization', `Bearer ${tokenFor('admin')}`);
const tokenForUser = (u) => jwt.sign({ sub: u.id, email: u.email, role: u.role }, process.env.JWT_ACCESS_SECRET,
  { algorithm: 'HS256', expiresIn: '15m' });

describe('role.grant on: roles can always be granted', () => {
  test('an admin grants a role to someone else', async () => {
    const res = await asAdmin('post', `/api/v1/admin/users/${USERS.owner.id}/roles`).send({ role: 'meeting_secretary' });
    expect(res.status).toBe(201);
  });

  test('an admin cannot grant a role to themselves', async () => {
    const res = await asAdmin('post', `/api/v1/admin/users/${USERS.admin.id}/roles`).send({ role: 'risk_analyst' });
    expect(res.status).toBe(400);
    const { rows } = await query(`SELECT 1 FROM user_roles WHERE user_id = $1 AND role = 'risk_analyst'`, [USERS.admin.id]);
    expect(rows).toHaveLength(0);
  });

  test('an admin creates a second admin in the app, who can then grant the first one a role', async () => {
    const email = `second-admin-${crypto.randomUUID()}@test.local`;
    const res = await asAdmin('post', '/api/v1/admin/users').send({ email, full_name: 'Second Admin', role: 'admin' });
    expect(res.status).toBe(201);
    created.push(res.body.id);
    const grant = await request(app).post(`/api/v1/admin/users/${USERS.admin.id}/roles`)
      .set('Authorization', `Bearer ${tokenForUser({ id: res.body.id, email, role: 'admin' })}`).send({ role: 'risk_analyst' });
    expect(grant.status).toBe(201);
  });

  test('db/create-admin.js on the host creates an admin whatever the rules say', () => {
    const email = `host-admin-${crypto.randomUUID()}@test.local`;
    execFileSync('node', [path.join(__dirname, '..', '..', '..', 'db', 'create-admin.js'), '--email', email, '--name', 'Host Admin'],
      { env: { ...process.env, ADMIN_PASSWORD: 'Host-Admin-Pass-2026' }, stdio: 'pipe' });
    return query('SELECT id, role FROM users WHERE email = $1', [email]).then(({ rows }) => {
      expect(rows[0].role).toBe('admin');
      created.push(rows[0].id);
    });
  });

  test('a role loaded with no granter (how the import records an administrator\'s own role) is accepted', async () => {
    const email = `imported-${crypto.randomUUID()}@test.local`;
    const { rows: [u] } = await query(
      `INSERT INTO users (email, full_name, password_hash, role) VALUES ($1, 'Imported', 'x', 'admin') RETURNING id`, [email]);
    created.push(u.id);
    await expect(query(`INSERT INTO user_roles (user_id, role, granted_by) VALUES ($1, 'ciso', NULL)`, [u.id])).resolves.toBeDefined();
  });
});

describe('a refusal is a 403 that names the rule, never a 500', () => {
  test('the CISO validating a risk they identified', async () => {
    await query(`UPDATE risks SET identified_by = $2, validation_status = 'pending' WHERE id = $1`, [RISK, USERS.ciso.id]);
    const res = await request(app).post(`/api/v1/governance/risks/${RISK}/validate`)
      .set('Authorization', `Bearer ${tokenFor('ciso')}`).send({ action: 'validate' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      rule: 'risk.validate',
      error: 'Separation of duties: A risk cannot be validated by the person who identified it. Someone else must do this.',
    });
    const { rows } = await query('SELECT validation_status FROM risks WHERE id = $1', [RISK]);
    expect(rows[0].validation_status).toBe('pending');
  });
});
