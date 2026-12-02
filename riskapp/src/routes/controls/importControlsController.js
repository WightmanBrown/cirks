'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// POST /controls/import — load control objectives from a CSV/TSV file.
//
// Guard: controls.import (default role: admin only), in index.js.
// Reads controls (to skip existing titles and references); inserts controls
// rows in one statement. No audit_log row is written and the insert is not
// under withActor.
//
// The parser and the upload handler are also exported and reused by
// routes/standards for its own CSV imports, so changes to parseCSV or
// multerUpload affect those routes too.

const multer = require('multer');
const { query } = require('../../db/pool');

// ── Multer setup ──────────────────────────────────────────────────────────────

// Keeps the upload in memory (no file is written to disk), at most 5 MB, from
// the multipart form field named "file". The extension check is on the file
// name only; the content is not inspected.
const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (!/\.(csv|tsv|txt)$/i.test(file.originalname)) {
      return cb(Object.assign(
        new Error('Only .csv, .tsv or .txt files are accepted.'),
        { status: 400 }
      ));
    }
    cb(null, true);
  },
}).single('file');

// ── Normalisation maps ────────────────────────────────────────────────────────

// The file's control_type column (any case) → the database control_type.
// NIST CSF function names are accepted and mapped to the nearest type.
// framework_function is carried in the map but never read anywhere.
const TYPE_MAP = {
  identify:   { control_type: 'preventive', framework_function: 'Identify' },
  protect:    { control_type: 'preventive', framework_function: 'Protect'  },
  detect:     { control_type: 'detective',  framework_function: 'Detect'   },
  respond:    { control_type: 'corrective', framework_function: 'Respond'  },
  recover:    { control_type: 'corrective', framework_function: 'Recover'  },
  preventive: { control_type: 'preventive', framework_function: null       },
  detective:  { control_type: 'detective',  framework_function: null       },
  corrective: { control_type: 'corrective', framework_function: null       },
  deterrent:  { control_type: 'deterrent',  framework_function: null       },
};

// ── CSV / TSV parser ──────────────────────────────────────────────────────────

// Tab-separated if the header line has at least as many tabs as commas.
function detectSeparator(firstLine) {
  const tabs   = (firstLine.match(/\t/g)  || []).length;
  const commas = (firstLine.match(/,/g)   || []).length;
  return tabs >= commas ? '\t' : ',';
}

// Splits one row into trimmed fields. Handles double-quoted fields with the
// separator inside them, and "" as an escaped quote.
function parseLine(line, sep) {
  const fields = [];
  let current = '';
  let inQuote = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuote && line[i + 1] === '"') { current += '"'; i++; }
      else inQuote = !inQuote;
    } else if (ch === sep && !inQuote) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

// Splits the file into rows on newlines that are not inside quotes, so a quoted
// field may span lines. Quotes are kept in each row for parseLine to handle.
// Blank lines are dropped.
function splitCSVRows(text) {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows = [];
  let current = '';
  let inQuote = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '"') {
      if (inQuote && normalized[i + 1] === '"') { current += '""'; i++; }
      else { inQuote = !inQuote; current += ch; }
    } else if (ch === '\n' && !inQuote) {
      if (current.trim().length > 0) rows.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) rows.push(current);
  return rows;
}

// Returns { headers, rows: [{ lineNumber, fields }], sep }. Headers are
// lower-cased with spaces turned into underscores ("Control Type" becomes
// control_type). lineNumber counts rows, with the header as 1, for error
// messages; after a blank line or a field spanning lines it no longer matches
// the line number in the file.
function parseCSV(text) {
  const rows = splitCSVRows(text);
  if (rows.length === 0) return { headers: [], rows: [] };

  const sep     = detectSeparator(rows[0]);
  const headers = parseLine(rows[0], sep).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const dataRows = rows.slice(1).map((row, i) => ({
    lineNumber: i + 2,
    fields: parseLine(row, sep),
  }));

  return { headers, rows: dataRows, sep };
}

// ── Row transformer ───────────────────────────────────────────────────────────

// Turns one row into the values to insert, or { lineNumber, errors } listing
// what is wrong with it. `get` reads a column by header name ('' if absent).
function transformRow(headers, fields, lineNumber) {
  const get = (name) => {
    const idx = headers.indexOf(name);
    return idx >= 0 ? (fields[idx] || '').trim() : '';
  };

  const rawType      = get('control_type');
  const title        = get('title');
  const description  = get('description');
  // Optional (v123): the objective's own reference. Blank = none.
  const reference    = get('reference_code') || null;

  const errors = [];

  if (!title) errors.push('Missing required field: title');
  if (reference && reference.length > 100) errors.push('reference_code must be 100 characters or fewer');

  const typeEntry = TYPE_MAP[rawType.toLowerCase()];
  if (!typeEntry) errors.push(`Unknown control_type: "${rawType}"`);

  if (errors.length) return { lineNumber, errors };

  return {
    lineNumber,
    title,
    description:  description || null,
    control_type: typeEntry.control_type,
    reference_code: reference,
    errors: [],
  };
}

// ── Controller ────────────────────────────────────────────────────────────────

// Request: multipart/form-data with the file in field "file". Required columns:
// control_type, title, description; optional: reference_code. Other columns
// are ignored.
// Responses:
//   201 { imported, skipped, errors } — skipped = valid rows not inserted because
//       an objective with that title already exists; errors = [{ row, message }]
//       for rows that were rejected
//   400 no file, wrong extension, over 5 MB, a required column missing, or no data rows
//   422 { imported: 0, skipped: 0, errors, message } — no row was valid
async function importControls(req, res, next) {
  // Run multer inline so we can return proper JSON errors on failure.
  try {
    await new Promise((resolve, reject) => {
      multerUpload(req, res, (err) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large. Maximum 5 MB.' });
    }
    return res.status(err.status || 400).json({ error: err.message });
  }

  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded. Send the CSV as a form field named "file".' });
  }

  const text = req.file.buffer.toString('utf-8');
  const { headers, rows } = parseCSV(text);

  // Native-control import. Standard reference catalogues + mappings have their own
  // import endpoints (routes/standards). framework/framework_ref columns, if present,
  // are ignored here.
  // An is_baseline column (retired in v185; where an objective applies is the
  // SoA's decision) is accepted and ignored, so older files still load.
  const REQUIRED_HEADERS = ['control_type', 'title', 'description'];
  const missingHeaders = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
  if (missingHeaders.length) {
    return res.status(400).json({
      error: `Missing required column(s): ${missingHeaders.join(', ')}.`,
    });
  }

  if (rows.length === 0) {
    return res.status(400).json({ error: 'File contains no data rows.' });
  }

  // Transform and validate each row.
  const valid  = [];
  const errors = [];

  for (const { lineNumber, fields } of rows) {
    const result = transformRow(headers, fields, lineNumber);
    if (result.errors.length) {
      errors.push({ row: lineNumber, message: result.errors.join('; ') });
    } else {
      valid.push(result);
    }
  }

  // A reference must identify one objective (uq_controls_reference_code, v123).
  // A clash — within the file, or with an objective already in the library — is
  // reported for that row and the row skipped, rather than failing the batch.
  const withRef = valid.filter(r => r.reference_code);
  if (withRef.length) {
    const taken = await query(
      `SELECT lower(btrim(reference_code)) AS ref FROM controls
        WHERE lower(btrim(reference_code)) = ANY($1::text[])`,
      [withRef.map(r => r.reference_code.toLowerCase())]
    );
    const inDb = new Set(taken.rows.map(r => r.ref));
    const seen = new Set();
    const kept = [];
    for (const row of valid) {
      const key = row.reference_code?.toLowerCase();
      if (key && inDb.has(key)) {
        errors.push({ row: row.lineNumber, message: `reference_code "${row.reference_code}" is already used by another control objective` });
      } else if (key && seen.has(key)) {
        errors.push({ row: row.lineNumber, message: `reference_code "${row.reference_code}" appears more than once in this file` });
      } else {
        if (key) seen.add(key);
        kept.push(row);
      }
    }
    valid.splice(0, valid.length, ...kept);
  }

  if (valid.length === 0) {
    return res.status(422).json({
      imported: 0, skipped: 0, errors,
      message: 'No valid rows found. See errors for details.',
    });
  }

  // Batch insert native controls. Dedup by title (case-insensitive) against existing
  // rows so re-running the import is idempotent; no framework unique key any more.
  // One multi-row INSERT: each row takes five parameters, so row 0 uses
  // $1..$5, row 1 uses $6..$10, and so on.
  const params       = [];
  const placeholders = valid.map((row, i) => {
    const base = i * 5;
    params.push(row.title, row.description, row.control_type, req.user.id, row.reference_code);
    return `($${base+1},$${base+2},$${base+3},$${base+4},$${base+5})`;
  });

  try {
    // The NOT EXISTS sees only objectives that existed before this statement, so
    // two rows in the same file with the same title are BOTH inserted.
    const result = await query(
      `INSERT INTO controls (title, description, control_type, created_by, reference_code)
       SELECT v.title, v.description, v.control_type::control_type,
              v.created_by::uuid, NULLIF(btrim(v.reference_code), '')
       FROM (VALUES ${placeholders.join(',')}) AS v(title, description, control_type, created_by, reference_code)
       WHERE NOT EXISTS (SELECT 1 FROM controls c WHERE lower(c.title) = lower(v.title))
       RETURNING id`,
      params
    );

    const imported = result.rowCount;
    const skipped  = valid.length - imported;

    res.status(201).json({ imported, skipped, errors });
  } catch (err) {
    next(err);
  }
}

module.exports = { importControls, parseCSV, multerUpload };
