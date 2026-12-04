// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// tour/steps.js — the steps of the first-sign-in tour (components/Tour.jsx,
// docs/tour.md, issue #407), in the order they are shown.
//
// The order follows how the model is built (what you hold, where it is
// processed, what threatens it, the result, what brings it down), then what
// comes out of it. Most steps point at a box in Automap, so the tour teaches
// the same drawing people use to get about (owner, 2026-12-04: Automap only).
//
// Each step:
//   id       stable name, used in the help key and the tests
//   helpKey  the help text (title and body) in help/defaults/tour.js; written
//            literally here so help/defaults.test.js finds it
//   box      an Automap box to point at (automap/boxes.js), or
//   target   a data-tour marker on the page (data-tour="…"), or neither: a
//            centred card
//   also     a second Automap box the step leads on to (an arrow runs to it)
//   path     the page the step is shown on; the tour opens it
//   cap      the capability needed to open that page (as the menu asks); a
//            person without it sees the step as a centred card, in place
//   where    what is being pointed at, in words, for a screen reader
//   when     (user) => boolean; the step is left out when it says false
//
// tour.test.js checks every box is in the drawing and every marker is written
// in the source, so a redesign cannot silently leave the arrow pointing at
// nothing.

// Steps that point at Automap are shown on the dashboard, where Automap draws
// the whole model with nothing dimmed. Every signed-in person can open it.
const MAP = '/dashboard';

export const TOUR_STEPS = [
  { id: 'information-asset', helpKey: 'tour.step.information-asset', box: 'information-asset', path: MAP,
    where: 'the Information asset box in Automap, at the top of the page' },
  { id: 'system', helpKey: 'tour.step.system', box: 'system', also: 'business-service', path: MAP,
    where: 'the System box in Automap, with an arrow on to the Business service box' },
  { id: 'threat', helpKey: 'tour.step.threat', box: 'threat', path: MAP,
    where: 'the Threat box in Automap' },
  { id: 'risk', helpKey: 'tour.step.risk', box: 'risk', path: MAP,
    where: 'the Risk box in Automap' },
  { id: 'control', helpKey: 'tour.step.control', box: 'control-library', path: MAP,
    where: 'the Control library box in Automap' },
  { id: 'risk-register', helpKey: 'tour.step.risk-register', target: 'risk-register', path: '/risks/current', cap: 'risk_heatmap.read',
    where: 'the title of the Current Risk Summary page' },
  { id: 'asset-register', helpKey: 'tour.step.asset-register', target: 'asset-register', path: '/assets', cap: 'assets.read',
    where: 'the title of the Information Assets page' },
  { id: 'change-role', helpKey: 'tour.step.change-role', target: 'change-role',
    where: 'the Change Role button in the top bar',
    when: (user) => (user?.roles?.length || 0) > 1 },
  { id: 'finish', helpKey: 'tour.step.finish' },
];

// The opening card's help key ("Take a quick tour?").
export const TOUR_INTRO = { helpKey: 'tour.intro' };

// The steps this person is shown, in order.
export function stepsFor(user) {
  return TOUR_STEPS.filter((s) => !s.when || s.when(user));
}

// The CSS selector for what a step points at, or null for a centred card.
export function selectorFor(step) {
  if (step.box) return `#automap [data-box="${step.box}"]`;
  if (step.target) return `[data-tour="${step.target}"]`;
  return null;
}
