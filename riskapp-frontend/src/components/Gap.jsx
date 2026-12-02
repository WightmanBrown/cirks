// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/Gap.jsx — the amber "data gap" marker inside the entity summary
// cards. Used by AssetSummaryCard, ServiceSummaryCard, SystemSummaryCard and
// CiaContributionTable wherever a field the card wants is not recorded yet.
// Props: label — the name of the missing thing ("Owner", "Manager", ...).
// No API calls.
import styles from './EntitySummaryCard.module.css';

/**
 * Data-gap indicator (amber dot + label) used inside the entity summary cards.
 * Reuses EntitySummaryCard.module.css so the look is identical to the inline
 * copies it replaces in Asset/Service/SystemSummaryCard.
 */
export function Gap({ label }) {
  // The dot is decorative (hidden from screen readers); the label is the
  // signal, so the gap is never shown by colour alone.
  return (
    <span className={styles.gap} title={`${label} — data gap`}>
      <span className={styles.gapDot} aria-hidden="true" />
      {label}
    </span>
  );
}
