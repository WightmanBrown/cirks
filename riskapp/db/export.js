#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// CIRKS data export: the whole register as spreadsheets, one file per dataset,
// in the form db/import.js loads into a fresh, empty installation.
//
//   node db/export.js <dir>   [--format csv|tsv] [--only a,b,…]   files into <dir>
//   node db/export.js --zip   [--format csv|tsv] [--only a,b,…] > export.zip
//   node db/export.js --list                                       dataset names
//
// On an installation (docs/INSTALL.md), from the host:
//
//   docker compose run --rm -T tools node riskapp/db/export.js --zip > cirks-export.zip
//
// This is run on the host, not served (hardening H-18): the tools container
// connects as the database owner from the compose configuration, which the
// running application does not hold (H-01). There is deliberately no web route.
//
// Passwords and authenticator secrets are never exported. Each export is
// written to the audit log. Connection resolves like src/db/pool.js.
//
// Reads: every table named in db/exportDatasets.js. Writes: the files (or the
// zip on stdout) and one audit_log row per run. Messages go to stderr, so
// they never end up inside the zip. Exit status 1 with "[export] <message>".
// --zip refuses to write to a terminal: forgetting `> file.zip` (or -T on
// docker compose exec, which gives the command a terminal) is the usual cause.
// Each dataset is read by its own query, not in one snapshot, so an export
// taken while people are editing can be slightly inconsistent between files.
// main(), parseArgs() and chooseDatasets() are exported for db.export.test.js.

require('dotenv').config();
const fs   = require('fs');
const path = require('path');
const { pool, query } = require('../src/db/pool');
const { DATASETS, renderDataset } = require('./exportDatasets');

// The help text, also appended to argument errors.
function usage() {
  return [
    'Usage:',
    '  node db/export.js <dir>  [--format csv|tsv] [--only a,b,...]   write one file per dataset into <dir>',
    '  node db/export.js --zip  [--format csv|tsv] [--only a,b,...]   write a .zip to standard output',
    '  node db/export.js --list                                       list the datasets',
    '',
    'On an installation, from the host:',
    '  docker compose run --rm -T tools node riskapp/db/export.js --zip > cirks-export.zip',
  ].join('\n');
}

// Read the command line into { format, only, zip, list, dir, help }. Throws
// on an unknown --option, a second directory or a format other than csv/tsv.
function parseArgs(argv) {
  const out = { format: 'csv', only: null, zip: false, list: false, dir: null, help: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--format') out.format = String(argv[++i] || '').toLowerCase();
    else if (a === '--only') out.only = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--zip') out.zip = true;
    else if (a === '--list') out.list = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}\n\n${usage()}`);
    else if (out.dir) throw new Error(`One directory only (got ${out.dir} and ${a})`);
    else out.dir = a;
  }
  if (!['csv', 'tsv'].includes(out.format)) throw new Error('--format must be csv or tsv');
  return out;
}

/**
 * Which datasets, in the exporter's catalogue order (db/exportDatasets.js).
 * That is NOT the order db/import.js loads them in; import.js has its own
 * order and reads the files by name, so the order here does not matter.
 * only: the --only list, or null for every dataset. Throws on an unknown name.
 */
function chooseDatasets(only) {
  if (!only) return DATASETS.map((d) => d.slug);
  const known = new Set(DATASETS.map((d) => d.slug));
  const unknown = only.filter((s) => !known.has(s));
  if (unknown.length) throw new Error(`Unknown dataset(s): ${unknown.join(', ')}. See --list.`);
  return DATASETS.map((d) => d.slug).filter((s) => only.includes(s));
}

// Write <dir>/<slug>.<format> for each dataset. Refuses a directory that
// already has anything in it, so an earlier export is never overwritten.
async function writeDir(dir, slugs, format) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) {
    throw new Error(`${dir} is not empty: export into a new or empty directory, so no file is overwritten.`);
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const slug of slugs) {
    fs.writeFileSync(path.join(dir, `${slug}.${format}`), await renderDataset(slug, format));
  }
}

// Stream a zip of the datasets to `out` (stdout in normal use). archiver is
// loaded here, not at the top, so the directory form works without it.
// zlib level 6 is the usual speed/size balance.
async function writeZip(out, slugs, format) {
  const archiver = require('archiver');
  const archive = archiver('zip', { zlib: { level: 6 } });
  // Wait for the archive to end, not for `out` to finish: process.stdout never
  // emits 'finish', and waiting on it let the process exit before the audit row
  // was written.
  const done = new Promise((resolve, reject) => {
    archive.on('end', resolve);
    archive.on('error', reject);
  });
  archive.pipe(out);
  for (const slug of slugs) {
    archive.append(await renderDataset(slug, format), { name: `${slug}.${format}` });
  }
  await archive.finalize();
  await done;
}

// Record the export in audit_log: which datasets, the format and where they
// went. Written AFTER the files, so a failed export leaves no audit row and a
// failure here (exit 1) means the data was written but not recorded.
async function audit(slugs, format, where) {
  await query(
    `INSERT INTO audit_log (action, entity_type, entity_label, changes, human_narrative)
     VALUES ('export', 'data_export', $1, $2, $3)`,
    [`${slugs.length} datasets`,
     JSON.stringify({ datasets: slugs, format, destination: where, tool: 'db/export.js' }),
     `Data exported on the host with db/export.js: ${slugs.length} dataset(s) as ${format.toUpperCase()}, ${where}.`],
  );
}

// argv and stdout can be replaced by a test.
async function main(argv = process.argv, stdout = process.stdout) {
  const args = parseArgs(argv);
  if (args.help) { console.log(usage()); return; }
  if (args.list) { console.log(DATASETS.map((d) => d.slug).join('\n')); return; }
  // Exactly one of a directory and --zip (both, or neither, is an error).
  if (args.zip === Boolean(args.dir)) throw new Error(`Give a directory or --zip (one of them).\n\n${usage()}`);
  if (args.zip && stdout.isTTY) {
    throw new Error('--zip writes the archive to standard output: redirect it to a file, e.g. > cirks-export.zip (with docker compose run, add -T).');
  }

  const slugs = chooseDatasets(args.only);
  if (args.zip) await writeZip(stdout, slugs, args.format);
  else await writeDir(args.dir, slugs, args.format);
  await audit(slugs, args.format, args.zip ? 'as a zip on standard output' : `into ${args.dir}`);
  process.stderr.write(`[export] ${slugs.length} dataset(s) written${args.zip ? '' : ` to ${args.dir}`}.\n`);
}

module.exports = { main, parseArgs, chooseDatasets };

if (require.main === module) {
  main()
    .catch((err) => { process.stderr.write(`[export] ${err.message}\n`); process.exitCode = 1; })
    .finally(() => pool.end());
}
