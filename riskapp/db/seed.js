#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// CIRKS production reference-data seed.
//
//   node db/seed.js
//
// Idempotent. Populates the reference data a fresh (migrated) database needs to
// be a working install — the schema-only baseline carries NO data:
//   * org_config       — the singleton config row (org_name from ORG_NAME env)
//   * capabilities      — the capability catalogue (app-defined; additive upsert)
//   * standards         — the four SoA-lens registry rows
//   * role_permissions  — the canonical role→capability grants, derived from the
//                         single source of truth src/auth/capabilityDefaults.js.
//                         Seeded ONLY when the table is empty, so a later admin
//                         RBAC edit is never clobbered on restart.
//   * NIST CSF 2.0      — the reporting set's requirements (every boot)
//   * CIRKS objectives  — the shipped library, with ISO 27001, CIS v8.1 and NIST
//                         CSF mapped onto it (only when no objectives exist yet).
//
// Deliberately seeds NO users — create the first admin with db/create-admin.js.
// Connection resolves like src/db/pool.js (DATABASE_URL or DB_*).
//
// WHO RUNS IT, AND WHEN
//   * docker/entrypoint.sh runs it on EVERY start of the `migrate` container,
//     straight after `migrate.js up`. So whatever this file inserts comes back on
//     every restart — deleting seeded rows (e.g. a capability) by migration alone
//     is undone here; see CLAUDE.md "Retiring a capability takes FOUR files".
//   * CI's migration-upgrade-path job runs it twice (before and after the
//     branch's migrations) and the story check runs it once.
//   * By hand: `npm run seed` from riskapp/.
//
// WHAT IT READS: db/seed/*.sql, db/seed/cirks_objectives_v1.csv and starter/
// (through the two loaders), src/auth/capabilityDefaults.js.
// ENV: ORG_NAME (default "My Organisation") — used only when the org_config row
// is first created; changing it later has no effect here.
//
// FAILURE: any error prints "[seed] ERROR: <message>" and exits 1, which stops
// the entrypoint (set -e), so the app does not start. The steps are NOT one
// transaction: steps that finished before the error stay done, and the next run
// repeats the rest (each step is written to be safe to repeat).

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../src/db/pool');
const capabilityDefaults = require('../src/auth/capabilityDefaults');
const { loadCirksObjectives } = require('./seed/cirksObjectives');
const { loadCafMappings } = require('./seed/cafMappings');
const { loadStarterThreats } = require('./seed/starterLibrary');

const SEED_DIR = path.join(__dirname, 'seed');
// Reads one file from db/seed/ as text.
const readSql = (f) => fs.readFileSync(path.join(SEED_DIR, f), 'utf8');

// Runs a `SELECT count(*) n …` query and returns the number. The query must
// name its column `n`.
async function count(client, sql) {
  const { rows } = await client.query(sql);
  return parseInt(rows[0].n, 10);
}

// Runs every seeding step in order on one connection. Each step logs one
// "[seed] …" line saying what it did or why it left things alone.
async function main() {
  const client = await pool.connect();
  try {
    // ── org_config singleton ────────────────────────────────────────────────
    // org_config is meant to hold one row, whose primary key `id` is the
    // boolean TRUE (a boolean key; the baseline has no CHECK forcing TRUE, so
    // a row with id FALSE is possible but nothing writes one). RETURNING 1 gives rowCount 1
    // only if the row was actually inserted, which picks the log message.
    const orgName = process.env.ORG_NAME || 'My Organisation';
    const org = await client.query(
      `INSERT INTO org_config (id, org_name) VALUES (true, $1)
       ON CONFLICT (id) DO NOTHING RETURNING 1`, [orgName]);
    console.log(org.rowCount
      ? `[seed] org_config singleton created (org_name="${orgName}").`
      : '[seed] org_config already present — left untouched.');

    // ── capability catalogue (app-defined; safe additive upsert) ─────────────
    // Strictly "insert if missing" (ON CONFLICT (key) DO NOTHING), not an
    // upsert: a capability already in the table keeps its old description, so
    // reworded descriptions need an UPDATE in a migration.
    await client.query(readSql('capabilities.sql'));
    console.log(`[seed] capabilities catalogue ensured (${await count(client,
      'SELECT count(*) n FROM capabilities')} caps).`);

    // ── standards registry ───────────────────────────────────────────────────
    // Insert-if-missing by `code`, as above.
    await client.query(readSql('standards.sql'));
    console.log(`[seed] standards registry ensured (${await count(client,
      'SELECT count(*) n FROM standards')} standards).`);

    // ── role_permissions — canonical grants, only when empty ─────────────────
    // Builds one multi-row INSERT with numbered placeholders: ($1,$2,$3),
    // ($4,$5,$6), … — one triple (role, capability, scope) per grant in
    // capabilityDefaults ({ role: [{ key, scope? }, …] }). A grant with no scope
    // gets 'all_depts'.
    // Because this runs only on an EMPTY table, a migration that adds a grant to
    // an existing install must INSERT it itself (guarded so it does nothing on a
    // fresh database, where this step will add it).
    const rpCount = await count(client, 'SELECT count(*) n FROM role_permissions');
    if (rpCount === 0) {
      const values = [];
      const params = [];
      let i = 1;  // next placeholder number
      for (const role of Object.keys(capabilityDefaults)) {
        for (const g of capabilityDefaults[role]) {
          values.push(`($${i++}, $${i++}, $${i++})`);
          params.push(role, g.key, g.scope || 'all_depts');
        }
      }
      await client.query(
        `INSERT INTO role_permissions (role, capability_key, scope)
         VALUES ${values.join(', ')}
         ON CONFLICT (role, capability_key) DO NOTHING`, params);
      console.log(`[seed] role_permissions seeded from capabilityDefaults (${values.length} grants).`);
    } else {
      console.log(`[seed] role_permissions already populated (${rpCount} rows) — left untouched (admin-editable).`);
    }

    // ── IS1 Business Impact Level reference catalogue ────────────────────────
    // Read-only reference behind the impact-table editor's "Adopt example text"
    // picker. Unconditional and idempotent, unlike the NIST load below: this is
    // reference material an organisation copies FROM, not content it owns, so a
    // populated `impact_tables` is no reason to withhold it. Empty on every
    // install built from the v88 baseline until now — see the file header.
    await client.query(readSql('is1_bil_reference.sql'));
    console.log(`[seed] IS1 BIL reference ensured (${await count(client,
      'SELECT count(*) n FROM bil_reference_levels')} level descriptors across ${await count(client,
      'SELECT count(*) n FROM bil_subcategories')} sub-categories).`);

    // ── NIST CSF 2.0, a reporting set: its requirements, on every boot ───────
    // The file carries its own BEGIN/COMMIT, so it loads all or nothing.
    await client.query(readSql('nist_csf_reference.sql'));
    console.log(`[seed] NIST CSF 2.0 reference ensured (${await count(client,
      `SELECT count(*) n FROM standard_controls sc JOIN standards s ON s.id = sc.standard_id WHERE s.code = 'nist_csf'`)} requirements).`);

    // ── NCSC CAF 4.0, a reporting set: its outcomes, on every boot (v200) ────
    await client.query(readSql('ncsc_caf_reference.sql'));
    console.log(`[seed] NCSC CAF 4.0 reference ensured (${await count(client,
      `SELECT count(*) n FROM standard_controls sc JOIN standards s ON s.id = sc.standard_id WHERE s.code = 'ncsc_caf'`)} contributing outcomes).`);

    // ── The CIRKS control objectives (only when no objectives exist) ─────────
    // The library CIRKS ships since v1.1, with ISO 27001, CIS v8.1 and NIST CSF
    // mapped onto it (db/seed/cirksObjectives.js). An install whose library is
    // already there, NIST or its own, is never touched.
    // The objectives load in their own transaction, but the supplier sets and
    // starter threats below are separate steps: if one of THOSE fails, the next
    // run sees objectives present and skips all three (see the bug list in the
    // commenting PR). Rebuild the database if a fresh install fails here.
    const controlCount = await count(client, 'SELECT count(*) n FROM controls');
    if (controlCount === 0) {
      console.log('[seed] loading the CIRKS control objectives…');
      const loaded = await loadCirksObjectives(client);
      console.log(`[seed] CIRKS control objectives loaded (${loaded.objectives} objectives, ${loaded.mappings} mappings to ISO 27001, CIS v8.1 and NIST CSF).`);
      // The supplier control sets (v143, CIRKS objectives since v163) need the
      // library, so a fresh install seeds them here. Only alongside the library
      // load, never on every boot: an objective an organisation removed from a
      // set must stay removed.
      const { rows } = await client.query('SELECT seed_supplier_type_objectives() AS n');
      console.log(`[seed] supplier control sets seeded (${rows[0].n} objectives).`);
      // The starter threats and their links to the objectives (db/seed/
      // starterLibrary.js), on the same terms: a new installation only.
      const threats = await loadStarterThreats(client);
      console.log(threats
        ? `[seed] starter threats loaded (${threats.threats} threats, ${threats.links} links to control objectives).`
        : '[seed] threats already present — starter threats not loaded.');
    } else {
      console.log(`[seed] control objectives already present (${controlCount}) — library left untouched.`);
    }

    // ── The CAF mapped onto the CIRKS objectives: once, on any install ──────
    // Loads the first time the CAF has no mappings and the library holds the
    // CIRKS objectives, so an existing install gains the CAF on upgrade; after
    // that the mappings are the organisation's (db/seed/cafMappings.js).
    const caf = await loadCafMappings(client);
    console.log(caf
      ? `[seed] NCSC CAF mapped onto the CIRKS objectives (${caf.mappings} mappings).`
      : '[seed] NCSC CAF mappings already present, or no CIRKS objectives to map — left untouched.');

    console.log('[seed] done.');
  } finally {
    client.release();
  }
}

main()
  .catch((err) => { console.error(`[seed] ERROR: ${err.message}`); process.exitCode = 1; })
  .finally(() => pool.end().catch(() => {}));
