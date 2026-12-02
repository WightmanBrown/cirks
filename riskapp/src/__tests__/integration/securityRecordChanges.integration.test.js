'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// v193: settle_system_security() recalculates the whole register only when a
// table it reads has changed since it last ran, or the date has. Each such table
// carries statement triggers that note a change in security_record_changes.
//
// The first test is the guard: it finds every table the recalculation reads FROM
// THE CATALOGUE (the functions' bodies, the views they name and the views those
// read) and fails if one has no triggers. A table missed there would mean a save
// that should change a system's security record silently does not.

const { pool, query } = require('./helpers');

const NOT_READ = ['audit_log'];                    // written by the recalculation, never read
const BOOKKEEPING = ['security_record_changes', 'security_record_settled'];

async function tablesTheRecalculationReads() {
  const { rows } = await query(`
    WITH RECURSIVE
    fns(oid) AS (
      SELECT 'settle_system_security_now(uuid)'::regprocedure::oid
      UNION
      SELECT p2.oid FROM fns JOIN pg_proc p1 ON p1.oid = fns.oid
        JOIN pg_proc p2 ON p2.pronamespace = 'public'::regnamespace
         AND p1.prosrc ~* ('\\m' || p2.proname || '\\s*\\(')
    ),
    rels(oid) AS (
      SELECT c.oid FROM fns JOIN pg_proc p ON p.oid = fns.oid
        JOIN pg_class c ON c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','v','m')
         AND p.prosrc ~* ('\\m' || c.relname || '\\M')
      UNION
      SELECT d.refobjid FROM rels JOIN pg_rewrite rw ON rw.ev_class = rels.oid
        JOIN pg_depend d ON d.objid = rw.oid AND d.classid = 'pg_rewrite'::regclass
         AND d.refclassid = 'pg_class'::regclass AND d.refobjid <> rels.oid
    )
    SELECT DISTINCT c.relname FROM rels JOIN pg_class c ON c.oid = rels.oid
     WHERE c.relkind = 'r' ORDER BY 1`);
  return rows.map((r) => r.relname).filter((t) => !NOT_READ.includes(t) && !BOOKKEEPING.includes(t));
}

async function notes() {
  return (await query('SELECT table_name FROM security_record_changes ORDER BY id')).rows.map((r) => r.table_name);
}

describe('the security record is recalculated only when something it reads changed (v193)', () => {
  it('every table the recalculation reads notes its changes', async () => {
    const tables = await tablesTheRecalculationReads();
    expect(tables.length).toBeGreaterThan(10);   // the walk found the recalculation at all
    const { rows } = await query(`
      SELECT c.relname, array_agg(t.tgname::text ORDER BY t.tgname) AS triggers
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE t.tgfoid IN ('fn_security_record_input_changed'::regproc, 'fn_security_record_input_truncated'::regproc)
       GROUP BY c.relname`);
    const have = new Map(rows.map((r) => [r.relname, r.triggers]));
    const missing = tables.filter((t) => (have.get(t) || []).length !== 4);
    // A table here needs trg_<table>_sec_ins / _upd / _del / _trunc, as migration 0193 creates them.
    expect(missing).toEqual([]);
  });

  it('the check stands in front of the recalculation, which keeps its own name', async () => {
    const { rows: [{ src }] } = await query(
      `SELECT prosrc AS src FROM pg_proc WHERE oid = 'settle_system_security(uuid)'::regprocedure`);
    // To change what the recalculation does, replace settle_system_security_now.
    expect(src).toMatch(/settle_system_security_now\s*\(/);
    expect(src).toMatch(/security_record_changes/);
  });

  it('after a recalculation nothing is noted, and the next one has nothing to do', async () => {
    await query('SELECT settle_system_security()');
    expect(await notes()).toEqual([]);
    const { rows: [s] } = await query('SELECT settled_on = CURRENT_DATE AS today FROM security_record_settled');
    expect(s.today).toBe(true);
    expect((await query('SELECT settle_system_security() AS n')).rows[0].n).toBe(0);
  });

  it('a write that changes a row it reads is noted, and the next recalculation clears it', async () => {
    await query('SELECT settle_system_security()');
    const { rows: [sys] } = await query('SELECT id FROM systems ORDER BY name LIMIT 1');
    await query('UPDATE systems SET name = name WHERE id = $1', [sys.id]);
    expect(await notes()).toEqual(['systems']);
    await query('SELECT settle_system_security()');
    expect(await notes()).toEqual([]);
  });

  it('a statement that changes no row is not a change', async () => {
    await query('SELECT settle_system_security()');
    await query('UPDATE systems SET name = name WHERE FALSE');
    await query(`DELETE FROM system_controls WHERE system_id = '00000000-0000-0000-0000-000000000000'`);
    expect(await notes()).toEqual([]);
  });

  it('a write to a table it does not read is not a change', async () => {
    await query('SELECT settle_system_security()');
    await query(`UPDATE threats SET description = description WHERE id = (SELECT id FROM threats ORDER BY name LIMIT 1)`);
    expect(await notes()).toEqual([]);
  });

  it('a new day recalculates once, even with nothing noted', async () => {
    await query('SELECT settle_system_security()');
    await query(`UPDATE security_record_settled SET settled_on = CURRENT_DATE - 1`);
    await query('SELECT settle_system_security()');
    const { rows: [s] } = await query('SELECT settled_on = CURRENT_DATE AS today FROM security_record_settled');
    expect(s.today).toBe(true);
  });

  it('a recalculation for one system always runs and leaves the notes for the whole-register one', async () => {
    const { rows: [sys] } = await query('SELECT id FROM systems ORDER BY name LIMIT 1');
    await query('UPDATE systems SET name = name WHERE id = $1', [sys.id]);
    const { rows: [r] } = await query('SELECT settle_system_security($1) AS n', [sys.id]);
    expect(Number.isInteger(r.n)).toBe(true);
    expect(await notes()).toEqual(['systems']);
    await query('SELECT settle_system_security()');
  });

  it('the recalculation\'s own writes are not noted', async () => {
    // While cirks.settling is on — as it is only inside settle_system_security —
    // a write to a table it reads is not noted: the recalculation does not
    // trigger itself.
    await query('SELECT settle_system_security()');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('cirks.settling', 'on', true)`);
      await client.query('UPDATE systems SET name = name WHERE id = (SELECT id FROM systems ORDER BY name LIMIT 1)');
      await client.query('COMMIT');
    } finally { client.release(); }
    expect(await notes()).toEqual([]);
  });
});
