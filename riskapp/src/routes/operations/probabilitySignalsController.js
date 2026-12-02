'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

const { query } = require('../../db/pool');

/**
 * GET /api/v1/operations/probability-signals
 *
 * Returns all open probability signals from v_risk_probability_signals_open.
 * Read-only — no state machine transitions, no audit_log writes.
 * A probability signal is a note, raised by a trigger, that a threat's or a
 * system's probability ratings changed, so the risks built on it may need
 * re-judging. The view holds the ones not yet dealt with, joined to the risk,
 * system and threat. Organisation-wide: risk_analyst sees all of them.
 *
 * Response:
 *   200 { count: number, signals: array }
 *   500 on unexpected error
 */
async function getProbabilitySignals(req, res, next) {
  try {
    const result = await query(
      `SELECT *
         FROM v_risk_probability_signals_open
        ORDER BY signal_created_at DESC`,
      []
    );

    res.json({
      count:   result.rows.length,
      signals: result.rows,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { getProbabilitySignals };
