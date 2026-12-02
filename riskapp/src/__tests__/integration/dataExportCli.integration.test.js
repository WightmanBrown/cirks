'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * db/export.js run for real against riskapp_test, as an administrator runs it
 * on the host (H-18): `node db/export.js --zip > file`.
 *
 * Standard output redirected to a FILE is the case the mocked test cannot
 * reach: process.stdout never emits 'finish', and an earlier version waited
 * for it, so the process exited before writing its audit row, with exit 0.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, request, query, tokenFor } = require('./helpers');
const { DATASETS } = require('../../../db/exportDatasets');

const RISKAPP = path.resolve(__dirname, '../../..');
let dir;
let since;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cirks-export-int-'));
  since = (await query('SELECT now() AS t')).rows[0].t;
});

afterAll(async () => {
  await query(`DELETE FROM audit_log WHERE entity_type = 'data_export' AND created_at >= $1`, [since]);
  fs.rmSync(dir, { recursive: true, force: true });
});

function run(args, stdoutFile) {
  const fd = stdoutFile ? fs.openSync(stdoutFile, 'w') : 'pipe';
  try {
    return execFileSync(process.execPath, ['db/export.js', ...args], {
      cwd: RISKAPP, env: process.env, stdio: ['ignore', fd, 'pipe'], timeout: 60000,
    });
  } finally {
    if (stdoutFile) fs.closeSync(fd);
  }
}

test('--zip redirected to a file: a whole archive, and the export is audited', async () => {
  const file = path.join(dir, 'export.zip');
  run(['--zip'], file);

  const buf = fs.readFileSync(file);
  expect(buf.subarray(0, 4).toString('binary')).toBe('PK\u0003\u0004');
  for (const { slug } of DATASETS) expect(buf.includes(Buffer.from(`${slug}.csv`))).toBe(true);

  const { rows } = await query(
    `SELECT action::text, changes FROM audit_log
      WHERE entity_type = 'data_export' AND created_at >= $1`, [since]);
  expect(rows).toHaveLength(1);
  expect(rows[0].action).toBe('export');
  expect(rows[0].changes).toMatchObject({ format: 'csv', destination: 'as a zip on standard output' });
  expect(rows[0].changes.datasets).toHaveLength(DATASETS.length);
});

test('into a directory: one file per dataset with real rows, no password hash', async () => {
  const out = path.join(dir, 'files');
  run([out]);
  expect(fs.readdirSync(out).sort()).toEqual(DATASETS.map((d) => `${d.slug}.csv`).sort());
  const users = fs.readFileSync(path.join(out, 'users.csv'), 'utf8');
  expect(users.split('\r\n').length).toBeGreaterThan(3);
  expect(users).not.toMatch(/\$2[aby]\$/); // no bcrypt hash
});

test('the web route is gone: an admin token gets 404', async () => {
  const res = await request(app)
    .get('/api/v1/admin/export/all')
    .set('Authorization', `Bearer ${tokenFor('admin')}`);
  expect(res.status).toBe(404);
});
