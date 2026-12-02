// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/Th.jsx — a plain (not sortable) table column header with an
// optional help point. Imported by pages/SiroCycleSummaryPage.jsx; sortable
// columns use SortableTh instead. No API calls.
// CLAUDE.md: every column header carries a help point; the key is passed as
// `helpKey` and must be written literally at the call site so
// help/defaults.test.js can find it.
import { HelpDot } from './HelpDot';
import styles from './Th.module.css';

/**
 * Shared table header cell — the canonical mono/uppercase column header used
 * across the action, risk and SIRO list tables. `center` centres the label
 * (e.g. numeric C/I/A columns). `helpKey` adds an ⓘ after the label;
 * `helpPlacement` says which side of the dot its popover opens on.
 */
export function Th({ children, center, helpKey, helpPlacement = 'bottom' }) {
  return (
    <th className={`${styles.th} ${center ? styles.thCenter : ''}`}>
      {children}
      {helpKey && <HelpDot k={helpKey} placement={helpPlacement} />}
    </th>
  );
}
