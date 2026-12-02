'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Decision records cannot be rewritten by the app (H-16 step 3, v191).
 *
 * Applies the REAL db/grant-app-role.sql to riskapp_test for a role of this
 * test's own (never cirks_app: a role is cluster-wide), connects as it, and
 * checks against the seed's records — each test in a transaction rolled back,
 * so nothing it is allowed to do persists — that:
 *
 *  - an acceptance is never deleted, what was accepted never changes, it only
 *    moves forward, and a revoked one is final;
 *  - an accepted action keeps its acceptance stamp, never returns to proposed,
 *    gets no new items, its items keep their owner, comment and target, a
 *    completed item is final, and the baseline taken at acceptance is fixed;
 *  - issued minutes are sealed — meeting, agenda, attendees, attachments —
 *    except an attendee's last view of the pack;
 *  - the schema owner (migrations, the dataset builder, a repair) is not bound.
 */

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const { Client } = require('pg');
const { pool, USERS } = require('./helpers');

const ROLE = 'riskapp_test_freeze_app';
const PASSWORD = crypto.randomBytes(18).toString('hex');
const SCRIPT = path.join(__dirname, '..', '..', '..', 'db', 'grant-app-role.sql');

let app;
let canCreateRole = false;
let f = {};          // the seed's records

beforeAll(async () => {
  ({ rows: [{ ok: canCreateRole }] } = await pool.query(
    'SELECT rolsuper OR rolcreaterole AS ok FROM pg_roles WHERE rolname = current_user'));
  if (!canCreateRole && process.env.CI) throw new Error('CI must be able to run this suite: its database user cannot create roles');
  if (!canCreateRole) {
    console.warn(`[freeze] skipped: ${new URL(process.env.DATABASE_URL).username} cannot create roles`);
    return;
  }
  execFileSync('psql', [process.env.DATABASE_URL, '-q', '-v', `approle=${ROLE}`, '-v', `apppw=${PASSWORD}`, '-f', SCRIPT],
    { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = new URL(process.env.DATABASE_URL);
  url.username = ROLE; url.password = PASSWORD;
  app = new Client({ connectionString: url.toString() });
  await app.connect();

  const one = async (sql) => (await pool.query(sql)).rows[0];
  f.exception = await one(`SELECT id FROM exceptions WHERE status = 'active' LIMIT 1`);
  f.action = await one(`SELECT id FROM security_actions WHERE accepted_at IS NOT NULL AND status IN ('planned', 'in_progress') LIMIT 1`);
  f.openItem = await one(`SELECT i.id, i.action_id, i.system_id FROM security_action_items i JOIN security_actions a ON a.id = i.action_id
                           WHERE a.accepted_at IS NOT NULL AND a.status <> 'proposed' AND i.status NOT IN ('completed', 'withdrawn') LIMIT 1`);
  f.doneItem = await one(`SELECT i.id FROM security_action_items i JOIN security_actions a ON a.id = i.action_id
                           WHERE a.status <> 'proposed' AND i.status = 'completed' LIMIT 1`);
  f.actionRisk = await one(`SELECT action_id, risk_id FROM security_action_risks WHERE action_id = '${f.action.id}' LIMIT 1`);
  f.meeting = await one(`SELECT id FROM working_group_meetings WHERE minutes_issued_at IS NOT NULL LIMIT 1`);
  for (const [k, v] of Object.entries(f)) if (!v) throw new Error(`the seed has no ${k} for this test`);
  // The seed's issued meeting has no agenda or attendees: add one of each, as
  // the owner (whom the freeze does not bind).
  ({ rows: [f.agendaItem] } = await pool.query(
    `INSERT INTO meeting_agenda_items (meeting_id, category, source, title, order_index, decision_text)
     VALUES ($1, 'risk_validation', 'pinned', 'freeze test', 99, 'decided') RETURNING id`, [f.meeting.id]));
  ({ rows: [f.attendee] } = await pool.query(
    `INSERT INTO meeting_attendees (meeting_id, named_name, role_at_meeting, present) VALUES ($1, 'Freeze Test', 'guest', TRUE) RETURNING id`,
    [f.meeting.id]));
});

afterAll(async () => {
  if (!canCreateRole) return;
  if (app) await app.end();
  if (f.agendaItem) await pool.query('DELETE FROM meeting_agenda_items WHERE id = $1', [f.agendaItem.id]);
  if (f.attendee) await pool.query('DELETE FROM meeting_attendees WHERE id = $1', [f.attendee.id]);
  await pool.query(`REASSIGN OWNED BY ${ROLE} TO CURRENT_USER`);
  await pool.query(`DROP OWNED BY ${ROLE}`);
  await pool.query(`DROP ROLE IF EXISTS ${ROLE}`);
});

// Each test runs in a transaction that is rolled back; each statement in a
// savepoint, so a refusal does not abort the ones after it.
const it_ = (name, fn) => test(name, async () => {
  if (!canCreateRole) return;
  await app.query('BEGIN');
  try { await fn(); } finally { await app.query('ROLLBACK'); }
});
const step = async (sql, params) => {
  await app.query('SAVEPOINT s');
  try { const r = await app.query(sql, params); await app.query('RELEASE SAVEPOINT s'); return r; }
  catch (e) { await app.query('ROLLBACK TO SAVEPOINT s'); throw e; }
};
const noPrivilege = (sql, params) => expect(step(sql, params)).rejects.toMatchObject({ code: '42501' });
const frozen = (sql, params, msg) => expect(step(sql, params)).rejects.toMatchObject({ code: '55000', ...(msg ? { message: expect.stringMatching(msg) } : {}) });

describe('acceptances', () => {
  it_('never deleted, and what was accepted — by whom, until when — never changes', async () => {
    await noPrivilege('DELETE FROM exceptions WHERE id = $1', [f.exception.id]);
    await noPrivilege(`UPDATE exceptions SET expires_at = expires_at + 365 WHERE id = $1`, [f.exception.id]);
    await noPrivilege(`UPDATE exceptions SET justification = 'rewritten' WHERE id = $1`, [f.exception.id]);
    await noPrivilege(`UPDATE exceptions SET accepted_by = $2 WHERE id = $1`, [f.exception.id, USERS.admin.id]);
  });

  it_('it moves forward only, and once revoked it is final', async () => {
    await step(`UPDATE exceptions SET status = 'revoked', revoked_at = now(), revoked_by = $2, notes = 'revoked by the test' WHERE id = $1`,
      [f.exception.id, USERS.ciso.id]);
    await frozen(`UPDATE exceptions SET status = 'active', revoked_at = NULL WHERE id = $1`, [f.exception.id], /was revoked on .* cannot be changed/);
    await frozen(`UPDATE exceptions SET notes = 'second thoughts' WHERE id = $1`, [f.exception.id]);
  });

  it_('what the app does still works: renewing (a new acceptance replaces the old)', async () => {
    await step(`UPDATE exceptions SET status = 'renewed', updated_at = now() WHERE id = $1`, [f.exception.id]);
    await step(`INSERT INTO exceptions (subject_type, origin, risk_id, justification, accepted_by, accepted_role, expires_at, review_cadence)
                SELECT 'risk', 'risk_treatment', risk_id, justification, $2, 'ciso', CURRENT_DATE + 90, review_cadence FROM exceptions WHERE id = $1`,
      [f.exception.id, USERS.ciso.id]);
  });

  it_('expired cannot become active again', async () => {
    await step(`UPDATE exceptions SET status = 'expired', escalated_at = now() WHERE id = $1`, [f.exception.id]);
    await frozen(`UPDATE exceptions SET status = 'active' WHERE id = $1`, [f.exception.id], /cannot go from expired to active/);
  });
});

describe('accepted security actions', () => {
  it_('the acceptance stamp is fixed and the action never returns to proposed; it is never deleted', async () => {
    await frozen(`UPDATE security_actions SET accepted_by = $2 WHERE id = $1`, [f.action.id, USERS.admin.id], /Who accepted this action/);
    await frozen(`UPDATE security_actions SET accepted_at = now() WHERE id = $1`, [f.action.id]);
    await frozen(`UPDATE security_actions SET status = 'proposed' WHERE id = $1`, [f.action.id], /cannot go back to proposed/);
    await noPrivilege('DELETE FROM security_actions WHERE id = $1', [f.action.id]);
    // Progress is still recorded.
    await step(`UPDATE security_actions SET status = 'in_progress' WHERE id = $1`, [f.action.id]);
  });

  it_('no new items; an item keeps what it fixes, where, its owner, comment and target', async () => {
    await frozen(`INSERT INTO security_action_items (action_id, system_id, element_type, change_kind, status)
                  SELECT action_id, system_id, element_type, change_kind, 'proposed' FROM security_action_items WHERE id = $1`,
      [f.openItem.id], /cannot be added to an action once it has been accepted/);
    await noPrivilege('UPDATE security_action_items SET system_id = system_id WHERE id = $1', [f.openItem.id]);
    await noPrivilege('DELETE FROM security_action_items WHERE id = $1', [f.openItem.id]);
    await frozen(`UPDATE security_action_items SET comment = 'rewritten' WHERE id = $1`, [f.openItem.id], /owner, comment and target/);
    await frozen(`UPDATE security_action_items SET owner_user_id = $2 WHERE id = $1`, [f.openItem.id, USERS.admin.id]);
  });

  it_('an open item can be withdrawn (as excluding a control or unlinking a threat does) and an accepted action cancelled', async () => {
    await step(`UPDATE security_action_items SET status = 'withdrawn', withdrawn_at = now(), withdrawn_by = $2 WHERE id = $1`,
      [f.openItem.id, USERS.analyst.id]);
    await frozen(`UPDATE security_action_items SET status = 'proposed', withdrawn_at = NULL WHERE id = $1`, [f.openItem.id], /was withdrawn/);
    await step(`UPDATE security_actions SET status = 'cancelled' WHERE id = $1`, [f.action.id]);
  });

  it_('an item is completed once; a completed item is final', async () => {
    await step(`UPDATE security_action_items SET status = 'completed', completed_by = $2, completed_at = now() WHERE id = $1`,
      [f.openItem.id, USERS.ciso.id]);
    await frozen(`UPDATE security_action_items SET status = 'planned', completed_at = NULL WHERE id = $1`, [f.openItem.id], /was completed/);
    await frozen(`UPDATE security_action_items SET completed_by = $2 WHERE id = $1`, [f.doneItem.id, USERS.admin.id]);
  });

  it_('the risk baseline is written once', async () => {
    const { action_id: a, risk_id: r } = f.actionRisk;
    await step('UPDATE security_action_risks SET baseline_risk_score = COALESCE(baseline_risk_score, 12) WHERE action_id = $1 AND risk_id = $2', [a, r]);
    await frozen('UPDATE security_action_risks SET baseline_risk_score = baseline_risk_score - 1 WHERE action_id = $1 AND risk_id = $2', [a, r], /when the action was accepted/);
    await noPrivilege('DELETE FROM security_action_risks WHERE action_id = $1', [a]);
  });
});

describe('issued minutes', () => {
  it_('the meeting, its agenda, attendees and attachments are sealed', async () => {
    const m = f.meeting.id;
    await frozen(`UPDATE working_group_meetings SET minutes_body = 'amended' WHERE id = $1`, [m], /were issued on .* sealed/);
    await noPrivilege('DELETE FROM working_group_meetings WHERE id = $1', [m]);
    await frozen(`INSERT INTO meeting_agenda_items (meeting_id, category, source, title, order_index) VALUES ($1, 'risk_validation', 'pinned', 'added later', 98)`, [m]);
    await frozen(`INSERT INTO meeting_attendees (meeting_id, named_name, role_at_meeting) VALUES ($1, 'Added Later', 'guest')`, [m]);
    await frozen(`INSERT INTO meeting_attachments (meeting_id, file_path, label, mime_type, size_bytes, sha256, uploaded_by)
                  VALUES ($1, 'x', 'x.pdf', 'application/pdf', 1, 'x', $2)`, [m, USERS.secretary.id]);
  });

  it_('existing agenda items and attendees cannot be changed or removed; reading the pack is still recorded', async () => {
    const ag = f.agendaItem.id;
    const at = f.attendee.id;
    await frozen(`UPDATE meeting_agenda_items SET decision_text = 'rewritten' WHERE id = $1`, [ag]);
    await frozen('DELETE FROM meeting_agenda_items WHERE id = $1', [ag]);
    await step('UPDATE meeting_attendees SET last_viewed_pack_at = now() WHERE id = $1', [at]);
    await frozen('UPDATE meeting_attendees SET present = FALSE WHERE id = $1', [at]);
    await frozen('DELETE FROM meeting_attendees WHERE id = $1', [at]);
  });
});

describe('the schema owner is not bound', () => {
  test('a repair as the owner still works (rolled back)', async () => {
    if (!canCreateRole) return;        // skipped with the rest: no fixtures were read
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`UPDATE working_group_meetings SET minutes_body = minutes_body || ' (erratum)' WHERE id = $1`, [f.meeting.id]);
      await c.query(`UPDATE exceptions SET status = 'revoked', revoked_at = now(), revoked_by = $2 WHERE id = $1`, [f.exception.id, USERS.ciso.id]);
      await c.query(`UPDATE exceptions SET status = 'active', revoked_at = NULL, revoked_by = NULL WHERE id = $1`, [f.exception.id]);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });
});
