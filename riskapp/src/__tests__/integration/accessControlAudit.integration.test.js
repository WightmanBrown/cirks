'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Every change to access control is audited, by trigger (H-16 step 2, v190).
 * Through the real endpoints, as an administrator: an account made, its
 * password set, its role, department and active flag changed, an extra role
 * given and taken away, a role's permissions changed, department isolation,
 * an API key minted and revoked — each leaves an audit row naming the
 * administrator. A change made outside the app is recorded as such; a sign-in
 * time is not recorded at all. And every function that runs as its owner looks
 * names up with pg_temp last.
 */

const crypto = require('crypto');
const { as, pool, USERS, IT_DEPT } = require('./helpers');

const ADMIN = USERS.admin.id;
const tag = crypto.randomUUID().slice(0, 8);
const NAME = `Audit Target ${tag}`;
let target;
let keyId;
let isolationBefore;

const rowsFor = async (entityId) => (await pool.query(
  `SELECT user_id, action::text, human_narrative, changes FROM audit_log WHERE entity_id = $1 ORDER BY created_at, human_narrative`,
  [entityId])).rows;

beforeAll(async () => {
  ({ rows: [{ department_isolation: isolationBefore }] } = await pool.query('SELECT department_isolation FROM org_config'));
});

afterAll(async () => {
  await pool.query('UPDATE org_config SET department_isolation = $1', [isolationBefore]);
  if (keyId) await pool.query('DELETE FROM api_keys WHERE id = $1', [keyId]);
  if (target) {
    await pool.query('DELETE FROM user_roles WHERE user_id = $1', [target]);
    await pool.query('DELETE FROM users WHERE id = $1', [target]);
  }
  await pool.query(
    `DELETE FROM audit_log WHERE entity_id = ANY($1::uuid[]) OR entity_label = $2
        OR (entity_type = 'role_permissions' AND entity_label = 'meeting_secretary' AND created_at > now() - interval '1 hour')
        OR (entity_type = 'org_config' AND entity_label = 'Department isolation' AND created_at > now() - interval '1 hour')`,
    [[target, keyId].filter(Boolean), `API key ${tag}`]);
});

describe('through the API, each change audited with the administrator named', () => {
  test('an account: created, password set, role, department and active flag changed', async () => {
    const made = await as('admin', 'post', '/api/v1/admin/users')
      .send({ email: `audit-${tag}@test.local`, full_name: NAME, role: 'risk_analyst', department_id: IT_DEPT });
    expect(made.status).toBe(201);
    target = made.body.id;

    expect((await as('admin', 'post', `/api/v1/admin/users/${target}/reset-password`).send({ password: 'Audit-test-password-1' })).status).toBe(200);
    expect((await as('admin', 'patch', `/api/v1/admin/users/${target}`).send({ role: 'ciso', department_id: null, is_active: false })).status).toBe(200);

    const rows = await rowsFor(target);
    expect(rows.every((r) => r.user_id === ADMIN)).toBe(true);
    const text = rows.map((r) => r.human_narrative);
    expect(text[0]).toMatch(new RegExp(`^Account created for ${NAME} \\(audit-${tag}@test.local\\), role risk_analyst, department `));
    expect(text).toContainEqual(expect.stringMatching(new RegExp(`^${NAME}: password set\\.`)));
    expect(text).toContainEqual(expect.stringMatching(/role changed from risk_analyst to ciso; moved from .+ to no department; account deactivated\. \(by /));
    // The password itself never reaches the audit trail.
    const pw = rows.find((r) => r.changes?.password_hash);
    expect(pw.changes).toEqual({ password_hash: 'changed' });
  });

  test('an extra role: given and taken away', async () => {
    expect((await as('admin', 'post', `/api/v1/admin/users/${target}/roles`).send({ role: 'siro' })).status).toBe(201);
    expect((await as('admin', 'delete', `/api/v1/admin/users/${target}/roles/siro`)).status).toBe(200);
    const rows = (await rowsFor(target)).filter((r) => r.action.endsWith('additional_role'));
    expect(rows.map((r) => [r.action, r.user_id])).toEqual([['grant_additional_role', ADMIN], ['revoke_additional_role', ADMIN]]);
    expect(rows[0].human_narrative).toMatch(new RegExp(`^${NAME} given the additional role siro\\.`));
  });

  test('role permissions: only what changed is recorded, one row each', async () => {
    const { rows: grants } = await pool.query(
      `SELECT capability_key, scope FROM role_permissions WHERE role = 'meeting_secretary' ORDER BY capability_key`);
    const [dropped, ...rest] = grants;
    const since = new Date();
    expect((await as('admin', 'put', '/api/v1/admin/rbac/role-permissions/meeting_secretary').send({ grants: rest })).status).toBe(200);
    expect((await as('admin', 'put', '/api/v1/admin/rbac/role-permissions/meeting_secretary').send({ grants })).status).toBe(200);
    const { rows } = await pool.query(
      `SELECT user_id, human_narrative FROM audit_log WHERE entity_type = 'role_permissions' AND entity_label = 'meeting_secretary'
          AND created_at >= $1 ORDER BY created_at`, [since]);
    expect(rows.map((r) => r.human_narrative.replace(/ \(by .*\)$/, ''))).toEqual([
      `The meeting_secretary role lost the ${dropped.capability_key} permission (${dropped.scope.replace('_', ' ')}).`,
      `The meeting_secretary role was given the ${dropped.capability_key} permission (${dropped.scope.replace('_', ' ')}).`,
    ]);
    expect(rows.every((r) => r.user_id === ADMIN)).toBe(true);
  });

  test('department isolation', async () => {
    const since = new Date();
    expect((await as('admin', 'patch', '/api/v1/admin/rbac/department-isolation').send({ enabled: !isolationBefore })).status).toBe(200);
    const { rows } = await pool.query(
      `SELECT user_id, human_narrative FROM audit_log WHERE entity_type = 'org_config' AND created_at >= $1`, [since]);
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(ADMIN);
    expect(rows[0].human_narrative).toMatch(`Department isolation switched ${isolationBefore ? 'off' : 'on'}.`);
  });

  test('an API key: minted and revoked; being used is not recorded', async () => {
    const made = await as('admin', 'post', '/api/v1/admin/api-keys').send({ label: `API key ${tag}` });
    expect(made.status).toBe(201);
    keyId = made.body.id;
    await pool.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [keyId]);
    expect((await as('admin', 'delete', `/api/v1/admin/api-keys/${keyId}`)).status).toBe(200);
    const rows = await rowsFor(keyId);
    expect(rows.map((r) => r.user_id)).toEqual([ADMIN, ADMIN]);
    expect(rows.map((r) => r.human_narrative.replace(/ \(by .*\)$/, ''))).toEqual([
      expect.stringMatching(new RegExp(`^API key "API key ${tag}" \\(cirks_sk_.+…\\) created for soc_integration, with no expiry\\.$`)),
      expect.stringMatching(/revoked: it no longer works\.$/),
    ]);
  });
});

describe('outside the app', () => {
  test('a change made directly is still recorded, as unattributed; a sign-in time is not recorded', async () => {
    const before = (await rowsFor(target)).length;
    await pool.query('UPDATE users SET last_login_at = now(), menu_mode = NULL WHERE id = $1', [target]);
    expect((await rowsFor(target)).length).toBe(before);
    await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [target]);
    const last = (await rowsFor(target)).at(-1);
    expect(last.user_id).toBeNull();
    expect(last.human_narrative).toBe(
      `${NAME}: role changed from ciso to admin. (no acting user recorded — changed outside the application)`);
  });

  test('every function that runs as its owner looks names up with pg_temp last', async () => {
    const { rows } = await pool.query(
      `SELECT p.oid::regprocedure::text AS f, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prosecdef
          AND NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ~ '^search_path=.*pg_temp$')`);
    expect(rows).toEqual([]);
  });
});
