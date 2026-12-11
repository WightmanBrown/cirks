'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The NCSC Cyber Assessment Framework 4.0 mapped onto the CIRKS control
// objectives (owner, 2026-11-27).
//
// cirks_caf_mapping_v1.csv: one row per CAF contributing outcome, naming the
// CIRKS objectives that deliver it. The CAF's own wording ships in
// ncsc_caf_reference.sql (Crown copyright, Open Government Licence v3.0).
// CAF outcome C2.a (threat hunting) is deliberately mapped to nothing: no CIRKS
// objective covers it, so it reads as a gap until an organisation adds one.
//
// Unlike the other standards' mappings, which load only with a new library,
// these load into ANY install whose library holds the CIRKS objectives, once:
// the first time the CAF has no mappings at all. An existing install gains the
// CAF on upgrade; after that the mappings are the organisation's, and a link it
// removes stays removed. Objectives an organisation has deleted are skipped.

const fs = require('fs');
const path = require('path');
const { parse } = require('../csv');
const { readObjectives } = require('./cirksObjectives');

const SOURCE = path.join(__dirname, 'cirks_caf_mapping_v1.csv');
const OUTCOME = /^[A-D][1-6]\.[a-f]$/;

// Every row checked against the shipped objectives and the CAF's 41 outcomes
// before anything is written. `outcomes` is the CAF's reference list.
function readCafMapping(outcomes) {
  const shipped = new Set(readObjectives().map((o) => o.ref));
  const problems = [];
  const seen = new Set();
  const rows = parse(fs.readFileSync(SOURCE, 'utf8')).records.map((r, i) => {
    const outcome = r['CAF outcome'].trim();
    const objectives = r['CIRKS objectives'].split(',').map((t) => t.trim()).filter(Boolean);
    const at = `row ${i + 2} (${outcome || 'no outcome'})`;
    if (!OUTCOME.test(outcome)) problems.push(`${at}: not a CAF contributing outcome reference`);
    else if (outcomes && !outcomes.includes(outcome)) problems.push(`${at}: outcome ${outcome} is not in the CAF`);
    if (seen.has(outcome)) problems.push(`${at}: the outcome appears twice`);
    for (const ref of objectives) if (!shipped.has(ref)) problems.push(`${at}: ${ref} is not a CIRKS objective`);
    seen.add(outcome);
    return { outcome, objectives };
  });
  if (outcomes) for (const o of outcomes) if (!seen.has(o)) problems.push(`outcome ${o} has no row`);
  if (problems.length) throw new Error(`cirks_caf_mapping_v1.csv cannot be loaded:\n  ${problems.join('\n  ')}`);
  return rows;
}

// Returns { mappings } when it loaded, or null when the CAF already had mappings
// or the library holds none of the CIRKS objectives. `client` is the caller's
// connection; the load is one transaction.
async function loadCafMappings(client) {
  const { rows: [std] } = await client.query(`SELECT id FROM standards WHERE code = 'ncsc_caf'`);
  if (!std) throw new Error('standard ncsc_caf is not registered (migration 0200)');
  const { rows: refs } = await client.query(
    'SELECT ref_code FROM standard_controls WHERE standard_id = $1', [std.id]);
  if (!refs.length) throw new Error('the CAF outcomes are not loaded (ncsc_caf_reference.sql runs first)');
  const mapping = readCafMapping(refs.map((r) => r.ref_code));

  const { rows: [{ n: existing }] } = await client.query(
    `SELECT count(*)::int AS n FROM control_mappings cm
       JOIN standard_controls sc ON sc.id = cm.standard_control_id WHERE sc.standard_id = $1`, [std.id]);
  if (existing) return null;

  await client.query('BEGIN');
  try {
    let mappings = 0;
    for (const { outcome, objectives } of mapping) {
      if (!objectives.length) continue;
      const r = await client.query(
        `INSERT INTO control_mappings (control_id, standard_control_id, coverage)
         SELECT c.id, sc.id, 'full'
           FROM controls c, standard_controls sc
          WHERE c.reference_code = ANY($1::text[]) AND sc.standard_id = $2 AND sc.ref_code = $3
         ON CONFLICT DO NOTHING`, [objectives, std.id, outcome]);
      mappings += r.rowCount;
    }
    if (!mappings) { await client.query('ROLLBACK'); return null; }
    await client.query('COMMIT');
    return { mappings };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

module.exports = { loadCafMappings, readCafMapping };
