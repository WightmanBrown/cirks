// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// Draft help text — see index.js.
//
// This file: the first-sign-in tour (components/Tour.jsx, tour/steps.js,
// docs/tour.md). One entry for the opening card and one per step: the title is
// the card's heading, the body is what it says. An administrator can reword any
// of them in the help editor, like other help text; the keys are written in
// tour/steps.js, which is where help/defaults.test.js finds them.
//
// The wording was checked against the model (issue #407): impact comes from the
// system's most valuable information asset, likelihood × impact is worked out
// for confidentiality, integrity and availability, and a verified security
// action lowers likelihood, never impact. Keep it true if you change it.
export default {
  'tour.intro': { title: 'Take a quick tour?', body: 'Organisations have limited resources to protect what matters most. CIRKS turns the lists you already have (information assets, software, systems) into a picture of your information risk, so you know where to act.' },
  'tour.step.information-asset': { title: 'Information assets', body: 'Many organisations keep a spreadsheet of their main information assets. In CIRKS, they go here.' },
  'tour.step.system': { title: 'Systems', body: 'Systems are where information assets are processed to deliver your business services. A system is a high-level idea: it may be many servers, or a team of people. Risks are always assessed against a system.' },
  'tour.step.threat': { title: 'Threats', body: 'Threats are the bad things that can happen to your systems, from many sources. CIRKS starts with a standard set, and you can add your own.' },
  'tour.step.risk': { title: 'Risks', body: 'A risk is a threat acting on a system. Its impact comes from the most valuable information asset that system holds; its likelihood is how probable it is that the threat succeeds. Likelihood × impact gives the risk level, worked out separately for confidentiality, integrity and availability.' },
  'tour.step.control': { title: 'Controls', body: "Controls stop threats succeeding. Where a control is missing or not working on a system, a security action puts it right, and once the action is verified the risk's likelihood comes down." },
  'tour.step.risk-register': { title: 'Your risk register', body: 'This is your risk register.' },
  'tour.step.asset-register': { title: 'Your information asset register', body: 'This is your information asset register.' },
  'tour.step.change-role': { title: 'Change role', body: 'You hold more than one role. Switch here to see CIRKS as each of them sees it.' },
  'tour.step.finish': { title: "That's the tour", body: 'Try adding a system or a threat. You can replay this tour from the Help menu in the top bar.' },
};
