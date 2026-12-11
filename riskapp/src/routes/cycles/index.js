'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Review cycles (v197): the period a Security Working Group meeting reviews,
// usually a quarter. Until v197 nothing in CIRKS made one: only the Misty
// Isles builder wrote them with SQL, so a real organisation could never open
// its first cycle, the admin's setup checklist never reached 6 of 6, and the
// SIRO never had a cycle to approve.
//
// A cycle's life, and what moves it on:
//   draft         created here (POST /cycles)
//   active        opened here (POST /cycles/:id/open); the trigger
//                 trg_cycle_create_sap then creates its security action plan
//   under_review  issuing the meeting's minutes (routes/meetings)
//   completed     the SIRO approves it (governance, approve_review_cycle())
// Only one cycle is active at a time: the next quarter is opened once the
// last one has gone to review.
//
// Routes:
//   GET   /cycles            every cycle, newest first     any signed-in user
//   POST  /cycles            create a draft                cycles.manage
//   PATCH /cycles/:id        name, description, dates      cycles.manage
//   POST  /cycles/:id/open   draft → active                cycles.manage
//
// cycles.manage: CISO, meeting secretary and admin by default (migration 0197).
// Tables: review_cycles (written), working_group_meetings and users (read);
// security_action_plans is written by the trigger on opening. Every write runs
// inside withActor and writes its own audit_log row (entity_type
// 'review_cycle'). Not department-scoped: a cycle is organisation-wide.
// There is no delete (the app's role has none on review_cycles): a draft made
// by mistake is renamed and used, or left as a draft.

const { Router }   = require('express');
const { z }        = require('zod');
const authenticate = require('../../middleware/authenticate');
const { requireCapability } = require('../../auth/permissions');
const uuidParam    = require('../../middleware/uuidParam');
const validate     = require('../../middleware/validate');
const { query, withActor } = require('../../db/pool');

const router = Router();
router.use(authenticate);
for (const [name, guard] of uuidParam('id')) router.param(name, guard);

const canManage = requireCapability('cycles.manage');

// The shapes of the two bodies (H-07). Whether a field is required, and the
// date rules, are checked in the routes so their wording is our own.
const cycleBody = z.object({
  name:        z.string().max(255).optional(),
  description: z.string().max(2000).nullable().optional(),
  start_date:  z.string().max(10).optional(),
  end_date:    z.string().max(10).nullable().optional(),
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// True when s is a real calendar date written YYYY-MM-DD (2026-02-30 is not).
function isDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Check the dates of a cycle as they will be after the change. Returns an
// error sentence, or null when they are fine. end may be null (open-ended).
function dateProblem(start, end) {
  if (!isDate(start)) return 'The start date must be a date (YYYY-MM-DD).';
  if (end != null && !isDate(end)) return 'The end date must be a date (YYYY-MM-DD).';
  if (end != null && end < start) return 'The end date cannot be before the start date.';
  return null;
}

// The columns every reply carries for a cycle, with who made it and the
// meetings linked to it. `r` is review_cycles.
const CYCLE_COLUMNS = `
  r.id, r.name, r.description, r.status,
  to_char(r.start_date, 'YYYY-MM-DD') AS start_date,
  to_char(r.end_date,   'YYYY-MM-DD') AS end_date,
  r.created_at, r.approved_at,
  cu.full_name AS created_by_name,
  au.full_name AS approved_by_name,
  (SELECT count(*)::int FROM working_group_meetings m WHERE m.linked_cycle_id = r.id) AS meeting_count,
  (SELECT to_char(max(m.meeting_date), 'YYYY-MM-DD') FROM working_group_meetings m WHERE m.linked_cycle_id = r.id) AS last_meeting_date`;
const CYCLE_FROM = `
  FROM review_cycles r
  LEFT JOIN users cu ON cu.id = r.created_by
  LEFT JOIN users au ON au.id = r.approved_by`;

// One cycle in the reply shape, read through db (the transaction's client).
async function readCycle(db, id) {
  const { rows } = await db.query(`SELECT ${CYCLE_COLUMNS} ${CYCLE_FROM} WHERE r.id = $1`, [id]);
  return rows[0] || null;
}

// Write one audit_log row about a cycle, inside the same transaction.
async function audit(db, userId, action, cycleId, label, narrative, extra = {}) {
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity_type, entity_id, entity_label, field_name, old_value, new_value, human_narrative)
     VALUES ($1, $2, 'review_cycle', $3, $4, $5, $6, $7, $8)`,
    [userId, action, cycleId, label, extra.field ?? null, extra.old ?? null, extra.new ?? null, narrative]
  );
}

// ── GET /cycles — every cycle, newest first ─────────────────────────────────────
// Returns { cycles: [...CYCLE_COLUMNS] }. Any signed-in user: a
// cycle's name and dates are not sensitive (the SWG summary shows them too).
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await query(`SELECT ${CYCLE_COLUMNS} ${CYCLE_FROM} ORDER BY r.start_date DESC, r.created_at DESC`);
    res.json({ cycles: rows });
  } catch (err) { next(err); }
});

// ── POST /cycles — create a draft ───────────────────────────────────────────────
// Body: { name, start_date, end_date?, description? }. Returns 201 { cycle }.
// 400 for a missing name or a bad date. The cycle starts as a draft: opening
// it is a separate, deliberate step.
router.post('/', canManage, validate({ body: cycleBody }), async (req, res, next) => {
  const name = (req.body.name || '').trim();
  const description = (req.body.description || '').trim() || null;
  const start = req.body.start_date;
  const end = req.body.end_date || null;
  if (!name) return res.status(400).json({ error: 'A review cycle needs a name.' });
  const bad = dateProblem(start, end);
  if (bad) return res.status(400).json({ error: bad });
  try {
    const cycle = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `INSERT INTO review_cycles (name, description, status, start_date, end_date, created_by)
         VALUES ($1, $2, 'draft', $3, $4, $5) RETURNING id`,
        [name, description, start, end, req.user.id]);
      await audit(db, req.user.id, 'create', rows[0].id, name,
        `Review cycle "${name}" created as a draft (${start} to ${end || 'no end date'})`);
      return readCycle(db, rows[0].id);
    });
    res.status(201).json({ cycle });
  } catch (err) { next(err); }
});

// ── PATCH /cycles/:id — name, description, dates ────────────────────────────────
// Body: any of { name, description, start_date, end_date }. Returns { cycle }.
// Only while the cycle is a draft or active: once it has gone to review its
// period is what the meeting reviewed, so 409. 404 when it does not exist.
// One audit row per field changed, with before and after.
router.patch('/:id', canManage, validate({ body: cycleBody }), async (req, res, next) => {
  try {
    const out = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `SELECT id, name, description, status, to_char(start_date, 'YYYY-MM-DD') AS start_date,
                to_char(end_date, 'YYYY-MM-DD') AS end_date
           FROM review_cycles WHERE id = $1 FOR UPDATE`, [req.params.id]);
      const was = rows[0];
      if (!was) return { status: 404, body: { error: 'Review cycle not found.' } };
      if (!['draft', 'active'].includes(was.status)) {
        return { status: 409, body: { error: `This cycle is ${was.status.replace('_', ' ')}: its name and dates can no longer be changed.` } };
      }
      const after = { ...was };
      if (req.body.name !== undefined) after.name = req.body.name.trim();
      if (req.body.description !== undefined) after.description = (req.body.description || '').trim() || null;
      if (req.body.start_date !== undefined) after.start_date = req.body.start_date;
      if (req.body.end_date !== undefined) after.end_date = req.body.end_date || null;
      if (!after.name) return { status: 400, body: { error: 'A review cycle needs a name.' } };
      const bad = dateProblem(after.start_date, after.end_date);
      if (bad) return { status: 400, body: { error: bad } };

      const changed = ['name', 'description', 'start_date', 'end_date'].filter((f) => (was[f] ?? null) !== (after[f] ?? null));
      if (changed.length) {
        await db.query(
          `UPDATE review_cycles SET name = $2, description = $3, start_date = $4, end_date = $5 WHERE id = $1`,
          [was.id, after.name, after.description, after.start_date, after.end_date]);
        for (const f of changed) {
          await audit(db, req.user.id, 'update', was.id, after.name,
            `Review cycle "${after.name}": ${f.replace('_', ' ')} changed`,
            { field: f, old: was[f], new: after[f] });
        }
      }
      return { status: 200, body: { cycle: await readCycle(db, was.id) } };
    });
    res.status(out.status).json(out.body);
  } catch (err) { next(err); }
});

// ── POST /cycles/:id/open — draft → active ──────────────────────────────────────
// Returns { cycle }. 404 when it does not exist; 409 when it is not a draft,
// or when another cycle is already active (named, so the person knows which
// one to take to review first). Opening fires trg_cycle_create_sap, which
// creates the cycle's security action plan. A transaction-scoped advisory lock
// stops two people opening two cycles at the same moment.
router.post('/:id/open', canManage, validate({ body: z.object({}) }), async (req, res, next) => {
  try {
    const out = await withActor(req.user.id, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtext('review_cycles.open'))`);
      const { rows } = await db.query(`SELECT id, name, status FROM review_cycles WHERE id = $1 FOR UPDATE`, [req.params.id]);
      const c = rows[0];
      if (!c) return { status: 404, body: { error: 'Review cycle not found.' } };
      if (c.status !== 'draft') {
        return { status: 409, body: { error: `Only a draft cycle can be opened; this one is ${c.status.replace('_', ' ')}.` } };
      }
      const other = await db.query(`SELECT name FROM review_cycles WHERE status = 'active' AND id <> $1 LIMIT 1`, [c.id]);
      if (other.rows.length) {
        return { status: 409, body: {
          error: `"${other.rows[0].name}" is still open. Its meeting's minutes move it to review; then this cycle can be opened.`,
          active_cycle: other.rows[0].name } };
      }
      await db.query(`UPDATE review_cycles SET status = 'active' WHERE id = $1`, [c.id]);
      await audit(db, req.user.id, 'update', c.id, c.name, `Review cycle "${c.name}" opened`,
        { field: 'status', old: 'draft', new: 'active' });
      return { status: 200, body: { cycle: await readCycle(db, c.id) } };
    });
    res.status(out.status).json(out.body);
  } catch (err) { next(err); }
});

module.exports = router;
