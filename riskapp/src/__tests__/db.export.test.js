'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Tests — the data export, db/export.js and its datasets (db/exportDatasets.js).
 *
 * Proves:
 *   1. There is no export web route any more (H-18): an admin token gets 404.
 *   2. The command writes one file per dataset into a directory, refuses a
 *      non-empty one, refuses to write a zip to a terminal, rejects an unknown
 *      dataset, and writes the export to the audit log.
 *   3. Each dataset's header row and business keys (no UUIDs), CSV and TSV.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const request = require('supertest');
const { makeToken } = require('./setup');

jest.mock('../db/pool', () => {
  const mockQuery = jest.fn();
  return { pool: { query: mockQuery, on: jest.fn() }, query: mockQuery };
});
const { query: mockQuery } = require('../db/pool');

jest.mock('../middleware/requestLogger', () => {
  return (req, res, next) => { res.on('finish', () => {}); next(); };
});

const { DATASETS, renderDataset } = require('../../db/exportDatasets');
const exportCli = require('../../db/export');

const createApp = require('../app');
let app;
beforeAll(() => { app = createApp(); });

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

const ADMIN_TOKEN = makeToken({ role: 'admin', sub: 'admin-uuid' });

/** One dataset as the command writes it. */
const exp = async (slug, format = 'csv') => ({ text: await renderDataset(slug, format) });

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cirks-export-test-'));
const argv = (...a) => ['node', 'db/export.js', ...a];
const auditCalls = () => mockQuery.mock.calls.filter(([sql]) => /INSERT INTO audit_log/.test(sql));

describe('the export web route is gone (H-18)', () => {
  test.each(['users', 'all', 'threats'])('GET /admin/export/%s → 404 even for an admin', async (slug) => {
    const res = await request(app)
      .get(`/api/v1/admin/export/${slug}`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`);
    expect(res.status).toBe(404);
  });
});

describe('db/export.js', () => {
  test('writes one file per dataset into a new directory, and audits it', async () => {
    const dir = path.join(tmpDir(), 'out');
    await exportCli.main(argv(dir));
    const files = fs.readdirSync(dir).sort();
    expect(files).toEqual(DATASETS.map((d) => `${d.slug}.csv`).sort());
    expect(fs.readFileSync(path.join(dir, 'users.csv'), 'utf8').split('\r\n')[0])
      .toBe('email,full_name,primary_role,department_name,is_active,totp_enabled,last_login_at');
    const [[, params]] = auditCalls();
    expect(JSON.parse(params[1])).toMatchObject({ format: 'csv', tool: 'db/export.js' });
    expect(JSON.parse(params[1]).datasets).toHaveLength(DATASETS.length);
  });

  test('--only and --format tsv narrow and switch the files', async () => {
    const dir = tmpDir();
    await exportCli.main(argv(dir, '--format', 'tsv', '--only', 'users,threats'));
    expect(fs.readdirSync(dir).sort()).toEqual(['threats.tsv', 'users.tsv']);
    expect(fs.readFileSync(path.join(dir, 'users.tsv'), 'utf8')).toMatch(/^email\tfull_name\t/);
  });

  test('refuses a directory that already holds files, writing nothing', async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'users.csv'), 'mine');
    await expect(exportCli.main(argv(dir))).rejects.toThrow(/not empty/);
    expect(fs.readFileSync(path.join(dir, 'users.csv'), 'utf8')).toBe('mine');
    expect(auditCalls()).toHaveLength(0);
  });

  test('--zip refuses to write to a terminal', async () => {
    await expect(exportCli.main(argv('--zip'), { isTTY: true })).rejects.toThrow(/redirect/);
  });

  test('--zip writes a zip archive to standard output', async () => {
    const out = new PassThrough();
    const chunks = [];
    out.on('data', (c) => chunks.push(c));
    await exportCli.main(argv('--zip', '--only', 'users'), out);
    const buf = Buffer.concat(chunks);
    expect(buf.subarray(0, 4).toString('binary')).toBe('PK\u0003\u0004');
    expect(buf.includes(Buffer.from('users.csv'))).toBe(true);
    expect(auditCalls()).toHaveLength(1);
  });

  test('rejects an unknown dataset and needs a directory or --zip', async () => {
    await expect(exportCli.main(argv('--zip', '--only', 'nope'), new PassThrough())).rejects.toThrow(/Unknown dataset/);
    await expect(exportCli.main(argv())).rejects.toThrow(/directory or --zip/);
    await expect(exportCli.main(argv(tmpDir(), '--zip'))).rejects.toThrow(/directory or --zip/);
  });
});

describe('the datasets', () => {
  test('users exports CSV with header row and business keys (no UUID)', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { email: 'a@org.local', full_name: 'A One', primary_role: 'ciso',
        department_name: 'IT', is_active: true, totp_enabled: false, last_login_at: null },
    ] });

    const res = await exp('users');

    const [header, row] = res.text.trim().split('\r\n');
    expect(header).toBe('email,full_name,primary_role,department_name,is_active,totp_enabled,last_login_at');
    expect(row).toBe('a@org.local,A One,ciso,IT,true,false,');
    expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // no UUID leaked
  });

  test('tsv switches the separator', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { email: 'a@org.local', full_name: 'A One', primary_role: 'ciso',
        department_name: 'IT', is_active: true, totp_enabled: false, last_login_at: null },
    ] });

    const res = await exp('users', 'tsv');

    expect(res.text.split('\r\n')[0]).toBe('email\tfull_name\tprimary_role\tdepartment_name\tis_active\ttotp_enabled\tlast_login_at');
  });

  test('5 — role-permissions header row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { role: 'admin', capability_key: 'admin.manage', scope: 'all_depts' },
    ] });
    const res = await exp('role-permissions');
    expect(res.text.split('\r\n')[0]).toBe('role,capability_key,scope');
  });

  test('6 — access-settings derives department_isolation', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ department_isolation: true }] });
    const res = await exp('access-settings');
    expect(res.text.trim()).toBe('setting,value\r\ndepartment_isolation,true');
  });

  test('8 — threats header row and business keys', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { name: 'Phishing', description: null, threat_category: 'social_engineering',
        source: 'external', probability_c: 3, probability_i: 2, probability_a: 1,
        probability_notes: null, default_baseline_probability: null,
        reference_code: null, is_active: true },
    ] });
    const res = await exp('threats');
    expect(res.text.split('\r\n')[0]).toBe(
      'name,description,threat_category,source,probability_c,probability_i,probability_a,probability_notes,default_baseline_probability,reference_code,is_active'
    );
    expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  test('8 — controls header row and business keys', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { framework: 'iso27001', framework_ref: 'A.8.5', title: 'MFA',
        description: null, control_type: 'preventive', status: 'active',
        framework_function: null,
        effectiveness: null, effectiveness_notes: null },
    ] });
    const res = await exp('controls');
    // status is derived (v124) and not exported; delivery and reference travel.
    expect(res.text.split('\r\n')[0]).toBe(
      'title,description,control_type,reference_code,delivery,effectiveness,effectiveness_supporting,effectiveness_notes,owner_email'
    );
    expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  test('9 — information-assets header row and business keys', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { name: 'HR records', description: null, department_name: 'HR',
        owner_email: 'o@org.local', managed_by_email: 'm@org.local',
        is_shared: false, is_active: true },
    ] });
    const res = await exp('information-assets');
    expect(res.text.split('\r\n')[0]).toBe('name,description,department_name,owner_email,managed_by_email,is_shared,is_active');
    expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  test('8 — asset-impact-ratings header row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { asset_name: 'HR records', impact_table_name: 'Reputational',
        rated_level: 3, c_level: null, i_level: 4, a_level: null },
    ] });
    const res = await exp('asset-impact-ratings');
    expect(res.text.split('\r\n')[0]).toBe('asset_name,impact_table_name,rated_level,c_level,i_level,a_level');
    expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  test('9 — systems header row and business keys', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { name: 'CRM', description: null, department_name: 'Finance',
        owner_email: 'a@org.local', manager_email: null, is_active: true },
    ] });
    const res = await exp('systems');
    expect(res.text.split('\r\n')[0]).toBe('name,description,department_name,owner_email,manager_email,is_shared,is_active,system_pattern');
    expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  test('8 — system-components header row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { system_name: 'CRM', component_name: 'IAM team', component_type: 'people', role: null, status: 'operational' },
    ] });
    const res = await exp('system-components');
    expect(res.text.split('\r\n')[0]).toBe('system_name,component_name,component_type,role,status,slot_key,status_reason');
  });

  test('8b — system-threats header row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { system_name: 'CRM', threat_name: 'Ransomware' },
    ] });
    const res = await exp('system-threats');
    expect(res.text.split('\r\n')[0]).toBe('system_name,threat_name');
  });

  test('8c — system-controls header row carries the per-system status', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { system_name: 'CRM', control_title: 'Backups', status: 'degraded', provenance: 'recorded', notes: null },
    ] });
    const res = await exp('system-controls');
    expect(res.text.split('\r\n')[0]).toBe('system_name,control_title,status,provenance,notes,exclusion_reason');
    expect(res.text.split('\r\n')[1]).toBe('CRM,Backups,degraded,recorded,,');
  });

  test('9 — business-services header row and business keys', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { name: 'HR Portal', description: null, department_name: 'HR',
        owner_department_name: 'IT', manager_email: null, is_shared: false, is_active: true },
    ] });
    const res = await exp('business-services');
    expect(res.text.split('\r\n')[0]).toBe('name,description,department_name,owner_department_name,manager_email,is_shared,is_active');
    expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  test('8 — business-service-systems header row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { service_name: 'HR Portal', system_name: 'HR System' },
    ] });
    const res = await exp('business-service-systems');
    expect(res.text.split('\r\n')[0]).toBe('service_name,system_name');
  });

  test('9 — impact-tables header row and business keys', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { name: 'Reputational', description: null, scope: 'organisation',
        department_name: null, mandatory: true, published: true },
    ] });
    const res = await exp('impact-tables');
    expect(res.text.split('\r\n')[0]).toBe('name,description,scope,department_name,mandatory,published');
    expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  test('10 — impact-table-bil-levels header row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { table_name: 'Reputational', level: 1, statement: 'Negligible' },
    ] });
    const res = await exp('impact-table-bil-levels');
    expect(res.text.split('\r\n')[0]).toBe('table_name,level,statement');
  });

  test('11 — impact-table-cia-levels header row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { table_name: 'Reputational', level: 1, dimension: 'c', statement: null },
    ] });
    const res = await exp('impact-table-cia-levels');
    expect(res.text.split('\r\n')[0]).toBe('table_name,level,dimension,statement');
  });

  // The round trip (export → import into an empty database) must carry what later
  // migrations added: scope and documents (v137/v139), the SoA and scopes
  // (v122/v126), suppliers and evidence (v142–v144), host IP addresses.
  test.each([
    ['components', 'name,component_type,status,description,notes,created_by_email,instantiation,is_host,hostname,document_kind,document_version,document_owner_email,document_approved_by_email,document_approved_on,document_next_review,document_url,roles'],
    ['component-ip-addresses', 'component_name,component_type,ip_address,label'],
    ['delivery-patterns', 'name,kind,notes,cost_one_off,cost_annual,cost_basis,cost_note,effort_hours_month,effort_basis,effort_note,solution_pattern,slots_not_needed'],
    ['delivery-pattern-objectives', 'pattern_name,control_title'],
    ['delivery-pattern-parts', 'pattern_name,component_name,component_type,location,service_system_name,slot_key'],
    ['architecture-rules', 'pattern_name,standard_name,notes,trigger_component_name,trigger_component_type,trigger_system_pattern'],
    ['system-builds', 'build_name,notes,component_name,component_type'],
    ['solution-choices', 'system_name,control_title,pattern_name,notes,chosen_by_email,source'],
    ['soa-entries', 'control_title,applicable,drivers,justification,implementation_status,implementation_description,owner_email'],
    ['scopes', 'name,description'],
    ['scope-systems', 'scope_name,system_name'],
    ['soa-entry-scopes', 'control_title,scope_name'],
    ['suppliers', 'name,notes'],
    ['supplier-relationships', 'supplier_name,relationship_type,department_name,system_name,component_name,component_type,description,contract_ref,contract_url,contract_start,contract_end,status'],
    ['supplier-type-objectives', 'applies_to,control_title'],
    ['supplier-evidence', 'supplier_name,relationship_type,system_name,component_name,component_type,kind,title,reference,url,issued_on,expires_on,control_titles'],
  ])('round-trip dataset %s has its header', async (slug, header) => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await exp(slug);
    expect(res.text.split('\r\n')[0]).toBe(header);
  });
});
