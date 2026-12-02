'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * What the log shipper sends (H-21). Each record is one row of audit_log or
 * api_request_log, as the database holds it, wrapped with where it came from:
 *
 *   { "cirks": "audit" | "request", "seq": 123, "table": "audit_log", "row": { …every column… } }
 *
 * the database's own audit log (H-06): a line of the server log, as the
 * database wrote it (pgaudit's lines, sign-in failures, refused statements,
 * the server starting and stopping):
 *
 *   { "cirks": "db", "id": "3f9c…:81234", "file": "postgresql-Fri.json", "offset": 81234, "row": { …the line… } }
 *
 * and, every few minutes, a heartbeat, so the receiver can alert on silence:
 *
 *   { "cirks": "heartbeat", "queued": 0, "delivered_total": 4512, "db_log_behind_bytes": 0, … }
 *
 * Delivery is at least once. `seq` (the queue's number) and `id` (the log
 * file's first-line hash and the line's place in it) let a receiver that sees
 * one twice drop the second.
 */

// Exports toRecord, heartbeat, severity, syslogFrame and otlpBody. Used by
// shipper.js (records) and transports.js (wire formats). Pure functions: no
// database, no network.

// log_outbox.source (the table a row came from) -> the `cirks` kind word.
const KIND = { audit_log: 'audit', api_request_log: 'request' };

// Syslog severities (RFC 5424): 4 warning, 5 notice, 6 informational.
// The syslog severity of one record: audit rows 5 (notice); request rows 4
// (warning) for a server error, 5 for refused (401/403/429), else 6; heartbeat 6.
function severity(rec) {
  if (rec.cirks === 'audit') return 5;
  if (rec.cirks === 'db') {
    const code = String(rec.row && rec.row.state_code || '');
    if (code.startsWith('28') || code === '42501') return 4;
    if (rec.row && typeof rec.row.message === 'string' && rec.row.message.startsWith('AUDIT: ')) return 5;
    return 6;
  }
  if (rec.cirks === 'request') {
    const s = Number(rec.row && rec.row.status_code);
    if (s >= 500) return 4;
    if (s === 401 || s === 403 || s === 429) return 5;
  }
  return 6;
}

// One log_outbox row -> the record sent. payload is the source row as JSON,
// copied by the trigger when the row was written.
function toRecord(outboxRow) {
  return {
    cirks: KIND[outboxRow.source],
    seq: Number(outboxRow.seq),
    table: outboxRow.source,
    written_at: new Date(outboxRow.written_at).toISOString(),
    row: outboxRow.payload,
  };
}

// jsonlog writes "2026-11-27 17:37:42.495 UTC"; the image sets log_timezone=UTC.
function pgTime(ts) {
  const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d(?:\.\d+)?) (UTC|GMT)$/.exec(String(ts || ''));
  const t = m ? Date.parse(`${m[1]}T${m[2]}Z`) : Date.parse(ts);
  return new Date(Number.isFinite(t) ? t : Date.now()).toISOString();
}

function toDbRecord(line, { file, head, offset }) {
  return {
    cirks: 'db',
    id: `${String(head || '').slice(0, 16) || '-'}:${offset}`,
    file,
    offset,
    written_at: pgTime(line.timestamp),
    row: line,
  };
}

// state: the queue and database-log figures shipper.beat() reads from the database.
function heartbeat(state) {
  const beat = {
    cirks: 'heartbeat',
    written_at: new Date().toISOString(),
    queued: Number(state.queued || 0),
    delivered_total: Number(state.delivered_total || 0),
  };
  if (state.db_log_status) {
    beat.db_log = state.db_log_status;
    beat.db_log_behind_bytes = Number(state.db_log_behind_bytes || 0);
    beat.db_log_delivered_total = Number(state.db_log_delivered_total || 0);
  }
  return beat;
}

// RFC 5424: <PRI>VERSION TIMESTAMP HOSTNAME APP-NAME PROCID MSGID SD MSG,
// framed for TLS by octet counting (RFC 5425 §4.3): "LEN SP MSG".
// PRI = facility x 8 + severity, as RFC 5424 defines it; APP-NAME is "cirks",
// MSGID the kind, PROCID and structured data "-" (none); MSG the record as JSON.
// The length prefix is in BYTES, which is why Buffer.byteLength, not .length.
function syslogFrame(rec, { facility, hostname }) {
  const pri = facility * 8 + severity(rec);
  const msg = `<${pri}>1 ${rec.written_at} ${hostname} cirks - ${rec.cirks} - ${JSON.stringify(rec)}`;
  return `${Buffer.byteLength(msg, 'utf8')} ${msg}`;
}

// OpenTelemetry severity numbers: INFO 9, INFO2 10, WARN 13.
const OTEL_SEVERITY = { 4: [13, 'WARN'], 5: [10, 'INFO2'], 6: [9, 'INFO'] };

// The OTLP/HTTP JSON body for a batch: one resource (this CIRKS), one scope,
// one logRecord per record with the record's JSON as its body.
function otlpBody(recs, { hostname }) {
  const str = (v) => ({ stringValue: String(v) });
  return {
    resourceLogs: [{
      resource: { attributes: [
        { key: 'service.name', value: str('cirks') },
        { key: 'host.name', value: str(hostname) },
      ] },
      scopeLogs: [{
        scope: { name: 'cirks.audit-trail' },
        logRecords: recs.map((rec) => {
          const [num, text] = OTEL_SEVERITY[severity(rec)];
          const attributes = [{ key: 'cirks.kind', value: str(rec.cirks) }];
          if (rec.seq !== undefined) attributes.push({ key: 'cirks.seq', value: { intValue: String(rec.seq) } });
          if (rec.table) attributes.push({ key: 'cirks.table', value: str(rec.table) });
          if (rec.id) attributes.push({ key: 'cirks.id', value: str(rec.id) });
          return {
            // OTLP wants nanoseconds since 1970 as a string; Date.parse gives
            // milliseconds, and BigInt avoids losing digits past 2^53.
            timeUnixNano: String(BigInt(Date.parse(rec.written_at)) * 1_000_000n),
            severityNumber: num,
            severityText: text,
            body: str(JSON.stringify(rec)),
            attributes,
          };
        }),
      }],
    }],
  };
}

module.exports = { toRecord, toDbRecord, pgTime, heartbeat, severity, syslogFrame, otlpBody };
