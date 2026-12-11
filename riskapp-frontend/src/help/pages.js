// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// help/pages.js — the name of every signed-in page, by its route pattern, for
// the Help menu's bug reports and change requests (components/ReportDialog.jsx,
// docs/help-menu.md, issue #410).
//
// Why a list and not the page's own heading: a heading can name a record (a
// risk's title, a system's name), which is the organisation's data, and a
// GitHub issue is public. The route PATTERN (`/risks/:id`) and a fixed name
// ("Risk") say which page without saying which record.
//
// help/pages.test.js checks this list against the routes in App.jsx, so a new
// page without a name here fails the tests. Redirects (<Navigate>), /login,
// /unauthorized and / are left out: nobody reports from those inside CIRKS.
import { matchPath } from 'react-router-dom';

export const PAGE_NAMES = {
  '/select-role':                'Change role',
  '/account':                    'My account',
  '/dashboard':                  'Dashboard',
  '/knowledge':                  'Knowledge search',
  '/knowledge/graph/:type/:id':  'Knowledge graph',

  '/risks/current':              'Current risks',
  '/risks/future':               'New risks',
  '/risks/difficulty':           'Attacker capability',
  '/risks/pending':              'Pending review',
  '/risks/:id':                  'Risk',
  '/threats':                    'Threats',
  '/threats/:id':                'Threat',
  '/actions':                    'Security actions',
  '/actions/:id':                'Security action',
  '/remediation':                'Remediation roll-up',
  '/exceptions':                 'Security exceptions',
  '/findings':                   'Assurance findings',
  '/impact-tables':              'Impact tables',
  '/impact-tables/:id':          'Impact table',
  '/acceptance-queue':           'Acceptance queue',
  '/meetings':                   'All meetings',
  '/meetings/plan':              'Plan meeting',
  '/meetings/:id':               'Meeting',
  '/meetings/:id/pack':          'Meeting pack',
  '/meetings/:id/run':           'Run meeting',
  '/swg/minutes/:id':            'Published minutes',

  '/departments':                'Organisation',
  '/departments/:id':            'Department',
  '/departments/:id/services':   'Department set-up',
  '/services':                   'Business services',
  '/services/:id':               'Business service',
  '/assets':                     'Information assets',
  '/assets/new':                 'New information asset',
  '/assets/:id':                 'Information asset',
  '/systems':                    'Systems',
  '/systems/new':                'New system',
  '/systems/:id':                'System',
  '/suppliers':                  'Suppliers',
  '/suppliers/control-sets':     'Supplier control sets',
  '/suppliers/:id':              'Supplier',
  '/people-groups':              'People & groups',
  '/processes':                  'Processes',
  '/technology':                 'Technology components',
  '/facilities':                 'Facilities',
  '/components/:id':             'System component',

  '/controls':                   'Control library',
  '/controls/:id':               'Control',
  '/soa':                        'Statement of Applicability',
  '/soa/:framework':             'Statement of Applicability',
  '/scopes':                     'Scopes',
  '/review-cycles':              'Review cycles',
  '/scopes/:id':                 'Scope',
  '/policies-documents':         'Policies & documents',
  '/security-solutions':         'Security solutions',
  '/security-solutions/new':     'New security solution',
  '/security-solutions/:id':     'Security solution',
  '/security-solution-patterns': 'Security solution patterns',
  '/system-patterns':            'System patterns',
  '/security-pattern-triggers':  'Security pattern triggers',
  '/architecture-patterns':      'Standard builds',
  '/setup/control-sets':         'Objectives & standards',

  '/admin/risk-appetite':        'Risk appetite',
  '/admin/users':                'Account management',
  '/admin/rbac':                 'Access control',
  '/admin/audit':                'Audit log',
  '/admin/api-keys':             'API keys',
  '/admin/help':                 'Help content',
  '/admin/colours':              'Colours & fonts',
  '/siro/cycles':                'SIRO review cycles',
  '/siro/cycles/:id':            'SIRO review cycle',

  '/reporting':                  'Insights',
  '/reporting/siro':             'SIRO report',
  '/reporting/board':            'Board summary',
  '/reporting/ciso':             'CISO report',
  '/reporting/department':       'My department',
  '/reporting/systems':          'My systems',
  '/reporting/systems/:id':      'System report',
  '/reporting/analyst':          'My work',
  '/reporting/unknown':          'Unknown risk',
  '/reporting/coverage':         'Coverage question',
  '/reporting/exposure':         'Exposure question',
  '/reporting/decisions':        'Decisions question',
  '/reporting/quality':          'Quality question',
  '/reporting/standard':         'Standard question',
  '/reporting/work':             'Work question',
  '/reporting/changes':          'Changes question',
  '/reporting/owners':           'Who owns what',
  '/reporting/team':             'Security team',
  '/reporting/audit':            'Audit readiness',
  '/reporting/record':           'Is the record current?',
};

// Which page is this address? Returns { pattern, name } for the best match, or
// null for an address not in the list. Only the path is looked at: the query
// string and #fragment are never passed in (they can carry search words).
// When two patterns match (/meetings/plan and /meetings/:id) the one with
// fewer `:` parts wins, as React Router itself ranks them.
export function pageFor(pathname) {
  let best = null;
  for (const pattern of Object.keys(PAGE_NAMES)) {
    if (!matchPath({ path: pattern, end: true }, pathname)) continue;
    const params = (pattern.match(/:/g) || []).length;
    if (!best || params < best.params) best = { pattern, params };
  }
  return best ? { pattern: best.pattern, name: PAGE_NAMES[best.pattern] } : null;
}
