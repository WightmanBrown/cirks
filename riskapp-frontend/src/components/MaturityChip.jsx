// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/MaturityChip.jsx — used wherever a control objective's judged
// effectiveness appears: the control library and detail pages, the SoA, the
// threat and risk pages, ObjectiveDecision. Colours and scale words come from
// utils/riskColors.js and utils/ratingScale.js, so a "3" reads the same
// everywhere. Props: value (1–5, or null for not rated), variant. No API calls.
import { maturityColorClass, chipClass, chipWordClass } from '../utils/riskColors';
import { maturityWord, maturityScaleText } from '../utils/ratingScale';

/**
 * THE way to show a control's effectiveness (COBIT maturity levels, 1–5). The row of amber dots it
 * sat beside said nothing about what it meant and is gone (owner, 2026-11-23).
 *
 *   variant  'word'   (default) — the number and its word: "3 Defined"
 *            'number'           — the number alone, where space is short
 *
 * Every chip carries a mouseover giving the whole scale, one sentence a level,
 * with its own level marked. Colour is the same for a value in either variant.
 * No rating renders a muted "Not rated" ("—" in the number variant).
 */
export function MaturityChip({ value, variant = 'word' }) {
  const colorClass = maturityColorClass(value);

  // Anything outside 1–5 (including a number sent as text that is not a
  // number) is shown as not rated rather than as a wrong level.
  if (value == null || Number.isNaN(Number(value)) || value < 1 || value > 5) {
    return (
      <span className={`${chipClass()} ${variant === 'word' ? chipWordClass() : ''} ${colorClass}`}
            title={`Not yet rated.\n${maturityScaleText()}`}>
        {variant === 'word' ? 'Not rated' : '—'}
      </span>
    );
  }

  // A fractional value (an average, say) is shown at its nearest level.
  const v = Math.round(Number(value));
  const title = maturityScaleText(v);

  if (variant === 'number') {
    return <span className={`${chipClass()} ${colorClass}`} title={title}>{v}</span>;
  }

  return (
    <span className={`${chipClass()} ${chipWordClass()} ${colorClass}`} title={title}>
      {v} {maturityWord(v) ?? ''}
    </span>
  );
}
