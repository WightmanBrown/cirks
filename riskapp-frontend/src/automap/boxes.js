// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// automap/boxes.js — what each box in the drawing opens, which pages highlight
// it, and the capability that opens it (docs/automap.md, "Boxes and pages").
//
// A box opens a MAIN page, exactly as its menu entry does, never a record
// (owner, 2026-12-01). `also` lists the other addresses on which the box is
// the one highlighted: a record's page, a second list. `cap` is the
// capability the menu uses for the same page (Shell.jsx NAV_GROUPS); null means
// every signed-in person. `menu` names where the page sits in the menu.
//
// automap.test.js checks that every box in the drawing is here, every page
// here is a route in App.jsx, and every line in the drawing has a reason.

export const BOXES = {
  'system':                     { path: '/systems',        also: ['/systems/:id', '/systems/new'], cap: 'systems.read',      menu: 'Business Architecture' },
  'risk':                       { path: '/risks/current',  also: ['/risks/future', '/risks/:id'],  cap: 'risk_heatmap.read', menu: 'Risk Management' },
  'threat':                     { path: '/threats',        also: ['/threats/:id'],                 cap: 'threats.read',      menu: 'Risk Management' },
  'information-asset':          { path: '/assets',         also: ['/assets/:id'],                  cap: 'assets.read',       menu: 'Business Architecture' },
  'impact-tables':              { path: '/impact-tables',  also: ['/impact-tables/:id'],           cap: 'bil.read',          menu: 'Risk Management' },
  'business-service':           { path: '/services',       also: ['/services/:id'],                cap: 'services.read',     menu: 'Business Architecture' },
  'department':                 { path: '/departments',    also: ['/departments/:id', '/departments/:id/services'], cap: null, menu: 'Business Architecture' },
  'user-roles':                 { path: '/admin/rbac',     also: [],                               cap: 'admin.manage',      menu: 'Admin' },
  'supplier':                   { path: '/suppliers',      also: ['/suppliers/control-sets', '/suppliers/:id'], cap: 'suppliers.read', menu: 'Business Architecture' },
  'security-exception':         { path: '/exceptions',     also: [],                               cap: 'exceptions.read',   menu: 'Risk Management' },
  'security-action':            { path: '/actions',        also: ['/actions/:id'],                 cap: 'actions.read',      menu: 'Risk Management' },
  'security-meeting':           { path: '/meetings',       also: ['/meetings/plan', '/meetings/:id'], cap: 'meetings.read',  menu: 'Risk Management' },
  'assurance-finding':          { path: '/findings',       also: [],                               cap: 'findings.read',     menu: 'Risk Management' },
  'system-pattern':             { path: '/system-patterns', also: [],                              cap: 'controls.read',     menu: 'Business Architecture' },
  'standard-build':             { path: '/architecture-patterns', also: [],                        cap: 'controls.read',     menu: 'Business Architecture' },
  'security-pattern-trigger':   { path: '/security-pattern-triggers', also: [],                    cap: 'controls.read',     menu: 'Security Controls' },
  'security-solution':          { path: '/security-solutions', also: ['/security-solutions/new', '/security-solutions/:id'], cap: 'controls.read', menu: 'Security Controls' },
  'security-solution-pattern':  { path: '/security-solution-patterns', also: [],                   cap: 'controls.read',     menu: 'Security Controls' },
  'control-library':            { path: '/controls',       also: [],                               cap: 'controls.read',     menu: 'Security Controls' },
  // Control objective has no list of its own (owner, 2026-12-02: kept a box of
  // its own, as drawn), so it opens the Control library; an objective's page
  // highlights it.
  'control-objective':          { path: '/controls',       also: ['/controls/:id'],                cap: 'controls.read',     menu: 'Security Controls' },
  'statement-of-applicability': { path: '/soa',            also: ['/soa/:framework'],                               cap: 'controls.read',     menu: 'Security Controls' },
  'security-standard':          { path: '/setup/control-sets', also: [],                           cap: 'controls.import',   menu: 'Setup' },
  'technology-component':       { path: '/technology',     also: [],                               cap: 'components.read',   menu: 'Business Architecture' },
  'people-component':           { path: '/people-groups',  also: [],                               cap: 'components.read',   menu: 'Business Architecture' },
  'process-component':          { path: '/processes',      also: [],                               cap: 'components.read',   menu: 'Business Architecture' },
  'facility-component':         { path: '/facilities',     also: [],                               cap: 'components.read',   menu: 'Business Architecture' },
  'document-component':         { path: '/policies-documents', also: [],                           cap: 'components.read',   menu: 'Security Controls' },
};

// Does an address match a pattern such as /systems/:id? Exact otherwise.
function matches(pattern, pathname) {
  const p = pattern.split('/');
  const a = pathname.replace(/\/+$/, '').split('/');
  return p.length === a.length && p.every((part, i) => part.startsWith(':') ? a[i] !== '' : part === a[i]);
}

// Pages of their own that a record's pattern would otherwise catch
// (/risks/pending looks like /risks/:id). They have no box.
const NO_BOX = ['/risks/pending'];

// The box highlighted on this address, or null (the page has no box: the
// whole drawing is shown with nothing highlighted). A box's own page wins over
// another box's `also`, and `also` is read in the table's order, so
// /suppliers/control-sets is the Supplier box rather than a supplier's page.
export function boxForPath(pathname) {
  if (NO_BOX.includes(pathname.replace(/\/+$/, ''))) return null;
  const ids = Object.keys(BOXES);
  // Control library and Control objective share /controls: the list is the library's.
  return ids.find((id) => BOXES[id].path === pathname.replace(/\/+$/, ''))
    || ids.find((id) => BOXES[id].also.some((p) => matches(p, pathname)))
    || null;
}

// Every help key Automap uses: a description per box (automap.<box>) and a
// reason per line (automap.<from>.<to>), read from both ends. help/defaults.test.js
// adds these to the keys it finds written in the source, since they are built
// from the drawing rather than written out.
export function automapHelpKeys(drawing) {
  return [
    ...Object.keys(drawing.boxes).map((id) => `automap.${id}`),
    ...drawing.lines.map((l) => `automap.${l.from}.${l.to}`),
  ];
}
