'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * The two ways out (H-21). Each has send(records) — resolves when delivered as
 * far as the protocol can say, rejects otherwise — and close().
 *
 * Syslog over TLS has no acknowledgement (RFC 5425): "delivered" means written
 * to an open, verified TLS connection. A connection the receiver has closed is
 * noticed and reopened before the next write. OTLP over HTTPS is acknowledged:
 * delivered means the collector answered 2xx and rejected nothing.
 */

const tls = require('tls');
const https = require('https');
const { syslogFrame, otlpBody } = require('./format');

//
// Exports transportFor(cfg) (used by index.js) and the two classes (tests).
// The error messages here are what "[log-shipper] not delivered ..." prints.

// How long to wait for a connection, a write or an HTTP answer.
const TIMEOUT_MS = 15_000;

// Node TLS options from cfg.tls. Certificate checking is Node's default
// (rejectUnauthorized true): a destination whose certificate is not trusted,
// or does not match the host name, is refused with an error such as
// "self-signed certificate" or "Hostname/IP does not match certificate's altnames".
function tlsOptions(cfg) {
  const o = { minVersion: 'TLSv1.2' };
  for (const k of ['ca', 'cert', 'key', 'servername']) if (cfg.tls[k]) o[k] = cfg.tls[k];
  return o;
}

// A connection error a person can read. When a name resolves to several
// addresses (localhost is ::1 and 127.0.0.1 on many machines), Node tries each
// and, if all fail, reports an AggregateError whose own message is EMPTY: the
// admin page then said only "AggregateError". This puts each address's reason
// in the message instead, e.g. "connect ECONNREFUSED ::1:6514; connect
// ECONNREFUSED 127.0.0.1:6514", and keeps the first code (ECONNREFUSED).
function readable(err) {
  if (!err || err.message || !Array.isArray(err.errors) || err.errors.length === 0) return err;
  const out = new Error(err.errors.map((e) => (e && e.message) || String(e)).join('; '));
  out.code = err.errors[0] && err.errors[0].code;
  return out;
}

class SyslogTls {
  constructor(cfg) { this.cfg = cfg; this.socket = null; }

  // Open and verify a TLS connection; resolves to the socket.
  connect() {
    return new Promise((resolve, reject) => {
      const s = tls.connect({ host: this.cfg.host, port: this.cfg.port, ...tlsOptions(this.cfg) });
      const fail = (err) => { s.destroy(); reject(readable(err)); };
      s.setTimeout(TIMEOUT_MS, () => fail(new Error(`no answer from ${this.cfg.describe} in ${TIMEOUT_MS / 1000} s`)));
      s.once('error', fail);
      s.once('secureConnect', () => {
        s.setTimeout(0);
        s.removeListener('error', fail);
        // From here on, any trouble just means "reconnect before the next write".
        const drop = () => { if (this.socket === s) this.socket = null; s.destroy(); };
        s.on('error', drop); s.on('end', drop); s.on('close', drop);
        s.on('data', () => {});   // a receiver may say things; nothing to do with them
        resolve(s);
      });
    });
  }

  // Write every record, framed, in one write. Resolves when Node has handed the
  // bytes to the operating system: they may still be lost if the connection
  // breaks before the receiver reads them (syslog has no acknowledgement).
  async send(recs) {
    if (!this.socket || this.socket.destroyed) this.socket = await this.connect();
    const s = this.socket;
    const payload = recs.map((r) => syslogFrame(r, this.cfg)).join('');
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => { s.destroy(); reject(new Error(`writing to ${this.cfg.describe} took over ${TIMEOUT_MS / 1000} s`)); }, TIMEOUT_MS);
      s.write(payload, 'utf8', (err) => {
        clearTimeout(t);
        if (err) { s.destroy(); reject(readable(err)); } else resolve();
      });
    });
  }

  close() { if (this.socket) this.socket.end(); this.socket = null; }
}

class OtlpHttps {
  constructor(cfg) {
    this.cfg = cfg;
    this.agent = new https.Agent({ keepAlive: true, ...tlsOptions(cfg) });
  }

  // POST the batch; resolves on a 2xx answer that rejects no records.
  // Errors: "<url> answered 4xx/5xx: <first 200 characters of the answer>",
  // "<url> rejected N of M records: ...", "no answer from <url> in 15 s",
  // or a network error from Node (ECONNREFUSED, ENOTFOUND, certificate errors).
  send(recs) {
    const body = Buffer.from(JSON.stringify(otlpBody(recs, this.cfg)));
    return new Promise((resolve, reject) => {
      const req = https.request(this.cfg.url, {
        method: 'POST', agent: this.agent, timeout: TIMEOUT_MS,
        headers: { ...this.cfg.headers, 'content-type': 'application/json', 'content-length': body.length },
      }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { if (text.length < 4096) text += c; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`${this.cfg.describe} answered ${res.statusCode}${text ? `: ${text.slice(0, 200)}` : ''}`));
          }
          let partial;
          try { partial = text ? JSON.parse(text).partialSuccess : undefined; } catch { partial = undefined; }
          const rejected = Number(partial && partial.rejectedLogRecords) || 0;
          if (rejected > 0) {
            return reject(new Error(`${this.cfg.describe} rejected ${rejected} of ${recs.length} records`
              + `${partial.errorMessage ? `: ${partial.errorMessage}` : ''}`));
          }
          resolve();
        });
      });
      req.on('timeout', () => req.destroy(new Error(`no answer from ${this.cfg.describe} in ${TIMEOUT_MS / 1000} s`)));
      req.on('error', (err) => reject(readable(err)));
      req.end(body);
    });
  }

  close() { this.agent.destroy(); }
}

function transportFor(cfg) {
  return cfg.kind === 'syslog' ? new SyslogTls(cfg) : new OtlpHttps(cfg);
}

module.exports = { transportFor, SyslogTls, OtlpHttps, readable };
