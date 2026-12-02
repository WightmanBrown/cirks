'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * The database's own audit log, sent on by the log shipper (H-06, v194).
 *
 * The database (docker/db) writes its server log as JSON lines, one file per
 * weekday in the `pglog` volume, each overwritten a week later. pgaudit writes
 * a line there for every statement of every account but the app and the
 * shipper (their schema and role changes only). This reads the files in the
 * order they were written and sends on the lines that matter (wanted()), with
 * the same promise as the audit trail: what has not been delivered is not
 * passed over, and a destination that is down is retried.
 *
 * Where it has got to is kept in the log_shipping row (db_log_file,
 * db_log_offset, db_log_head) and moved only once a batch is delivered, so
 * delivery is at least once: each record carries an `id` (the file's first-line
 * hash and the line's offset) by which a receiver can drop a repeat.
 *
 * A file is known by its name and the hash of its first line. When the hash
 * changes the file has been overwritten, a week on, while the shipper was not
 * reading: it then starts again from the oldest file kept. Up to a week's
 * outage is caught up; beyond that the overwritten days are gone, which the
 * receiver sees as a gap and the heartbeat's missing beats already showed.
 *
 *   turnDbLog(db, transport, cfg)   send one batch; resolves to the number sent
 */

const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { toDbRecord } = require('./format');

const FILE_RE = /^postgresql-[A-Za-z]+\.json$/;
const CHUNK = 1 << 20;            // bytes read at a time
const MAX_BYTES_PER_TURN = 8 << 20;
const MAX_LINE = 16 << 20;        // a longer line is reported, not sent
const HEAD_BYTES = 64 << 10;

/** The lines worth sending: pgaudit, sign-in failures, refusals, the server itself. */
function wanted(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (typeof rec.message === 'string' && rec.message.startsWith('AUDIT: ')) return true;
  const code = String(rec.state_code || '');
  if (code.startsWith('28')) return true;   // invalid authorization: wrong password, no such role
  if (code === '42501') return true;        // insufficient privilege: a statement refused
  // The postmaster: starting, stopping, a reload, a setting changed. A restart
  // is how pgaudit would be taken out of shared_preload_libraries.
  return rec.backend_type === 'postmaster';
}

/** The log files, oldest first; null when the directory is not there. */
async function listFiles(dir) {
  let names;
  try { names = await fsp.readdir(dir); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  const files = [];
  for (const name of names) {
    if (!FILE_RE.test(name)) continue;
    try {
      const st = await fsp.stat(path.join(dir, name));
      if (st.isFile()) files.push({ name, size: st.size, mtimeMs: st.mtimeMs });
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return files.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
}

async function readAt(file, offset, length) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, offset);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** Hash of the first line ('' while the file has none). Stable: the file only grows. */
async function headOf(file) {
  let buf;
  try { buf = await readAt(file, 0, HEAD_BYTES); } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
  const nl = buf.indexOf(0x0a);
  if (nl < 0 && buf.length < HEAD_BYTES) return '';
  return crypto.createHash('sha256').update(nl < 0 ? buf : buf.subarray(0, nl)).digest('hex');
}

async function sizeOf(file) {
  try { return (await fsp.stat(file)).size; } catch (e) {
    if (e.code === 'ENOENT') return 0;
    throw e;
  }
}

const nextAfter = (files, cur) => files.find((f) => f.mtimeMs > cur.mtimeMs && f.name !== cur.name) || null;

async function setStatus(db, status) {
  await db.query(
    'UPDATE log_shipping SET db_log_status = $1 WHERE db_log_status IS DISTINCT FROM $1', [status]);
}

/** Where to start: the saved place if the file is still the same file, else the oldest file kept. */
async function resume(dir, files, saved) {
  const cur = saved.db_log_file && files.find((f) => f.name === saved.db_log_file);
  const offset = Number(saved.db_log_offset || 0);
  if (cur && cur.size >= offset) {
    const head = await headOf(path.join(dir, cur.name));
    if (!saved.db_log_head || !head || head === saved.db_log_head) return { cur, offset, restarted: false };
  }
  return { cur: files[0], offset: 0, restarted: Boolean(saved.db_log_file) };
}

let reported = null;
function say(what, msg) {
  if (reported === what) return;
  reported = what;
  console.log(`[log-shipper] ${msg}`);
}

async function turnDbLog(db, transport, cfg) {
  if (!cfg.dbLog) return 0;
  const dir = cfg.dbLog.dir;
  const files = await listFiles(dir);
  if (!files || !files.length) {
    say('no_log', `no database log in ${dir}: the database's own audit log (H-06) is not being sent. `
      + 'The database image in docker/db writes it there.');
    await setStatus(db, 'no_log');
    return 0;
  }
  say('reading', `sending the database's own audit log from ${dir}.`);

  const { rows: [saved] } = await db.query(
    'SELECT db_log_file, db_log_offset, db_log_head FROM log_shipping');
  let { cur, offset: pos, restarted } = await resume(dir, files, saved);
  if (restarted) {
    console.error(`[log-shipper] the database log ${saved.db_log_file} was overwritten before it was all `
      + `sent (more than a week behind?); starting again from ${cur.name}.`);
  }

  const records = [];
  let head = await headOf(path.join(dir, cur.name));
  let read = 0;
  while (records.length < cfg.batch && read < MAX_BYTES_PER_TURN) {
    const file = path.join(dir, cur.name);
    const size = await sizeOf(file);
    if (pos >= size) {
      const next = nextAfter(files, cur);
      if (!next) break;
      // Postgres writes nothing more to a file once it has opened the next one,
      // and `next` was listed before this second look: if nothing has arrived
      // since, this file is finished.
      if (await sizeOf(file) > pos) continue;
      cur = next; pos = 0;
      head = await headOf(path.join(dir, cur.name));
      continue;
    }
    const buf = await readAt(file, pos, Math.min(CHUNK, size - pos));
    if (!buf.length) break;
    const end = buf.lastIndexOf(0x0a);
    if (end < 0) {
      if (buf.length < CHUNK) break;          // a line still being written
      const skipped = await skipLongLine(file, pos);
      if (skipped === null) break;            // its end is not written yet
      records.push(toDbRecord({ message: `(a database log line of ${skipped} bytes, too long to send)` },
        { file: cur.name, head, offset: pos }));
      pos += skipped; read += skipped;
      continue;
    }
    let start = 0;
    while (start <= end && records.length < cfg.batch) {
      const nl = buf.indexOf(0x0a, start);
      const line = buf.subarray(start, nl).toString('utf8').trim();
      if (line) {
        let rec;
        try { rec = JSON.parse(line); } catch {
          rec = { message: `(a database log line that is not JSON: ${line.slice(0, 200)})`, backend_type: 'postmaster' };
        }
        if (wanted(rec)) records.push(toDbRecord(rec, { file: cur.name, head, offset: pos + start }));
      }
      start = nl + 1;
    }
    pos += start; read += start;
  }

  if (records.length) {
    try {
      await transport.send(records);
    } catch (e) {
      // Not delivered: the place stays where it was, so what is behind is
      // counted from there, and keeps growing until it gets through.
      const { cur: at, offset } = await resume(dir, files, saved);
      await db.query(
        `UPDATE log_shipping SET last_error = $1, last_error_at = now(), last_attempt_at = now(),
                db_log_behind_bytes = $2`,
        [String(e && e.message || e).slice(0, 500), await behindFrom(dir, files, at, offset)]);
      throw e;
    }
  }

  const behind = await behindFrom(dir, files, cur, pos);
  await db.query(
    `UPDATE log_shipping SET db_log_status = 'reading', db_log_file = $1, db_log_offset = $2, db_log_head = $3,
            db_log_behind_bytes = $4, db_log_delivered_total = db_log_delivered_total + $5,
            db_log_last_delivered_at = CASE WHEN $5 > 0 THEN now() ELSE db_log_last_delivered_at END,
            last_attempt_at = CASE WHEN $5 > 0 THEN now() ELSE last_attempt_at END,
            last_delivered_at = CASE WHEN $5 > 0 THEN now() ELSE last_delivered_at END`,
    [cur.name, pos, head || null, behind, records.length]);
  return records.length;
}

/** Bytes not yet read: the rest of this file and every file written after it. */
async function behindFrom(dir, files, cur, pos) {
  let behind = (await sizeOf(path.join(dir, cur.name))) - pos;
  for (let f = nextAfter(files, cur); f; f = nextAfter(files, f)) behind += f.size;
  return Math.max(0, behind);
}

/** The length of a line longer than CHUNK starting at pos (with its newline), or null if unfinished. */
async function skipLongLine(file, pos) {
  for (let at = pos + CHUNK; at - pos < MAX_LINE;) {
    const buf = await readAt(file, at, CHUNK);
    if (!buf.length) return null;
    const nl = buf.indexOf(0x0a);
    if (nl >= 0) return at + nl + 1 - pos;
    at += buf.length;
  }
  // Longer than MAX_LINE: pass over what was read; the rest is read as a fresh line.
  return MAX_LINE;
}

module.exports = { turnDbLog, wanted, listFiles, headOf, FILE_RE, _resetReported: () => { reported = null; } };
