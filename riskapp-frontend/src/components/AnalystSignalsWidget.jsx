// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/AnalystSignalsWidget.jsx — the risk analyst's "Open Likelihood
// Signals" dashboard tile (ROLE_WIDGETS in pages/DashboardPage.jsx): a count
// drawn by CountWidget. No props. API call: getProbabilitySignals()
// (GET /operations/probability-signals); only its `count` is read.
import { getProbabilitySignals } from '../api';
import { CountWidget } from './CountWidget';

export function AnalystSignalsWidget() {
  return (
    <CountWidget
      title="Open Likelihood Signals"
      helpKey="widget.probability_signals"
      badge="ANALYST"
      fetchCount={async () => (await getProbabilitySignals()).count}
      errorText="Could not load likelihood signals."
      singular="signal awaiting resolution"
      plural="signals awaiting resolution"
    />
  );
}
