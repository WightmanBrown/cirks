// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/CiaChipGroup.jsx — a system's or asset's C, I and A ratings as
// three chips, each with its letter above the number. CLAUDE.md's CIA chip
// convention: use this wherever there is no C/I/A column header (summary cards,
// search results); inside a table with those headers use CiaBadge, which shows
// the number only. Never put "C4" letter and value in one chip. Order is always
// C, I, A. Colours come from utils/riskColors.js so a 4 reads the same
// everywhere.
// Used by AssetSummaryCard, pages/SystemDetailPage.jsx and
// pages/KnowledgeSearchPage.jsx. No API calls.
import { chipClass, rawColorClass } from '../utils/riskColors';
import styles from './CiaChipGroup.module.css';

// Props: c, i, a — the three ratings (1–5, or null/undefined for "not rated",
// shown as a dash); size — 'md' (default) or 'lg' for summary cards.
export function CiaChipGroup({ c, i, a, size = 'md' }) {
  const groupCls = `${styles.ciaGroup} ${size === 'lg' ? styles.lg : ''}`.trim();
  return (
    <span className={groupCls}>
      {[['C', c], ['I', i], ['A', a]].map(([dim, val]) => (
        <span key={dim} className={styles.ciaCell}>
          <span className={styles.ciaLetter}>{dim}</span>
          {val != null
            ? <span className={`${chipClass()} ${rawColorClass(val)}`}>{val}</span>
            : <span className={styles.ciaUnrated}>—</span>
          }
        </span>
      ))}
    </span>
  );
}
