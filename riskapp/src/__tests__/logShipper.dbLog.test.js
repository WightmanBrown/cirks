'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The database's own audit log, read from the server log files and sent on by
// the log shipper (H-06, v194). Real files in a scratch directory; the
// log_shipping row is a stand-in that answers the shipper's three statements.
// Run against a real database and a real pgaudit log: docs/hardening-backlog.md, H-06.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { turnDbLog, wanted, _resetReported } = require('../logShipper/dbLog');
const { toDbRecord, pgTime, severity, heartbeat } = require('../logShipper/format');
const config = require('../logShipper/config');

function fakeDb() {
  const row = { db_log_status: null, db_log_file: null, db_log_offset: 0, db_log_head: null,
    db_log_behind_bytes: null, db_log_delivered_total: 0, last_error: null };
  return {
    row,
    async query(sql, p = []) {
      if (/^SELECT db_log_file/.test(sql)) return { rows: [{ ...row }] };
      if (/SET db_log_status = \$1/.test(sql)) { row.db_log_status = p[0]; return { rows: [] }; }
      if (/SET db_log_status = 'reading'/.test(sql)) {
        Object.assign(row, { db_log_status: 'reading', db_log_file: p[0], db_log_offset: p[1], db_log_head: p[2],
          db_log_behind_bytes: p[3] });
        row.db_log_delivered_total += p[4];
        return { rows: [] };
      }
      if (/SET last_error = \$1/.test(sql)) { row.last_error = p[0]; row.db_log_behind_bytes = p[1]; return { rows: [] }; }
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
}

function sink() {
  const sent = [];
  return { sent, fail: false, async send(recs) { if (this.fail) throw new Error('unreachable'); sent.push(...recs); } };
}

const line = (o) => `${JSON.stringify({ timestamp: '2026-11-27 17:37:42.495 UTC', backend_type: 'client backend', ...o })}\n`;
const audit = (stmt, user = 'cirks') => line({ user, error_severity: 'LOG', message: `AUDIT: SESSION,1,1,DDL,${stmt},,,${stmt},<not logged>` });
const noise = line({ backend_type: 'checkpointer', error_severity: 'LOG', message: 'checkpoint complete' });

let dir;
const cfg = (over = {}) => ({ batch: 200, dbLog: { dir }, ...over });
const file = (name) => path.join(dir, name);
function write(name, text, mtime) {
  fs.appendFileSync(file(name), text);
  if (mtime) fs.utimesSync(file(name), mtime, mtime);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cirks-dblog-'));
  _resetReported();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  jest.restoreAllMocks();
});

describe('which lines are sent', () => {
  test.each([
    [{ message: 'AUDIT: SESSION,1,1,ROLE,ALTER ROLE,,,ALTER ROLE x PASSWORD <REDACTED>,<not logged>' }, true],
    [{ error_severity: 'FATAL', state_code: '28P01', message: 'password authentication failed for user "cirks"' }, true],
    [{ error_severity: 'FATAL', state_code: '28000', message: 'role "x" does not exist' }, true],
    [{ error_severity: 'ERROR', state_code: '42501', message: 'permission denied for table audit_log' }, true],
    [{ backend_type: 'postmaster', message: 'database system is ready to accept connections' }, true],
    [{ backend_type: 'checkpointer', message: 'checkpoint complete' }, false],
    [{ error_severity: 'ERROR', state_code: '23505', message: 'duplicate key value violates unique constraint' }, false],
    [{ message: 'connection authorized: user=cirks_app' }, false],
  ])('%j → %s', (rec, yes) => { expect(wanted({ backend_type: 'client backend', ...rec })).toBe(yes); });
});

describe('reading the log', () => {
  test('sends the wanted lines, keeps its place, and sends nothing twice', async () => {
    write('postgresql-Fri.json', noise + audit('CREATE TABLE') + noise + audit('DROP TABLE'));
    const db = fakeDb(); const t = sink();
    expect(await turnDbLog(db, t, cfg())).toBe(2);
    expect(t.sent.map((r) => r.row.message)).toEqual([expect.stringContaining('CREATE TABLE'), expect.stringContaining('DROP TABLE')]);
    expect(t.sent[0]).toMatchObject({ cirks: 'db', file: 'postgresql-Fri.json', offset: noise.length,
      written_at: '2026-11-27T17:37:42.495Z' });
    expect(db.row).toMatchObject({ db_log_status: 'reading', db_log_file: 'postgresql-Fri.json',
      db_log_offset: fs.statSync(file('postgresql-Fri.json')).size, db_log_behind_bytes: 0, db_log_delivered_total: 2 });

    expect(await turnDbLog(db, t, cfg())).toBe(0);
    write('postgresql-Fri.json', audit('ALTER TABLE'));
    expect(await turnDbLog(db, t, cfg())).toBe(1);
    expect(t.sent).toHaveLength(3);
    expect(new Set(t.sent.map((r) => r.id)).size).toBe(3);
  });

  test('a line still being written waits for its end', async () => {
    const whole = audit('CREATE TABLE');
    write('postgresql-Fri.json', whole.slice(0, 30));
    const db = fakeDb(); const t = sink();
    expect(await turnDbLog(db, t, cfg())).toBe(0);
    expect(db.row.db_log_offset).toBe(0);
    write('postgresql-Fri.json', whole.slice(30));
    expect(await turnDbLog(db, t, cfg())).toBe(1);
  });

  test('moves on to the next day once a file is finished, oldest first', async () => {
    const day = 86_400;
    const now = Date.now() / 1000;
    write('postgresql-Thu.json', audit('ONE'), now - day);
    write('postgresql-Fri.json', audit('TWO'), now);
    const db = fakeDb(); const t = sink();
    expect(await turnDbLog(db, t, cfg())).toBe(2);
    expect(t.sent.map((r) => r.file)).toEqual(['postgresql-Thu.json', 'postgresql-Fri.json']);
    expect(db.row.db_log_file).toBe('postgresql-Fri.json');
  });

  test('a batch stops at the limit and the next turn carries on where it stopped', async () => {
    write('postgresql-Fri.json', audit('A') + audit('B') + audit('C'));
    const db = fakeDb(); const t = sink();
    expect(await turnDbLog(db, t, cfg({ batch: 2 }))).toBe(2);
    expect(db.row.db_log_behind_bytes).toBe(audit('C').length);
    expect(await turnDbLog(db, t, cfg({ batch: 2 }))).toBe(1);
    expect(t.sent.map((r) => r.row.message.split(',')[4])).toEqual(['A', 'B', 'C']);
  });

  test('nothing moves while the destination is down, and it is all sent when it is back', async () => {
    write('postgresql-Fri.json', audit('CREATE TABLE'));
    const db = fakeDb(); const t = sink();
    t.fail = true;
    await expect(turnDbLog(db, t, cfg())).rejects.toThrow('unreachable');
    expect(db.row.last_error).toBe('unreachable');
    expect(db.row.db_log_offset).toBe(0);
    expect(db.row.db_log_behind_bytes).toBe(audit('CREATE TABLE').length);
    t.fail = false;
    expect(await turnDbLog(db, t, cfg())).toBe(1);
  });

  test('a file overwritten a week on (new first line) is read again from the oldest file kept', async () => {
    write('postgresql-Fri.json', audit('LAST WEEK'));
    const db = fakeDb(); const t = sink();
    await turnDbLog(db, t, cfg());
    fs.writeFileSync(file('postgresql-Fri.json'), line({ timestamp: '2026-12-04 00:00:00.001 UTC', backend_type: 'postmaster', message: 'x' }) + audit('THIS WEEK'));
    expect(await turnDbLog(db, t, cfg())).toBe(2);
    expect(t.sent.map((r) => r.row.message)).toEqual([
      expect.stringContaining('LAST WEEK'), 'x', expect.stringContaining('THIS WEEK')]);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/overwritten before it was all sent/));
  });

  test('a line that is not JSON is still sent, saying so', async () => {
    write('postgresql-Fri.json', 'not json\n');
    const t = sink();
    expect(await turnDbLog(fakeDb(), t, cfg())).toBe(1);
    expect(t.sent[0].row.message).toMatch(/not JSON: not json/);
  });

  test('no database log: reported once, nothing sent', async () => {
    const db = fakeDb(); const t = sink();
    fs.rmSync(dir, { recursive: true });
    expect(await turnDbLog(db, t, cfg())).toBe(0);
    expect(await turnDbLog(db, t, cfg())).toBe(0);
    expect(db.row.db_log_status).toBe('no_log');
    expect(console.log).toHaveBeenCalledTimes(1);
  });

  test('switched off: never reads', async () => {
    write('postgresql-Fri.json', audit('CREATE TABLE'));
    const t = sink();
    expect(await turnDbLog(fakeDb(), t, cfg({ dbLog: null }))).toBe(0);
    expect(t.sent).toHaveLength(0);
  });
});

describe('formats and settings', () => {
  test('time, id and severity', () => {
    expect(pgTime('2026-11-27 17:37:42.495 UTC')).toBe('2026-11-27T17:37:42.495Z');
    const r = toDbRecord({ message: 'AUDIT: x' }, { file: 'f', head: 'abcdef0123456789ffff', offset: 7 });
    expect(r.id).toBe('abcdef0123456789:7');
    expect(severity(r)).toBe(5);
    expect(severity(toDbRecord({ state_code: '28P01' }, { file: 'f', head: '', offset: 0 }))).toBe(4);
    expect(severity(toDbRecord({ state_code: '42501' }, { file: 'f', head: '', offset: 0 }))).toBe(4);
    expect(severity(toDbRecord({ backend_type: 'postmaster', message: 'ready' }, { file: 'f', head: '', offset: 0 }))).toBe(6);
  });

  test('the heartbeat says how far behind the database log is', () => {
    expect(heartbeat({ queued: 0, delivered_total: 3, db_log_status: 'reading', db_log_behind_bytes: '120', db_log_delivered_total: '9' }))
      .toMatchObject({ db_log: 'reading', db_log_behind_bytes: 120, db_log_delivered_total: 9 });
    expect(heartbeat({ queued: 0, delivered_total: 3 })).not.toHaveProperty('db_log');
  });

  test('LOG_SHIP_DB_AUDIT and LOG_DB_AUDIT_DIR', () => {
    const base = { LOG_DESTINATION: 'syslog+tls://h' };
    expect(config.load(base).dbLog).toEqual({ dir: '/var/log/cirks-db' });
    expect(config.load({ ...base, LOG_DB_AUDIT_DIR: '/x' }).dbLog).toEqual({ dir: '/x' });
    expect(config.load({ ...base, LOG_SHIP_DB_AUDIT: 'false' }).dbLog).toBeNull();
  });
});
