// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// ControlBadges — the small labels shown for a control objective: which
// standard its reference comes from (FrameworkRef), its control type
// (TypePill: preventive, detective, corrective, deterrent — a CONTROL type,
// not a component type, so TypeBadge does not apply), its derived status
// (StatusPill) and where the Statement of Applicability says it applies
// (ApplicabilityBadge). Used by ControlLibraryPage, ControlDetailPage,
// RiskDetailPage and ThreatDetailPage. No API calls.
// Not to be confused with components/StatusPill.jsx, a different, generic pill.
import styles from './ControlBadges.module.css';
import { OBJECTIVE_STATUS } from '../utils/objectiveStatus';

// Short badge text for each standard code a reference can come from.
const FRAMEWORK_LABELS = {
  cirks:    'CIRKS',
  iso27001: 'ISO',
  cis_v8:   'CIS',
  nist_csf: 'NIST',
  ncsc_caf: 'CAF',
  custom:   'CUSTOM',
};

// Where an objective applies: the Statement of Applicability's answer, derived
// by the API (v185, owner 2026-11-23). It replaced the typed Baseline/Specific
// flag, which disagreed with the SoA on almost every objective.
const APPLICABILITY = {
  organisation:   { label: 'Whole organisation', tip: 'Adopted in the Statement of Applicability for the whole organisation, so it applies to every system.' },
  scopes:         { label: 'In scopes',          tip: 'Adopted in the Statement of Applicability only in named scopes, so it applies to the systems in them' },
  not_applicable: { label: 'Not applicable',     tip: 'Ruled not applicable in the Statement of Applicability, with a reason.' },
  not_decided:    { label: 'Not decided',        tip: 'The Statement of Applicability has not yet said whether this objective applies.' },
};

// The objective's DERIVED status (v124) — see utils/objectiveStatus.js.
// Maps the tone utils/objectiveStatus.js gives each status onto a pill colour class.
const TONE_CLASS = {
  good:      styles.statusActive,
  attention: styles.statusUnderReview,
  neutral:   styles.statusPlanned,
  muted:     styles.statusNotApplicable,
};

// `label` is the standard's registered name, for standards loaded after this map
// was written; without it an unknown code would show raw.
export function FrameworkRef({ framework, frameworkRef, label }) {
  return (
    <span className={styles.refCell}>
      <span className={styles.frameworkBadge}>
        {FRAMEWORK_LABELS[framework] ?? label ?? framework ?? '—'}
      </span>
      <span className={styles.refCode}>{frameworkRef || '—'}</span>
    </span>
  );
}

// TypePill — the control's type word in its colour (type_<type> class). Nothing when untyped.
export function TypePill({ type }) {
  if (!type) return null;
  return (
    <span className={`${styles.typePill} ${styles[`type_${type}`] ?? ''}`}>
      {type}
    </span>
  );
}

// StatusPill — an objective's derived status word, with its hint as the tooltip.
// An unknown status code is shown raw rather than hidden.
export function StatusPill({ status }) {
  const s = OBJECTIVE_STATUS[status];
  return (
    <span className={`${styles.statusPill} ${s ? TONE_CLASS[s.tone] : ''}`} title={s?.hint}>
      {s?.label ?? status ?? '—'}
    </span>
  );
}

// ApplicabilityBadge — the SoA's answer for an objective.
// Props: applicability (an API code, see APPLICABILITY; unknown reads as
// not decided), appliesIn — the names of the scopes it applies in.
// One scope is named on the badge; several are counted and named in the tooltip.
export function ApplicabilityBadge({ applicability, appliesIn = [] }) {
  const a = APPLICABILITY[applicability] || APPLICABILITY.not_decided;
  const names = (appliesIn || []).filter(Boolean);
  const label = applicability === 'scopes' && names.length === 1 ? names[0]
    : applicability === 'scopes' && names.length > 1 ? `${names.length} scopes` : a.label;
  const tip = applicability === 'scopes' ? `${a.tip}: ${names.join(', ') || 'none named'}.` : a.tip;
  return (
    <span className={`${styles.applicabilityBadge} ${applicability === 'organisation' ? styles.applicabilityEverywhere : styles.applicabilityOther}`}>
      {label}
      <span className={styles.tooltip}>{tip}</span>
    </span>
  );
}
