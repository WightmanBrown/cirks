// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/ResistanceChip.jsx — used wherever a control objective's rating
// appears: the control library and detail pages, the SoA, the threat, risk and
// system pages, ObjectiveDecision. Colours and words come from
// utils/riskColors.js and utils/ratingScale.js, so a "3" reads the same
// everywhere. Props: value (1–5, or null), supporting, variant. No API calls.
import { maturityColorClass, chipClass, chipWordClass } from '../utils/riskColors';
import { resistanceWord, resistanceScaleText, SUPPORTING_WORD } from '../utils/ratingScale';

/**
 * THE way to show a control objective's rating: how capable an attacker must be
 * to get past it (v196, owner 2026-12-07; replaced the COBIT maturity chip).
 *
 *   value       1–5: resists attacks up to Minimal … State-level
 *   supporting  true: the objective does not resist attacks itself
 *   variant     'word'   (default) — "Advanced (3)", "n/a (supporting)"; the column or label beside it
 *                                  says "Resists attacks up to", as does the mouseover
 *               'number'           — the number alone, where space is short
 *
 * Every chip carries a mouseover giving the whole scale, one sentence a level,
 * with its own level marked. No rating renders a muted "Not rated" ("—" in the
 * number variant).
 */
export function ResistanceChip({ value, supporting = false, variant = 'word' }) {
  if (supporting) {
    return (
      <span className={`${chipClass()} ${variant === 'word' ? chipWordClass() : ''} ${maturityColorClass(null)}`}
            title={resistanceScaleText('supporting')}>
        {variant === 'word' ? SUPPORTING_WORD : 'n/a'}
      </span>
    );
  }

  const colorClass = maturityColorClass(value);

  // Anything outside 1–5 (including a number sent as text that is not a
  // number) is shown as not rated rather than as a wrong level.
  if (value == null || Number.isNaN(Number(value)) || value < 1 || value > 5) {
    return (
      <span className={`${chipClass()} ${variant === 'word' ? chipWordClass() : ''} ${colorClass}`}
            title={`Not yet rated.\n${resistanceScaleText()}`}>
        {variant === 'word' ? 'Not rated' : '—'}
      </span>
    );
  }

  // A fractional value (an average, say) is shown at its nearest level.
  const v = Math.round(Number(value));
  const title = resistanceScaleText(v);

  if (variant === 'number') {
    return <span className={`${chipClass()} ${colorClass}`} title={title}>{v}</span>;
  }

  return (
    <span className={`${chipClass()} ${chipWordClass()} ${colorClass}`} title={title}>
      {resistanceWord(v)} ({v})
    </span>
  );
}
