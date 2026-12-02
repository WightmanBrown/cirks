// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/ProbabilityImpactGrid.jsx — exports RiskPIG ("risk probability-
// impact grid"): one risk's position drawn on THE one grid, RiskGrid (CLAUDE.md:
// "Do not draw another grid"). The file name is older than the export name.
// Used by pages/RiskDetailPage.jsx (one grid for the overall score and one per
// C/I/A dimension). No API calls.
import { RiskGrid } from './RiskGrid';

/**
 * One risk's position on the shared probability-impact grid (RiskGrid): the
 * square at (prob, impact) is outlined and shows its score.
 *
 * @param {string}       label   — displayed above the grid (e.g. "MAX", "C")
 * @param {number|null}  prob    — probability 1–5
 * @param {number|null}  impact  — impact 1–5
 * @param {string}       size    — 'large' for the big grid; anything else is small
 */
export function RiskPIG({ label, prob, impact, size }) {
  // A dimension not yet assessed arrives as null or 0: draw the empty grid.
  const hasData = prob != null && impact != null && prob > 0 && impact > 0;
  // RiskGrid squares are whole numbers 1–5, so round and clamp the position.
  const marked = hasData
    ? { likelihood: Math.min(5, Math.max(1, Math.round(prob))), impact: Math.min(5, Math.max(1, Math.round(impact))) }
    : null;
  return <RiskGrid label={label} marked={marked} size={size === 'large' ? 'large' : 'small'} />;
}
