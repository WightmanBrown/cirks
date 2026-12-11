'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

/**
 * Ratings, impact-table levels and risk judgements are audited, by trigger
 * (H-15 4b, v192). Through the real endpoints: a control rated, a risk's
 * judged likelihood with a control in place, its inherent likelihood and its
 * treatment, an impact table made, its levels written, published, made
 * mandatory and reputational, an asset rated against it, the table removed —
 * each leaves an audit row naming the person, from what, to what. A change
 * made directly is recorded as unattributed. The impact-table and asset-rating
 * routes ran BEGIN and COMMIT on the pool, which is no transaction; they now
 * run in one, so a rating and the asset's derived C/I/A commit together.
 */

const crypto = require('crypto');
const { as, pool, USERS, IT_DEPT } = require('./helpers');

const CONTROL = '55555555-0000-0000-0000-000000000001';      // MFA Enforcement, linked to both threats
const RISK    = '66666666-0000-0000-0000-000000000001';      // pending: the analyst and CISO may edit
const tag = crypto.randomUUID().slice(0, 8);
const TABLE_NAME = `Audit table ${tag}`;
let since;
let saved;
let tableId;
let assetId;

const rows = async (where, params) => (await pool.query(
  `SELECT user_id, entity_type, action::text, field_name, old_value, new_value, changes, human_narrative
     FROM audit_log WHERE created_at >= $1 AND ${where} ORDER BY created_at, human_narrative`,
  [since, ...params])).rows;

beforeAll(async () => {
  since = new Date();
  saved = {
    control: (await pool.query('SELECT effectiveness, effectiveness_supporting, effectiveness_notes, rated_by, rated_at FROM controls WHERE id = $1', [CONTROL])).rows[0],
    risk: (await pool.query(
      `SELECT rationale, inherent_probability_c, inherent_probability_i, inherent_probability_a, treatment_decision,
              no_action_required, review_date, asset_id, inherent_impact_rationale, inherent_probability_rationale,
              residual_probability_rationale, validation_status
         FROM risks WHERE id = $1`, [RISK])).rows[0],
    judged: (await pool.query('SELECT * FROM risk_control_probability WHERE risk_id = $1 AND control_id = $2', [RISK, CONTROL])).rows[0],
  };
});

afterAll(async () => {
  const c = saved.control;
  await pool.query('UPDATE controls SET effectiveness = $2, effectiveness_notes = $3, rated_by = $4, rated_at = $5, effectiveness_supporting = $6 WHERE id = $1',
    [CONTROL, c.effectiveness, c.effectiveness_notes, c.rated_by, c.rated_at, c.effectiveness_supporting]);
  const r = saved.risk;
  await pool.query(
    `UPDATE risks SET rationale = $2, inherent_probability_c = $3, inherent_probability_i = $4, inherent_probability_a = $5,
            treatment_decision = $6, no_action_required = $7, review_date = $8, asset_id = $9, inherent_impact_rationale = $10,
            inherent_probability_rationale = $11, residual_probability_rationale = $12, validation_status = $13
      WHERE id = $1`,
    [RISK, r.rationale, r.inherent_probability_c, r.inherent_probability_i, r.inherent_probability_a, r.treatment_decision,
     r.no_action_required, r.review_date, r.asset_id, r.inherent_impact_rationale, r.inherent_probability_rationale,
     r.residual_probability_rationale, r.validation_status]);
  await pool.query('DELETE FROM risk_control_probability WHERE risk_id = $1 AND control_id = $2', [RISK, CONTROL]);
  if (saved.judged) {
    const j = saved.judged;
    await pool.query(
      `INSERT INTO risk_control_probability (risk_id, control_id, probability_c, probability_i, probability_a, set_by, set_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [RISK, CONTROL, j.probability_c, j.probability_i, j.probability_a, j.set_by, j.set_at]);
  }
  if (tableId) {
    await pool.query('UPDATE impact_tables SET mandatory = FALSE WHERE id = $1', [tableId]);
    await pool.query('DELETE FROM impact_tables WHERE id = $1', [tableId]);
  }
  if (assetId) await pool.query('DELETE FROM information_assets WHERE id = $1', [assetId]);
  await pool.query(
    `DELETE FROM audit_log WHERE created_at >= $1
        AND (entity_id = ANY($2::uuid[]) OR entity_label = $3)`,
    [since, [CONTROL, RISK, assetId].filter(Boolean), TABLE_NAME]);
});

describe('through the API, each judgement audited with the person named', () => {
  test('a control rated: from what, to what, and why', async () => {
    const before = saved.control.effectiveness;
    const to = before === 4 ? 2 : 4;
    expect((await as('admin', 'patch', `/api/v1/controls/${CONTROL}/rate`)
      .send({ effectiveness: to, effectiveness_notes: `Reviewed ${tag}` })).status).toBe(200);
    const [row] = await rows(`entity_id = $2 AND action = 'rate_control'`, [CONTROL]);
    expect(row.user_id).toBe(USERS.admin.id);
    expect(row.changes.effectiveness).toEqual({ from: before == null ? null : String(before), to: String(to) });
    // v196: worded as the attack it resists, before and after.
    const words = { 2: 'Intermediate', 4: 'Expert' };
    const was = before == null ? 'not rated' : `resists attacks up to [A-Za-z-]+ \\(${before}\\)`;
    expect(row.human_narrative).toMatch(new RegExp(`MFA Enforcement: ${was} → resists attacks up to ${words[to]} \\(${to}\\); reason: Reviewed ${tag}\\.`));
  });

  test('a control rated supporting: no level, audited as supporting', async () => {
    expect((await as('admin', 'patch', `/api/v1/controls/${CONTROL}/rate`)
      .send({ effectiveness: 'supporting', effectiveness_notes: `Policy ${tag}` })).status).toBe(200);
    const row = (await rows(`entity_id = $2 AND action = 'rate_control'`, [CONTROL])).at(-1);
    expect(row.changes.effectiveness_supporting).toEqual({ from: 'false', to: 'true' });
    expect(row.human_narrative).toMatch(new RegExp(`→ supporting \\(does not resist attacks itself\\); reason: Policy ${tag}\\.`));
    const { rows: [c] } = await pool.query('SELECT effectiveness, effectiveness_supporting FROM controls WHERE id = $1', [CONTROL]);
    expect(c).toEqual({ effectiveness: null, effectiveness_supporting: true });
  });

  test("a risk's judged likelihood with a control in place", async () => {
    expect((await as('ciso', 'put', `/api/v1/risks/${RISK}/controls/${CONTROL}/probability`)
      .send({ probability_c: 3, probability_i: 2, probability_a: 3 })).status).toBe(200);
    expect((await as('ciso', 'put', `/api/v1/risks/${RISK}/controls/${CONTROL}/probability`)
      .send({ probability_c: 2, probability_i: 2, probability_a: 3 })).status).toBe(200);
    const judged = (await rows(`entity_id = $2 AND human_narrative LIKE '%once%MFA Enforcement%'`, [RISK]));
    expect(judged.every((r) => r.user_id === USERS.ciso.id)).toBe(true);
    expect(judged.at(-1).human_narrative).toMatch(/^Risk Unpatched Software Exploit on .+: likelihood rejudged once (.+ — )?MFA Enforcement is in place: C 3 → 2, I 2, A 3\./);
    expect(judged.at(-1).changes).toEqual({ probability_c: { from: '3', to: '2' } });
  });

  test("a risk's inherent likelihood and treatment", async () => {
    expect((await as('ciso', 'put', `/api/v1/risks/${RISK}`).send({
      rationale: saved.risk.rationale, inherent_probability_c: 4, inherent_probability_i: 4, inherent_probability_a: 3,
      treatment_decision: saved.risk.treatment_decision,
    })).status).toBe(200);
    expect((await as('ciso', 'patch', `/api/v1/risks/${RISK}/treatment`).send({ treatment_decision: 'mitigate' })).status).toBe(200);
    const mine = await rows(`entity_id = $2 AND (human_narrative LIKE '%inherent likelihood%' OR human_narrative LIKE '%treatment%')`, [RISK]);
    expect(mine.map((r) => r.user_id)).toEqual([USERS.ciso.id, USERS.ciso.id]);
    expect(mine[0].human_narrative).toMatch(/inherent likelihood C .*4, I .*4, A .*3/);
    expect(mine[1].human_narrative).toMatch(/treatment .+ → mitigate/);
  });
});

describe('an impact table, its levels, and a rating against it', () => {
  // Separation of duties (v186): whoever makes a table does not publish it, so the admin publishes.
  test('made, levels written, published, mandatory, reputational: each audited with the person', async () => {
    const made = await as('ciso', 'post', '/api/v1/bil/impact-tables').send({ name: TABLE_NAME, scope: 'organisation', department_id: IT_DEPT });
    expect(made.status).toBe(201);
    tableId = made.body.id;
    const levels = [1, 2, 3, 4, 5].map((level) => ({ level, statement: `Level ${level} harm ${tag}` }));
    expect((await as('ciso', 'put', `/api/v1/bil/impact-tables/${tableId}/bil-levels`).send({ levels })).status).toBe(200);
    expect((await as('admin', 'post', `/api/v1/bil/impact-tables/${tableId}/publish`)).status).toBe(200);
    expect((await as('ciso', 'patch', `/api/v1/bil/impact-tables/${tableId}/mandatory`).send({ mandatory: true })).status).toBe(200);
    expect((await as('ciso', 'patch', `/api/v1/bil/impact-tables/${tableId}/reputational`).send({ is_reputational: true })).status).toBe(200);

    const all = await rows(`entity_label = $2`, [TABLE_NAME]);
    expect(all.filter((r) => /published/.test(r.human_narrative)).map((r) => r.user_id)).toEqual([USERS.admin.id]);
    expect(all.filter((r) => !/published/.test(r.human_narrative)).every((r) => r.user_id === USERS.ciso.id)).toBe(true);
    const text = all.map((r) => r.human_narrative);
    expect(text).toContainEqual(expect.stringMatching(new RegExp(`^Impact table "${TABLE_NAME}": made, organisation scope, owned by `)));
    // Five levels written, and their first save copied to all three dimensions; the blank skeleton rows wrote nothing.
    expect(text.filter((t) => /, level \d: written: "Level/.test(t))).toHaveLength(5);
    expect(text.filter((t) => /, level \d, (confidentiality|integrity|availability): written:/.test(t))).toHaveLength(15);
    expect(text).toContainEqual(expect.stringMatching(/: published: its levels are fixed\./));
    expect(text).toContainEqual(expect.stringMatching(/: made mandatory\./));
    // Once: the route's own audit insert gave way to the trigger.
    expect(text.filter((t) => /: marked as reputational\./.test(t))).toHaveLength(1);
  });

  test('an asset rated against it: audited, and its C/I/A derived in the same transaction', async () => {
    const asset = await as('ciso', 'post', '/api/v1/assets').send({ name: `Audit asset ${tag}`, department_id: IT_DEPT });
    expect(asset.status).toBe(201);
    assetId = asset.body.id;
    expect((await as('ciso', 'put', `/api/v1/assets/${assetId}/rate`)
      .send({ ratings: [{ impact_table_id: tableId, level: 3 }] })).status).toBe(204);
    expect((await as('ciso', 'put', `/api/v1/assets/${assetId}/rate`)
      .send({ ratings: [{ impact_table_id: tableId, level: 4 }] })).status).toBe(204);

    const rated = await rows(`entity_id = $2 AND human_narrative LIKE '%rated against%'`, [assetId]);
    expect(rated.map((r) => r.user_id)).toEqual([USERS.ciso.id, USERS.ciso.id]);
    expect(rated[0].human_narrative).toMatch(new RegExp(`rated against "${TABLE_NAME}": level 3\\.`));
    expect(rated[1].human_narrative).toMatch(/: level 3 → 4\./);
    expect(rated[1].changes).toEqual({ rated_level: { from: '3', to: '4' } });
    const { rows: [cia] } = await pool.query('SELECT confidentiality, integrity, availability FROM information_assets WHERE id = $1', [assetId]);
    expect(cia).toEqual({ confidentiality: 4, integrity: 4, availability: 4 });
  });

  test('a bad level is refused before anything is written', async () => {
    const before = (await rows(`entity_label = $2`, [TABLE_NAME])).length;
    expect((await as('admin', 'post', `/api/v1/bil/impact-tables/${tableId}/unpublish`)).status).toBe(409);   // still mandatory
    expect((await as('ciso', 'patch', `/api/v1/bil/impact-tables/${tableId}/mandatory`).send({ mandatory: false })).status).toBe(200);
    expect((await as('admin', 'post', `/api/v1/bil/impact-tables/${tableId}/unpublish`)).status).toBe(200);
    const bad = await as('ciso', 'put', `/api/v1/bil/impact-tables/${tableId}/cia-levels`)
      .send({ levels: [{ level: 1, dimension: 'c', statement: 'changed' }, { level: 1, dimension: 'x', statement: 'no' }] });
    expect(bad.status).toBe(400);
    const { rows: [l] } = await pool.query(
      `SELECT statement FROM impact_table_cia_levels WHERE impact_table_id = $1 AND level = 1 AND dimension = 'c'`, [tableId]);
    expect(l.statement).toBe(`Level 1 harm ${tag}`);
    const after = await rows(`entity_label = $2`, [TABLE_NAME]);
    expect(after.slice(before).map((r) => r.human_narrative)).toEqual([
      expect.stringMatching(/: no longer mandatory\./),
      expect.stringMatching(/: unpublished, so its levels can be edited\./),
    ]);
  });

  test('the table removed: its removal and the rating that went with it are both recorded', async () => {
    expect((await as('ciso', 'delete', `/api/v1/bil/impact-tables/${tableId}`)).status).toBe(200);
    const gone = (await rows(`(entity_label = $2 AND action = 'delete') OR (entity_id = $3 AND action = 'delete')`, [TABLE_NAME, assetId]));
    expect(gone.map((r) => [r.user_id, r.human_narrative.replace(/ \(by .*\)$/, '')])).toEqual(expect.arrayContaining([
      [USERS.ciso.id, `Impact table "${TABLE_NAME}": removed, with every rating against it.`],
      [USERS.ciso.id, `Information asset Audit asset ${tag}, rated against an impact table now removed: rating removed (was level 4).`],
    ]));
    tableId = null;
  });
});

describe('outside the app', () => {
  test('a rating changed directly is still recorded, as unattributed', async () => {
    await pool.query(`UPDATE controls SET effectiveness_notes = $2 WHERE id = $1`, [CONTROL, `Direct ${tag}`]);
    const [row] = (await rows(`entity_id = $2 AND action = 'rate_control'`, [CONTROL])).slice(-1);
    expect(row.user_id).toBeNull();
    expect(row.human_narrative).toMatch(new RegExp(`reason: Direct ${tag}\\. \\(no acting user recorded — changed outside the application\\)$`));
  });

  test('a touch that changes no judgement writes nothing', async () => {
    const before = (await rows('TRUE', [])).length;
    await pool.query('UPDATE risks SET updated_at = now() WHERE id = $1', [RISK]);
    await pool.query('UPDATE controls SET effectiveness = effectiveness WHERE id = $1', [CONTROL]);
    expect((await rows('TRUE', [])).length).toBe(before);
  });
});
