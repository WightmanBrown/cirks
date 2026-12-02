// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/EntityKind.jsx — the "- system" / "- information asset" suffix on
// a title. CLAUDE.md's title convention: every detail page h1 and every summary
// card title ends with one, written in lowercase and singular.
// Used by the summary cards (EntitySummaryCard, ThreatSummaryCard,
// ImpactTableSummaryCard, CiaContributionTable) and most detail pages.
// Props: kind — the words to show after the dash. No API calls.
import styles from './EntityKind.module.css';

/**
 * Muted "- <kind>" suffix for entity titles. Use on every detail-page h1
 * and on every summary-card title so the user can always identify what
 * kind of thing they are looking at.
 *
 *   <h1>{asset.name}<EntityKind kind="information asset" /></h1>
 */
export function EntityKind({ kind }) {
  return <span className={styles.kind}>- {kind}</span>;
}
