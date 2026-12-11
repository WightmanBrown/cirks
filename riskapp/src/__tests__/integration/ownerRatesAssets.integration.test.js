'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The Information Asset Owner rates their own department's information (v198,
// assets.rate): they choose the impact tables an asset is rated against and
// rate it, inside their own department only, and still cannot edit, create or
// move the asset (assets.write). Linking a table now has a department wall for
// every department-scoped role.

const { app, request, tokenFor, query, IT_DEPT } = require('./helpers');

const as = (role) => `Bearer ${tokenFor(role)}`;
const call = (method, path, body, role = 'owner') =>
  request(app)[method](path).set('Authorization', as(role)).send(body);

const OWN_ASSET = 'ffffffff-0000-0000-0000-000000000001'; // IT, owned by the fixture's IAO
let tableId, otherDept, otherAsset;

beforeAll(async () => {
  tableId = (await query(
    `INSERT INTO impact_tables (name, scope, department_id, created_by)
     VALUES ('ORA impact table', 'department', $1, '11111111-0000-0000-0000-000000000002') RETURNING id`, [IT_DEPT])).rows[0].id;
  otherDept = (await query(`INSERT INTO departments (name) VALUES ('ORA other department') RETURNING id`)).rows[0].id;
  otherAsset = (await query(
    `INSERT INTO information_assets (name, department_id) VALUES ('ORA other asset', $1) RETURNING id`, [otherDept])).rows[0].id;
});

afterAll(async () => {
  await query(`DELETE FROM asset_impact_ratings WHERE impact_table_id = $1`, [tableId]);
  await query(`DELETE FROM information_assets WHERE id = $1`, [otherAsset]);
  await query(`DELETE FROM impact_tables WHERE id = $1`, [tableId]);
  await query(`DELETE FROM departments WHERE id = $1`, [otherDept]);
  // The fixture asset's derived C/I/A was recomputed by the rating; put it back.
  await query(`UPDATE information_assets SET confidentiality = 5, integrity = 4, availability = 2 WHERE id = $1`, [OWN_ASSET]);
});

describe('an Information Asset Owner rating their own information', () => {
  it('links an impact table to an asset in their department, and rates it', async () => {
    expect((await call('post', `/api/v1/assets/${OWN_ASSET}/impact-tables`, { table_ids: [tableId] })).status).toBe(204);
    const res = await call('put', `/api/v1/assets/${OWN_ASSET}/rate`, { ratings: [{ impact_table_id: tableId, level: 3 }] });
    expect(res.status).toBe(204);
    const { rows } = await query(`SELECT rated_level, rated_by FROM asset_impact_ratings WHERE asset_id = $1 AND impact_table_id = $2`, [OWN_ASSET, tableId]);
    expect(rows).toEqual([{ rated_level: 3, rated_by: '11111111-0000-0000-0000-000000000005' }]);
  });

  it('cannot rate, or link a table to, another department’s asset', async () => {
    expect((await call('put', `/api/v1/assets/${otherAsset}/rate`, { ratings: [{ impact_table_id: tableId, level: 2 }] })).status).toBe(403);
    expect((await call('post', `/api/v1/assets/${otherAsset}/impact-tables`, { table_ids: [tableId] })).status).toBe(403);
    expect((await call('delete', `/api/v1/assets/${otherAsset}/impact-tables/${tableId}`)).status).toBe(403);
  });

  it('still cannot edit or create assets', async () => {
    expect((await call('put', `/api/v1/assets/${OWN_ASSET}`, { name: 'renamed', department_id: IT_DEPT })).status).toBe(403);
    expect((await call('post', '/api/v1/assets', { name: 'ORA new', department_id: IT_DEPT })).status).toBe(403);
  });

  it('the department wall on linking applies to the Information Asset Manager too', async () => {
    expect((await call('post', `/api/v1/assets/${otherAsset}/impact-tables`, { table_ids: [tableId] }, 'iam')).status).toBe(403);
    expect((await call('post', `/api/v1/assets/${otherAsset}/impact-tables`, { table_ids: [tableId] }, 'ciso')).status).toBe(204);
  });

  it('roles with neither assets.write nor assets.rate are refused', async () => {
    expect((await call('put', `/api/v1/assets/${OWN_ASSET}/rate`, { ratings: [] }, 'analyst')).status).toBe(403);
  });
});
