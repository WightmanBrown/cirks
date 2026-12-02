// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/SharedComponentChip.jsx — the chip shown in place of a per-system
// status picker for a component whose state is NOT set on this system: either
// it exists once for the organisation, or it is a part sitting on a security
// system. The chip shows the state and links to where it is changed.
// Default export used by: SystemSummaryCard, VulnerableComponentsDiagram,
// pages/SystemDetailPage.jsx, pages/RiskDetailPage.jsx. The helper isShared is
// imported by the same files to decide when to show the chip. isQuietOrgComponent
// is exported but today only its test uses it (no page imports it). No API calls.
//
// Fields read from a component row (from GET /systems/:id and the risk page):
//   instantiation    — 'organisational' when it exists once for the organisation (v137)
//   delivered_via    — 'organisation' when the objective is delivered once (SoA)
//   part_location    — 'service' when it is a security solution's part on a security system (v145)
//   security_system  — { id, name } of that security system
//   on_system        — whether the part is actually recorded on that security system
//   system_status / component_status — the state on this system / on the component itself
//   recorded         — whether THIS system records it (rather than it being implied)
import { Link } from 'react-router-dom';
import styles from './DeliveredControlChip.module.css';
import { componentStatusLabel } from '../utils/componentTypes';

// A component that exists ONCE for the organisation (v137, §5) — a policy, one
// team, one server room — has one state, set on the component itself, and every
// system that relies on it shows that state. So where a per-system state picker
// would be, it shows the shared state and links to where it is set.

// True when the component's state is not this system's to set: it is organisation-
// wide by instantiation or by SoA delivery, or it lives on a security system.
export function isShared(component) {
  return component?.instantiation === 'organisational' || component?.delivered_via === 'organisation'
    || component?.part_location === 'service';
}

// An organisation-wide component that is only IMPLIED on a system by a control,
// and is working, says nothing about that system — it is working everywhere
// (owner, 2026-10-02). Shown only when degraded or missing, or when the system
// records it (its network zone, its server room).
export function isQuietOrgComponent(c) {
  return !c.recorded && isShared(c) && (c.system_status ?? c.component_status) === 'operational';
}

// A part of a security solution that sits on a security system (v145) — the
// Wazuh manager, the SOC team — has its state recorded on THAT system, so this
// system shows it and links there rather than offering a picker of its own.
//
// Props:
//   component — the component row (fields above).
//   status    — optional state to show instead of the row's own.
// `shown` is the state in words, worded for the component's type
// (componentStatusLabel: e.g. a document is "published" rather than "operational").
export default function SharedComponentChip({ component, status }) {
  const shown = componentStatusLabel(component.component_type,
    status ?? component.system_status ?? component.component_status);
  // A part on a security system: link to that system. If it is not recorded
  // there it counts as missing everywhere, so say "not recorded" not its state.
  if (component.part_location === 'service' && component.security_system) {
    const where = component.security_system.name;
    return (
      <Link className={styles.chip} to={`/systems/${component.security_system.id}`}
        title={component.on_system
          ? `Recorded on ${where}, the security system that provides it: its state there (${shown}) applies to every system relying on it. Change it on ${where}.`
          : `Not recorded on ${where}, the security system it should be on, so it counts as missing everywhere that relies on it. Record it on ${where}.`}>
        on {where} · {component.on_system ? shown : 'not recorded'}
      </Link>
    );
  }
  // Otherwise organisation-wide: its state is set on the component's own page.
  return (
    <Link className={styles.chip} to={`/components/${component.id}`}
      title={`Exists once for the organisation: every system that relies on it shares this state (${shown}). Change it on the component's page.`}>
      organisation-wide · {shown}
    </Link>
  );
}
