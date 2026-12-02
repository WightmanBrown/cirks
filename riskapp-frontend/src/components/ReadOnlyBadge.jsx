'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// ReadOnlyBadge — THE universal "view only" chip (CLAUDE.md, ReadOnlyBadge).
// Placed next to a page heading or Back button when the person can see the
// record but not change it: `{!canEdit && <ReadOnlyBadge reason="..." />}`.
// Used by the system, service, asset, supplier, SoA, scope, impact-table,
// exception, security-solution, architecture, department and action pages, and
// by the meeting pages (MeetingDetailPage, RunMeetingPage, AgendaSection),
// where the reason is the meeting's state rather than the role.
// Do not add it where a page already shows its own locked state
// (PublishedMinutesPage, SiroCycleSummaryPage, RiskDetailPage).
// Props: reason — why it is read only; shown as the tooltip and read out by
// screen readers. No API calls.
import styles from './ReadOnlyBadge.module.css';

export function ReadOnlyBadge({ reason = 'Your role has view-only access.' }) {
  return (
    <span className={styles.badge} title={reason} aria-label={`View only: ${reason}`}>
      view only
    </span>
  );
}
