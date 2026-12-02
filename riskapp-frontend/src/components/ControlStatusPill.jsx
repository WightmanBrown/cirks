// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/ControlStatusPill.jsx — a small coloured pill showing a control
// objective's DERIVED status in the Statement of Applicability (adopted, not
// assessed, not decided, not applicable). The words, hint and tone come from
// utils/objectiveStatus.js, the one list of those statuses; this file only maps
// each tone to a colour class.
// Used by: SupplierAssurance, pages/SupplierControlSetsPage.jsx,
// pages/StatementOfApplicabilityPage.jsx.
// Props: status — one of the OBJECTIVE_STATUS keys. No API calls.
import styles from './ControlStatusPill.module.css';
import { OBJECTIVE_STATUS } from '../utils/objectiveStatus';

// The objective's DERIVED status (v124) — see utils/objectiveStatus.js.
// Tone (from objectiveStatus) -> CSS class. The class names are older status
// names reused for their colours: good = green, attention = amber, and so on.
const TONE_CLASS = {
  good:      styles.active,
  attention: styles.underReview,
  neutral:   styles.planned,
  muted:     styles.notApplicable,
};

// The pill itself; the hint is the tooltip. An unknown or missing status draws
// nothing rather than a blank pill.
export function ControlStatusPill({ status }) {
  const s = OBJECTIVE_STATUS[status];
  if (!s) return null;
  return <span className={`${styles.pill} ${TONE_CLASS[s.tone]}`} title={s.hint}>{s.label}</span>;
}
