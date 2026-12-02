'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The log shipper's settings, formats and the admin page's state (H-21). The
// sending itself is tested against real receivers in
// integration/logShipping.integration.test.js.

const config = require('../logShipper/config');
const { syslogFrame, otlpBody, severity, toRecord } = require('../logShipper/format');
const { stateOf } = require('../routes/admin/logShipping');

describe('LOG_DESTINATION', () => {
  test('syslog over TLS: port 6514 unless given, facility local0 unless set', () => {
    const c = config.load({ LOG_DESTINATION: 'syslog+tls://logs.example.org', LOG_HOSTNAME: 'cirks' });
    expect(c).toMatchObject({ kind: 'syslog', host: 'logs.example.org', port: 6514, facility: 16,
      describe: 'syslog+tls://logs.example.org:6514', shipRequests: true, heartbeatMs: 300000 });
    expect(config.load({ LOG_DESTINATION: 'syslog+tls://h:1514', LOG_SYSLOG_FACILITY: 'authpriv' }).facility).toBe(10);
  });

  test('OTLP over HTTPS: headers parsed, and the description never carries a credential', () => {
    const c = config.load({ LOG_DESTINATION: 'https://user:pw@collector.example.org:4318/v1/logs?token=abc',
      LOG_OTLP_HEADERS: 'authorization=Bearer%20x, x-scope=cirks' });
    expect(c.kind).toBe('otlp');
    expect(c.describe).toBe('https://collector.example.org:4318/v1/logs');
    expect(c.headers).toEqual({ authorization: 'Bearer x', 'x-scope': 'cirks' });
  });

  test.each([
    ['', /LOG_DESTINATION is not set/],
    ['syslog://logs:514', /never sent in plain text/],
    ['http://collector:4318/v1/logs', /never sent in plain text/],
    ['not a url', /is not a URL/],
  ])('%j is refused', (dest, msg) => {
    expect(() => config.load({ LOG_DESTINATION: dest })).toThrow(msg);
  });

  test('a facility that does not exist, a client certificate without its key, an unreadable CA', () => {
    expect(() => config.load({ LOG_DESTINATION: 'syslog+tls://h', LOG_SYSLOG_FACILITY: 'local9' })).toThrow(/not a syslog facility/);
    expect(() => config.load({ LOG_DESTINATION: 'syslog+tls://h', LOG_TLS_CERT: __filename })).toThrow(/go together/);
    expect(() => config.load({ LOG_DESTINATION: 'syslog+tls://h', LOG_TLS_CA: '/no/such/ca.pem' })).toThrow(/cannot be read/);
  });

  test('LOG_SHIP_REQUESTS=false leaves the request log out', () => {
    expect(config.load({ LOG_DESTINATION: 'syslog+tls://h', LOG_SHIP_REQUESTS: 'false' }).shipRequests).toBe(false);
  });

  test('the hostname is made fit for RFC 5424', () => {
    expect(config.syslogHostname('cirks host\tö')).toBe('cirkshost');
    expect(config.syslogHostname('')).toBe('-');
  });
});

describe('formats', () => {
  const rec = toRecord({ seq: '7', source: 'audit_log', written_at: '2026-11-26T10:00:00.123Z',
    payload: { human_narrative: 'Risk validated — café' } });

  test('RFC 5424 with octet counting: the length is in bytes, not characters', () => {
    const f = syslogFrame(rec, { facility: 16, hostname: 'cirks' });
    const [len, ...rest] = f.split(' ');
    expect(Number(len)).toBe(Buffer.byteLength(rest.join(' ')));
    expect(rest.join(' ')).toMatch(/^<133>1 2026-11-26T10:00:00.123Z cirks cirks - audit - \{"cirks":"audit","seq":7,/);
  });

  test('severity: audit notice; requests informational, refusals notice, server errors warning', () => {
    expect(severity({ cirks: 'audit' })).toBe(5);
    expect(severity({ cirks: 'request', row: { status_code: 200 } })).toBe(6);
    expect(severity({ cirks: 'request', row: { status_code: 403 } })).toBe(5);
    expect(severity({ cirks: 'request', row: { status_code: 503 } })).toBe(4);
    expect(severity({ cirks: 'heartbeat' })).toBe(6);
  });

  test('OTLP: time in nanoseconds, the record as the body, seq as an attribute', () => {
    const b = otlpBody([rec], { hostname: 'cirks' });
    const r = b.resourceLogs[0].scopeLogs[0].logRecords[0];
    expect(r.timeUnixNano).toBe('1795687200123000000');
    expect(JSON.parse(r.body.stringValue)).toMatchObject({ seq: 7, row: { human_narrative: 'Risk validated — café' } });
    expect(r.attributes).toContainEqual({ key: 'cirks.seq', value: { intValue: '7' } });
  });
});

describe('the admin page state', () => {
  const now = Date.parse('2026-11-26T12:00:00Z');
  const min = (m) => new Date(now - m * 60_000).toISOString();
  const on = { enabled: true, shipper_seen_at: min(0.5), last_delivered_at: min(0.5) };

  test.each([
    ['off', { enabled: false }],
    ['delivering', on],
    ['delivering', { ...on, oldest_queued_at: min(1) }],
    ['not_delivering', { ...on, oldest_queued_at: min(6) }],
    ['not_delivering', { ...on, last_error_at: min(0.2) }],
    ['delivering', { ...on, last_error_at: min(2) }],
    ['shipper_silent', { ...on, shipper_seen_at: min(4) }],
    ['shipper_silent', { enabled: true }],
  ])('%s', (state, s) => {
    expect(stateOf(s, now)).toBe(state);
  });
});

// When a log server's name has several addresses and none answers, Node's own
// error has an empty message; the admin page must still say why (v1.5.1's
// public CI, 2026-12-02).
describe('a connection error a person can read', () => {
  const { readable } = require('../logShipper/transports');
  const refused = (addr) => Object.assign(new Error(`connect ECONNREFUSED ${addr}`), { code: 'ECONNREFUSED' });

  test('every address tried is named, with its reason, and the code is kept', () => {
    const e = readable(new AggregateError([refused('::1:6514'), refused('127.0.0.1:6514')]));
    expect(e.message).toBe('connect ECONNREFUSED ::1:6514; connect ECONNREFUSED 127.0.0.1:6514');
    expect(e.code).toBe('ECONNREFUSED');
  });

  test('an error that already says something is passed on unchanged', () => {
    const e = refused('127.0.0.1:6514');
    expect(readable(e)).toBe(e);
    const said = new AggregateError([refused('::1:1')], 'already explained');
    expect(readable(said)).toBe(said);
  });
});
