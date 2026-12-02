// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/RiskPath.jsx — the "Highest risk path" strip on a summary card:
// the single worst risk shown as  asset → system → threat → band, plus
// "+N more risks". It is a preview; the full risk list is RiskPathTree.
// Used by: SystemSummaryCard and ServiceSummaryCard (the detail pages hide it
// with showRiskPath={false}, since the full risk panel sits below).
// Props:
//   paths        — the risk paths for the record (risk_paths from the API);
//                  null means "not fetched yet" (the list-unfold preview fetches
//                  detail lazily), [] means "fetched, no active risks".
//   label        — the strip's title.
//   emptyMessage — shown when paths is [].
//   helpKey      — optional help key for a HelpDot beside the title.
// No API calls.
import { HelpDot } from './HelpDot';
import { levelClass, scoreLevel } from '../utils/riskColors';
import styles from './EntitySummaryCard.module.css';

// The path with the highest risk score (a missing score counts as 0). Sorts a
// copy so the caller's array is untouched.
function pickWorst(paths) {
  if (!paths || paths.length === 0) return null;
  return [...paths].sort((a, b) => (b.risk_score ?? 0) - (a.risk_score ?? 0))[0];
}

// The boxes of the strip, in order, leaving out any the path does not have
// (a system's own risk path has no asset, for instance).
function pathSegments(p) {
  return [
    p.asset_name  && { name: p.asset_name,  kind: 'information asset' },
    p.system_name && { name: p.system_name, kind: 'system' },
    p.threat_name && { name: p.threat_name, kind: 'threat' },
  ].filter(Boolean);
}

// One box: the record's name with its kind beneath; full name as tooltip.
function Node({ name, kind }) {
  return (
    <div className={styles.riskPathNode} title={name}>
      <span className={styles.riskPathNodeName}>{name}</span>
      <span className={styles.riskPathNodeKind}>{kind}</span>
    </div>
  );
}

// The strip. Three states: not loaded (null), no risks ([]), or the worst path.
export function RiskPath({ paths, label = 'Highest risk path', emptyMessage = 'No active risks contributing.', helpKey = null }) {
  // The help dot, or false when no key is given (React draws nothing for false).
  const dot = helpKey && <> <HelpDot k={helpKey} placement="bottom" /></>;
  if (paths == null) {
    return (
      <div className={styles.riskPathSection}>
        <div className={styles.riskPathHeader}>
          <span className={styles.riskPathLabel}>{label}{dot}</span>
        </div>
        <span className={styles.riskPathEmpty}>Open details to see risk path.</span>
      </div>
    );
  }
  if (paths.length === 0) {
    return (
      <div className={styles.riskPathSection}>
        <div className={styles.riskPathHeader}>
          <span className={styles.riskPathLabel}>{label}{dot}</span>
        </div>
        <span className={styles.riskPathEmpty}>{emptyMessage}</span>
      </div>
    );
  }

  const worst = pickWorst(paths);
  const more  = paths.length - 1;   // the other risks, summarised as a count
  const segments = pathSegments(worst);

  return (
    <div className={styles.riskPathSection}>
      <div className={styles.riskPathHeader}>
        <span className={styles.riskPathLabel}>{label}{dot}</span>
        {more > 0 && (
          <span className={styles.riskPathMore}>+{more} more risk{more === 1 ? '' : 's'}</span>
        )}
      </div>
      <div className={styles.riskPathStrip}>
        {segments.map((seg, idx) => (
          <span key={`${seg.kind}-${idx}`} style={{ display: 'contents' }}>
            <Node name={seg.name} kind={seg.kind} />
            <span className={styles.riskPathArrow} aria-hidden="true">→</span>
          </span>
        ))}
        {/* Always the band word, in business and expert view alike. */}
        <span className={`${styles.riskPill} ${levelClass(scoreLevel(worst.risk_score))}`}>
          {scoreLevel(worst.risk_score)}
        </span>
      </div>
    </div>
  );
}
