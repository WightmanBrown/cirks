// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/DeliveredControlChip.jsx — a small link chip on a risk's
// mitigating-controls list for a control delivered once (for the whole
// organisation or for a group) rather than per system. Used by
// pages/RiskDetailPage.jsx, which also uses isDeliveredOnce() to decide whether
// to show this chip or the per-system status picker.
// Props: control — a control row carrying `delivery` ('organisation' | 'group'
// | 'system' | null), `delivered_via` (how, if at all, it reaches this system)
// and `system_status` (the status it counts with here). No API calls.

import { Link } from 'react-router-dom';
import styles from './DeliveredControlChip.module.css';

// A control delivered organisation-wide or for a group (v127) has no per-system
// record: where it reaches a system it counts with the control's OWN status, set
// on the objective page (v128). So the coverage panel shows that status rather
// than offering a per-system picker that would change nothing.

// How each once-only delivery mode is written on the chip.
const MODE_LABEL = { organisation: 'organisation-wide', group: 'for a group' };

// True for a control delivered organisation-wide or for a group: one with no
// per-system record to edit. Safe with a missing control.
export function isDeliveredOnce(control) {
  return control?.delivery === 'organisation' || control?.delivery === 'group';
}

// The chip itself: "organisation-wide · operational" when the control reaches
// this system, "… · not here" (muted) when the system is outside where it
// applies. The tooltip says why, and the chip links to the control's page,
// where its status is changed.
export default function DeliveredControlChip({ control }) {
  // A per-system control (or one whose delivery is not stated) gets no chip.
  const mode = MODE_LABEL[control.delivery];
  if (!mode) return null;
  // delivered_via says whether the once-only delivery actually reaches this
  // system (it is null when the system is outside its scope or group).
  const reached = control.delivered_via === 'organisation' || control.delivered_via === 'group';
  const status = reached ? control.system_status : null;
  const title = reached
    ? `Delivered ${mode}: it counts on this system with the control's own status (${status}). Change it on the control's page.`
    : control.delivery === 'organisation'
      ? `Delivered ${mode}, but this system is outside where it applies, so it does not count here.`
      : `Delivered ${mode}, but none of its people groups is on this system, so it does not count here.`;
  return (
    <Link className={reached ? styles.chip : styles.chipNotHere} to={`/controls/${control.id}`} title={title}>
      {mode} · {reached ? status : 'not here'}
    </Link>
  );
}
