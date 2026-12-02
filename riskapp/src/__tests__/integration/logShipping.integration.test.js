'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// A copy of the audit trail leaves the host (H-21, v189; owner, 2026-11-04).
// Against a real database and real receivers: a syslog server over TLS and an
// OpenTelemetry collector over HTTPS, both on a certificate made for the test
// and trusted only through LOG_TLS_CA, as a private log server would be.

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');
const https = require('https');
const { app, pool, query, request, tokenFor } = require('./helpers');
const config = require('../../logShipper/config');
const { transportFor } = require('../../logShipper/transports');
const { start, turn, beat } = require('../../logShipper/shipper');
const logShippingCli = require('../../../db/log-shipping');

let dir;
let syslog;           // { server, port, frames: [] }
let otlp;             // { server, port, bodies: [], answer }
const transports = [];

function makeCert() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cirks-logship-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem'), '-days', '2', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  return { key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) };
}

// RFC 5425 octet-counted frames: "LEN SP MSG". Takes the complete frames from
// the front of the buffer and returns what is left (a frame may arrive in parts).
function frames(buf) {
  const out = [];
  for (;;) {
    const sp = buf.indexOf(0x20);
    if (sp < 0) break;
    const len = Number(buf.subarray(0, sp).toString('ascii'));
    if (buf.length < sp + 1 + len) break;
    out.push(buf.subarray(sp + 1, sp + 1 + len).toString('utf8'));
    buf = buf.subarray(sp + 1 + len);
  }
  return { out, rest: buf };
}

function startSyslog(creds, port = 0) {
  return new Promise((resolve) => {
    const state = { frames: [], sockets: new Set() };
    let pending = Buffer.alloc(0);
    state.server = tls.createServer(creds, (sock) => {
      state.sockets.add(sock);
      sock.on('data', (d) => { pending = Buffer.concat([pending, d]); });
      sock.on('close', () => state.sockets.delete(sock));
    });
    state.take = () => { const { out, rest } = frames(pending); pending = rest; state.frames.push(...out); return out; };
    state.clear = () => { state.take(); state.frames.length = 0; };
    state.stop = () => new Promise((r) => { for (const s of state.sockets) s.destroy(); state.server.close(() => r()); });
    state.server.listen(port, '127.0.0.1', () => { state.port = state.server.address().port; resolve(state); });
  });
}

function startOtlp(creds) {
  return new Promise((resolve) => {
    const state = { bodies: [], answer: { status: 200, body: '{}' } };
    state.server = https.createServer(creds, (req, res) => {
      let text = '';
      req.on('data', (c) => { text += c; });
      req.on('end', () => {
        state.bodies.push({ headers: req.headers, url: req.url, body: JSON.parse(text) });
        res.writeHead(state.answer.status, { 'content-type': 'application/json' });
        res.end(state.answer.body);
      });
    });
    state.server.listen(0, '127.0.0.1', () => { state.port = state.server.address().port; resolve(state); });
  });
}

const until = async (fn, ms = 3000) => {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
};

function cfgFor(dest, extra = {}) {
  return config.load({ LOG_DESTINATION: dest, LOG_TLS_CA: path.join(dir, 'cert.pem'), LOG_HOSTNAME: 'cirks-test', ...extra });
}
const transport = (cfg) => { const t = transportFor(cfg); transports.push(t); return t; };

async function off() {
  await query('UPDATE log_shipping SET enabled = FALSE, ship_requests = TRUE, destination = NULL, last_error = NULL, '
    + 'last_error_at = NULL, last_delivered_at = NULL, delivered_total = 0, shipper_seen_at = NULL');
  await query('DELETE FROM log_outbox');
}
const queued = async () => (await query('SELECT source, payload FROM log_outbox ORDER BY seq')).rows;
// The request logger writes its row after the response has gone, so wait for it.
async function queuedWith(pred, ms = 3000) {
  const t0 = Date.now();
  for (;;) {
    const rows = await queued();
    if (pred(rows)) return rows;
    if (Date.now() - t0 > ms) return rows;
    await new Promise((r) => setTimeout(r, 25));
  }
}
const auditMark = (label) => query(
  `INSERT INTO audit_log (entity_type, entity_label, action, human_narrative) VALUES ('log_ship_test', $1, 'create', $2)`,
  [label, `log shipping test ${label}`]);

let creds;
beforeAll(async () => {
  creds = makeCert();
  syslog = await startSyslog(creds);
  otlp = await startOtlp(creds);
  await off();
});

afterAll(async () => {
  for (const t of transports) t.close();
  await syslog.stop();
  await new Promise((r) => otlp.server.close(r));
  await off();
  await query(`DELETE FROM audit_log WHERE entity_type IN ('log_ship_test', 'log_shipping')`);
  fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => { await off(); syslog.clear(); });

test('off by default: rows are written as always and nothing is queued', async () => {
  await auditMark('off');
  await request(app).get('/api/v1/departments').set('Authorization', `Bearer ${tokenFor('ciso')}`);
  await new Promise((r) => setTimeout(r, 300));
  expect(await queued()).toEqual([]);
});

test('switched on: audited, and every audit and request row is sent over TLS as RFC 5424, then removed', async () => {
  const cfg = cfgFor(`syslog+tls://127.0.0.1:${syslog.port}`);
  expect((await start(pool, cfg)).changed).toBe(true);
  expect((await start(pool, cfg)).changed).toBe(false);   // a restart with the same destination says nothing new
  const { rows: on } = await query(`SELECT human_narrative FROM audit_log WHERE entity_type = 'log_shipping'`);
  expect(on).toHaveLength(1);
  expect(on[0].human_narrative).toMatch(/^Log shipping switched on: a copy of the audit trail and the request log now goes to syslog\+tls:\/\/127\.0\.0\.1:\d+/);

  await auditMark('sent');
  await request(app).get('/api/v1/departments').set('Authorization', `Bearer ${tokenFor('ciso')}`);
  const waiting = await queuedWith((rows) => rows.some((r) => r.source === 'api_request_log'));
  expect(waiting.map((r) => r.source)).toEqual(expect.arrayContaining(['audit_log', 'api_request_log']));

  const n = await turn(pool, transport(cfg), cfg);
  expect(n).toBe(waiting.length);
  await until(() => { syslog.take(); return syslog.frames.length >= n; });
  const msgs = syslog.frames.splice(0);
  expect(msgs.length).toBe(n);

  const audit = msgs.find((m) => m.includes('"log shipping test sent"'));
  // local0 (16) × 8 + notice (5) = 133
  expect(audit).toMatch(/^<133>1 \d{4}-\d\d-\d\dT[\d:.]+Z cirks-test cirks - audit - \{/);
  const rec = JSON.parse(audit.slice(audit.indexOf('{')));
  expect(rec).toMatchObject({ cirks: 'audit', table: 'audit_log', row: { entity_label: 'sent', action: 'create' } });
  expect(typeof rec.seq).toBe('number');

  const req = msgs.find((m) => m.includes('/api/v1/departments'));
  expect(req).toMatch(/^<134>1 .* cirks-test cirks - request - /);   // informational
  expect(JSON.parse(req.slice(req.indexOf('{'))).row).toMatchObject({ method: 'GET', status_code: 200 });

  expect(await queued()).toEqual([]);
  const status = await request(app).get('/api/v1/admin/log-shipping').set('Authorization', `Bearer ${tokenFor('admin')}`);
  expect(status.status).toBe(200);
  expect(status.body).toMatchObject({ state: 'delivering', enabled: true, queued: 0, delivered_total: n });
});

// Destinations are written as 127.0.0.1, not localhost: on GitHub's runners
// localhost is also ::1, where nothing listens, and Node's try-both logic made
// these tests depend on the machine (v1.5.1's public CI, 2026-12-02). The test
// certificate names 127.0.0.1, so the TLS checks are the same. What an
// operator sees when a name has several addresses is unit-tested
// (logShipper.test.js, readable).
test('the destination is down: nothing is dropped, the admin page says so, and it all goes when it is back', async () => {
  const port = syslog.port;
  const cfg = cfgFor(`syslog+tls://127.0.0.1:${port}`);
  await start(pool, cfg);
  await auditMark('while-down');
  await syslog.stop();
  const t = transport(cfg);
  await expect(turn(pool, t, cfg)).rejects.toThrow(/ECONNREFUSED/);
  const kept = await queued();
  expect(kept.some((r) => r.payload.entity_label === 'while-down')).toBe(true);

  const status = await request(app).get('/api/v1/admin/log-shipping').set('Authorization', `Bearer ${tokenFor('admin')}`);
  expect(status.body.state).toBe('not_delivering');
  expect(status.body.last_error).toMatch(/ECONNREFUSED/);
  expect(status.body.queued).toBeGreaterThan(0);

  syslog = await startSyslog(creds, port);
  const n = await turn(pool, t, cfg);
  expect(n).toBeGreaterThanOrEqual(kept.length);   // the status request above may have added its own row
  await until(() => { syslog.take(); return syslog.frames.length >= n; });
  expect(syslog.frames.splice(0).some((m) => m.includes('"while-down"'))).toBe(true);
  expect((await request(app).get('/api/v1/admin/log-shipping').set('Authorization', `Bearer ${tokenFor('admin')}`)).body.state)
    .toBe('delivering');
});

test('a log server whose certificate is not trusted is refused, and the rows wait', async () => {
  const cfg = config.load({ LOG_DESTINATION: `syslog+tls://127.0.0.1:${syslog.port}`, LOG_HOSTNAME: 'cirks-test' });
  await start(pool, cfg);
  await auditMark('untrusted');
  await expect(turn(pool, transport(cfg), cfg)).rejects.toThrow(/self[- ]signed|certificate/i);
  expect((await queued()).length).toBeGreaterThan(0);
});

test('OpenTelemetry over HTTPS: acknowledged delivery; a refusal or a partial rejection keeps the rows', async () => {
  const cfg = cfgFor(`https://127.0.0.1:${otlp.port}/v1/logs`, { LOG_OTLP_HEADERS: 'authorization=Bearer%20s3cret' });
  expect(cfg.describe).toBe(`https://127.0.0.1:${otlp.port}/v1/logs`);
  await start(pool, cfg);
  await auditMark('otlp');
  const t = transport(cfg);

  otlp.answer = { status: 503, body: 'busy' };
  await expect(turn(pool, t, cfg)).rejects.toThrow(/answered 503/);
  otlp.answer = { status: 200, body: JSON.stringify({ partialSuccess: { rejectedLogRecords: 1, errorMessage: 'too big' } }) };
  await expect(turn(pool, t, cfg)).rejects.toThrow(/rejected 1 of \d+ records: too big/);
  expect((await queued()).length).toBeGreaterThan(0);

  otlp.answer = { status: 200, body: '{}' };
  const n = await turn(pool, t, cfg);
  expect(n).toBeGreaterThan(0);
  const last = otlp.bodies[otlp.bodies.length - 1];
  expect(last.url).toBe('/v1/logs');
  expect(last.headers.authorization).toBe('Bearer s3cret');
  const res = last.body.resourceLogs[0];
  expect(res.resource.attributes).toEqual(expect.arrayContaining([{ key: 'service.name', value: { stringValue: 'cirks' } }]));
  const recs = res.scopeLogs[0].logRecords;
  const mine = recs.find((r) => r.body.stringValue.includes('"otlp"'));
  expect(mine).toMatchObject({ severityNumber: 10, severityText: 'INFO2' });
  expect(mine.attributes).toEqual(expect.arrayContaining([{ key: 'cirks.table', value: { stringValue: 'audit_log' } }]));
  expect(await queued()).toEqual([]);
});

test('a heartbeat is sent, so the receiver can alert when CIRKS goes quiet', async () => {
  const cfg = cfgFor(`syslog+tls://127.0.0.1:${syslog.port}`);
  await start(pool, cfg);
  await query('DELETE FROM log_outbox');
  await beat(pool, transport(cfg));
  const hb = await until(() => { syslog.take(); return syslog.frames.find((m) => m.includes(' heartbeat ')); });
  expect(hb).toMatch(/^<134>1 .* cirks-test cirks - heartbeat - /);
  expect(JSON.parse(hb.slice(hb.indexOf('{')))).toMatchObject({ cirks: 'heartbeat', queued: 0 });
});

test('LOG_SHIP_REQUESTS=false: the audit trail only', async () => {
  const cfg = cfgFor(`syslog+tls://127.0.0.1:${syslog.port}`, { LOG_SHIP_REQUESTS: 'false' });
  await start(pool, cfg);
  await query('DELETE FROM log_outbox');
  await auditMark('audit-only');
  await request(app).get('/api/v1/departments').set('Authorization', `Bearer ${tokenFor('ciso')}`);
  await new Promise((r) => setTimeout(r, 300));   // give the request row time to be written
  expect((await queued()).map((r) => r.source)).toEqual(['audit_log']);
});

test('switching off on the host: refused while rows wait unless --discard, audited, and then nothing is queued', async () => {
  const cfg = cfgFor(`syslog+tls://127.0.0.1:${syslog.port}`);
  await start(pool, cfg);
  await auditMark('before-off');
  await expect(logShippingCli.main(['node', 'log-shipping.js', 'off'], pool)).rejects.toThrow(/have not been delivered yet/);
  const said = await logShippingCli.main(['node', 'log-shipping.js', 'off', '--discard'], pool);
  expect(said).toMatch(/^Log shipping switched off: .* rows that had not been delivered were discarded/);
  expect(await queued()).toEqual([]);
  await auditMark('after-off');
  expect(await queued()).toEqual([]);
  expect(await logShippingCli.main(['node', 'log-shipping.js', 'status'], pool)).toBe('Log shipping is OFF.');
  const { rows } = await query(`SELECT 1 FROM audit_log WHERE entity_type = 'log_shipping' AND human_narrative LIKE 'Log shipping switched off%'`);
  expect(rows).toHaveLength(1);
});

test('the status page is for admins only', async () => {
  const res = await request(app).get('/api/v1/admin/log-shipping').set('Authorization', `Bearer ${tokenFor('analyst')}`);
  expect(res.status).toBe(403);
  const admin = await request(app).get('/api/v1/admin/log-shipping').set('Authorization', `Bearer ${tokenFor('admin')}`);
  expect(admin.body).toMatchObject({ state: 'off', enabled: false });
});
