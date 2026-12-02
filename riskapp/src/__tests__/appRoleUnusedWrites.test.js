'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Guard for H-16's "writes the app never makes" (db/grant-app-role.sql, the
// block between the `>>> unused writes` and `<<< unused writes` markers).
//
// That block takes back, from the app's database role, every kind of write
// (INSERT, UPDATE, DELETE) a survey found the app never makes. If someone later
// adds code that makes one of those writes, it would pass every mocked test and
// then fail in production with "permission denied for table …". This test reads
// the block, scans the app's own code for writes, and fails when the code
// writes something the block withholds, naming the table, the kind of write and
// the file. The fix is a deliberate choice: take the table (or that one kind of
// write) out of the block in the same change, and say why in its comment.
//
// What the scan sees: SQL written out in the code, e.g. `INSERT INTO risks`,
// `UPDATE systems SET`, `DELETE FROM users`, and `INSERT … ON CONFLICT … DO
// UPDATE` (which needs UPDATE as well as INSERT). It cannot see a table name
// built at run time (routes/architecture builds a few); the real database check
// is appRoleUnusedWrites in the integration suite, which also reads the database
// functions that run with the app's rights (triggers among them) for the same.
//
// Not scanned: src/logShipper, which runs as its own role (db/grant-log-shipper.sql),
// never as the app's, and the tests themselves.

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..');
const GRANTS = path.join(__dirname, '..', '..', 'db', 'grant-app-role.sql');

/** The withheld writes, from the marked block: Map table → Set of 'INSERT' | 'UPDATE' | 'DELETE'. */
function withheld() {
  const sql = fs.readFileSync(GRANTS, 'utf8');
  const start = sql.indexOf('-- >>> unused writes');
  const end = sql.indexOf('-- <<< unused writes');
  if (start < 0 || end < start) throw new Error('grant-app-role.sql has lost its "unused writes" markers');
  // Drop comment lines, then read each "REVOKE <kinds> ON <tables> FROM …;".
  const body = sql.slice(start, end).split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  const map = new Map();
  for (const m of body.matchAll(/REVOKE\s+([A-Z, ]+?)\s+ON\s+([\s\S]+?)\s+FROM\s+:"approle"\s*;/g)) {
    const kinds = m[1].split(',').map((k) => k.trim());
    for (const table of m[2].split(',').map((t) => t.trim()).filter(Boolean)) {
      if (!map.has(table)) map.set(table, new Set());
      kinds.forEach((k) => map.get(table).add(k));
    }
  }
  return map;
}

/** Every .js file under src, except tests and the log shipper. */
function sourceFiles(dir = SRC, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '__tests__' || e.name === 'logShipper' || e.name === 'node_modules') continue;
      sourceFiles(p, out);
    } else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** The writes written out in one file's SQL: [{ table, kind }]. */
function writesIn(text) {
  const found = [];
  const re = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi;
  for (const m of text.matchAll(re)) {
    const kind = m[1].split(/\s+/)[0].toUpperCase();
    const table = m[2].toLowerCase();
    // "UPDATE x" counts only when followed by SET (not "FOR UPDATE", "DO UPDATE").
    if (kind === 'UPDATE' && !/^\s*(?:public\.)?"?[a-z_][a-z0-9_]*"?\s+(?:AS\s+)?(?:\w+\s+)?SET\b/i.test(text.slice(m.index + 6, m.index + 200))) continue;
    found.push({ table, kind });
    if (kind === 'INSERT') {
      // An upsert in the same SQL text also updates.
      const rest = text.slice(m.index, m.index + 2500);
      const close = rest.indexOf('`', 1);
      if (/ON\s+CONFLICT[^`]*DO\s+UPDATE/i.test(close > 0 ? rest.slice(0, close) : rest)) found.push({ table, kind: 'UPDATE' });
    }
  }
  return found;
}

describe('db/grant-app-role.sql withholds only writes the app never makes (H-16)', () => {
  const map = withheld();

  test('the block withholds something (the markers and the REVOKE lines are readable)', () => {
    expect(map.size).toBeGreaterThan(50);
    expect([...map.get('risks')]).toEqual(['DELETE']);
    expect(map.get('capabilities')).toEqual(new Set(['INSERT', 'UPDATE', 'DELETE']));
  });

  test('no code in riskapp/src makes a write the block withholds', () => {
    const clashes = [];
    for (const file of sourceFiles()) {
      for (const { table, kind } of writesIn(fs.readFileSync(file, 'utf8'))) {
        if (map.get(table) && map.get(table).has(kind)) clashes.push(`${kind} on ${table} in ${path.relative(SRC, file)}`);
      }
    }
    // A clash means: this code would be refused in production. Either change the
    // code, or take the write out of the "unused writes" block on purpose.
    expect(clashes).toEqual([]);
  });

  test('the scan itself sees the shapes it is meant to (so a pass means something)', () => {
    const w = writesIn('INSERT INTO risks (a) VALUES (1) ON CONFLICT (a) DO UPDATE SET a = 1; UPDATE systems s SET x = 1; '
      + 'DELETE FROM users WHERE id = 1; SELECT 1 FROM controls FOR UPDATE');
    expect(w).toEqual([{ table: 'risks', kind: 'INSERT' }, { table: 'risks', kind: 'UPDATE' },
      { table: 'systems', kind: 'UPDATE' }, { table: 'users', kind: 'DELETE' }]);
  });
});
