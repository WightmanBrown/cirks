// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// ControlEffectivenessWidget — risk analyst dashboard tile: how many control
// objectives still await an effectiveness rating, linking to the control
// library. Registered in ROLE_WIDGETS in pages/DashboardPage.jsx.
// No props. API: getControls() (GET /controls); only its `summary.needs_rating`
// count is read, so the whole library is fetched for one number.
// All the drawing, loading and error handling is CountWidget's.
import { getControls } from '../api';
import { CountWidget } from './CountWidget';

export function ControlEffectivenessWidget() {
  return (
    <CountWidget
      title="Control Effectiveness"
      helpKey="widget.control_effectiveness"
      badge="ANALYST"
      fetchCount={async () => (await getControls()).summary.needs_rating}
      errorText="Could not load control data."
      singular="control awaiting effectiveness rating"
      plural="controls awaiting effectiveness rating"
      zeroText="All controls have been rated."
      to="/controls"
      linkLabel="Open control library →"
      clickable
    />
  );
}
