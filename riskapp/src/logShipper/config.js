'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * The log shipper's settings, from the environment (H-21). One destination:
 *
 *   LOG_DESTINATION=syslog+tls://logs.example.org:6514     syslog, RFC 5424 over TLS (RFC 5425)
 *   LOG_DESTINATION=https://collector.example.org:4318/v1/logs   OpenTelemetry logs, OTLP/HTTP JSON
 *
 * Nothing in plain text: the copy of the audit trail names people, systems and
 * what they did. TLS is checked against the system's certificate authorities,
 * or against LOG_TLS_CA (a PEM file) for a private one; LOG_TLS_CERT and
 * LOG_TLS_KEY present a client certificate where the destination asks for one.
 *
 * The database's own audit log (H-06) goes the same way: LOG_SHIP_DB_AUDIT
 * (default true) and LOG_DB_AUDIT_DIR (default /var/log/cirks-db, the `pglog`
 * volume, mounted read-only).
 *
 * Every setting (all read once, at start):
 *   LOG_DESTINATION      required; syslog+tls://host[:port] (port default 6514)
 *                        or https://... . Anything else is refused.
 *   LOG_TLS_CA           path to a PEM file of the CA(s) to trust instead of the system's
 *   LOG_TLS_CERT, LOG_TLS_KEY   paths to a client certificate and its key (both or neither)
 *   LOG_TLS_SERVERNAME   the name to expect on the server's certificate, when it
 *                        differs from the host in LOG_DESTINATION
 *   LOG_HOSTNAME         how CIRKS names itself in each record; default CIRKS_DOMAIN,
 *                        then the container's hostname
 *   LOG_SHIP_REQUESTS    'false'/'0'/'no'/'off' sends audit_log only; default both tables.
 *                        (The choice is enforced by the database trigger that fills
 *                        log_outbox, from log_shipping.ship_requests.)
 *   LOG_HEARTBEAT_MIN    minutes between heartbeats, default 5
 *   LOG_BATCH            rows sent per batch, default 200
 *   LOG_POLL_MS          wait between looks at an empty queue, default 1000
 *   LOG_SYSLOG_FACILITY  syslog only; default local0 (names in FACILITIES below)
 *   LOG_OTLP_HEADERS     https only; extra HTTP headers as name=value,name=value
 *                        (values URL-encoded), e.g. an API key the collector wants
 *   LOG_SHIP_DB_AUDIT    'false' leaves the database's own audit log out; default true
 *   LOG_DB_AUDIT_DIR     where that log is; default /var/log/cirks-db
 *
 * Exports load() (used by index.js) and three helpers (used by the tests).
 * load() throws an Error whose message says what is wrong; index.js prints it
 * as "[log-shipper] <message>" and stops.
 */

const fs = require('fs');
const os = require('os');

const FACILITIES = {
  kern: 0, user: 1, mail: 2, daemon: 3, auth: 4, syslog: 5, lpr: 6, news: 7, uucp: 8, cron: 9,
  authpriv: 10, ftp: 11, local0: 16, local1: 17, local2: 18, local3: 19, local4: 20, local5: 21,
  local6: 22, local7: 23,
};

// The contents of the file named by env[name], or undefined if unset.
// Throws "LOG_TLS_CA=/path cannot be read (ENOENT)." when the file is missing
// or unreadable (ENOENT: no such file; EACCES: no permission).
function readPem(name, env) {
  const p = env[name];
  if (!p) return undefined;
  try { return fs.readFileSync(p); } catch (e) {
    throw new Error(`${name}=${p} cannot be read (${e.code || e.message}).`);
  }
}

// env[name] as a number above 0, or dflt when unset. Throws on anything else.
// Fractions are accepted (LOG_BATCH is then rounded down by the caller).
function positive(env, name, dflt) {
  const raw = env[name];
  if (raw === undefined || raw === '') return dflt;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number, not "${raw}".`);
  return n;
}

// RFC 5424 HOSTNAME: printable US-ASCII, no spaces, at most 255.
function syslogHostname(name) {
  const clean = String(name || '').replace(/[^\x21-\x7e]/g, '').slice(0, 255);
  return clean || '-';
}

// "a=1,b=2" -> { a: '1', b: '2' }. Throws if a part has no name before '='.
function parseHeaders(raw) {
  const headers = {};
  if (!raw) return headers;
  for (const part of raw.split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) throw new Error('LOG_OTLP_HEADERS is a comma-separated list of name=value pairs.');
    headers[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return headers;
}

/**
 * Read and check the settings. env: the variables (process.env by default;
 * tests pass their own). Returns the shipper's config:
 *   common fields  tls, hostname, shipRequests, heartbeatMs, batch, pollMs
 *   kind 'syslog'  + host, port, facility (a number), describe
 *   kind 'otlp'    + url, headers, describe
 * `describe` is the destination as shown on the admin page and in the audit
 * log, with any user name, password or query string removed.
 */
function load(env = process.env) {
  const dest = (env.LOG_DESTINATION || '').trim();
  if (!dest) {
    throw new Error('LOG_DESTINATION is not set: nothing to send to. Set it to syslog+tls://host:port '
      + 'or https://host:port/v1/logs (docs/INSTALL.md, "Send the audit trail to your log server").');
  }
  let url;
  try { url = new URL(dest); } catch { throw new Error(`LOG_DESTINATION "${dest}" is not a URL.`); }

  const tls = {
    ca: readPem('LOG_TLS_CA', env),
    cert: readPem('LOG_TLS_CERT', env),
    key: readPem('LOG_TLS_KEY', env),
    servername: env.LOG_TLS_SERVERNAME || undefined,
  };
  if (!!tls.cert !== !!tls.key) throw new Error('LOG_TLS_CERT and LOG_TLS_KEY go together: set both or neither.');

  const common = {
    tls,
    hostname: syslogHostname(env.LOG_HOSTNAME || env.CIRKS_DOMAIN || os.hostname()),
    shipRequests: !/^(0|false|no|off)$/i.test(env.LOG_SHIP_REQUESTS || 'true'),
    heartbeatMs: positive(env, 'LOG_HEARTBEAT_MIN', 5) * 60_000,
    batch: Math.floor(positive(env, 'LOG_BATCH', 200)),
    pollMs: positive(env, 'LOG_POLL_MS', 1000),
    dbLog: /^(0|false|no|off)$/i.test(env.LOG_SHIP_DB_AUDIT || 'true')
      ? null
      : { dir: env.LOG_DB_AUDIT_DIR || '/var/log/cirks-db' },
  };

  if (url.protocol === 'syslog+tls:') {
    const facilityName = (env.LOG_SYSLOG_FACILITY || 'local0').toLowerCase();
    if (!(facilityName in FACILITIES)) {
      throw new Error(`LOG_SYSLOG_FACILITY "${facilityName}" is not a syslog facility (${Object.keys(FACILITIES).join(', ')}).`);
    }
    if (!url.hostname) throw new Error('LOG_DESTINATION syslog+tls:// needs a host.');
    const port = Number(url.port || 6514);
    return {
      ...common, kind: 'syslog', host: url.hostname, port,
      facility: FACILITIES[facilityName],
      describe: `syslog+tls://${url.hostname}:${port}`,
    };
  }
  if (url.protocol === 'https:') {
    // Never write credentials into the description: it is stored and shown.
    const shown = new URL(url.toString()); shown.username = ''; shown.password = ''; shown.search = '';
    return {
      ...common, kind: 'otlp', url: url.toString(),
      headers: parseHeaders(env.LOG_OTLP_HEADERS),
      describe: shown.toString(),
    };
  }
  throw new Error(`LOG_DESTINATION "${url.protocol}//…" is not supported. Use syslog+tls:// or https:// — `
    + 'the copy is never sent in plain text.');
}

module.exports = { load, syslogHostname, parseHeaders, FACILITIES };
