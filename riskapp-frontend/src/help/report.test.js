// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: the links "Report a bug" and "Suggest a change" open (help/report.js,
// issue #410). Above all, THE RULE: only the page's fixed name and route
// pattern, the version, the role and the browser go into a report — never the
// real address, its record id or query, nor anything shown on the page.
import { pageFor } from './pages';
import { contextLines, githubIssueUrl, mailtoUrl, serviceDeskUrl, browserName } from './report';

const REPO = 'https://github.com/WightmanBrown/cirks';
const env = { version: '1.7.0', role: 'risk_analyst', browser: 'Firefox 140', window: '1440 × 900' };

// A real address with a record id, search words and a fragment, as the
// browser would have it. Only its pathname ever reaches pageFor.
const address = new URL('https://cirks.example.org/risks/7c0ffee0-1234-4abc-9def-000000000042?q=payroll+ransomware#why');
const page = pageFor(address.pathname);
const SECRETS = ['7c0ffee0', '000000000042', 'payroll', 'ransomware', '#why', 'cirks.example.org'];

// Every link a report can open, for bug and feature, about this page.
function everyLink() {
  return ['bug', 'feature'].flatMap(kind => [
    githubIssueUrl({ repo: REPO, kind, page, env }),
    mailtoUrl({ email: 'cirks@wightmanbrown.ltd.uk', kind, page, env }),
    serviceDeskUrl({ url: 'https://desk.example.org/new', kind, page, env }),
  ]);
}

test('no link carries the record id, the search words, the fragment or the host', () => {
  for (const link of everyLink()) {
    const decoded = decodeURIComponent(link.replace(/\+/g, ' '));
    for (const secret of SECRETS) expect(decoded).not.toContain(secret);
    expect(decoded).toContain('/risks/:id');
  }
});

test('the context is the page, version, role, browser and window — nothing else', () => {
  expect(contextLines({ page, env })).toEqual([
    'Page: Risk (/risks/:id)',
    'CIRKS version: 1.7.0',
    'Signed in as: risk analyst',
    'Browser: Firefox 140',
    'Window: 1440 × 900',
  ]);
  expect(contextLines({ page: null, env: { version: null } })).toEqual(['CIRKS version: not known']);
});

test('a bug opens the bug form with version, steps and context filled in', () => {
  const u = new URL(githubIssueUrl({ repo: REPO, kind: 'bug', page, env }));
  expect(u.origin + u.pathname).toBe(`${REPO}/issues/new`);
  expect(u.searchParams.get('template')).toBe('bug_report.yml');
  expect(u.searchParams.get('title')).toBe('Bug: Risk page: ');
  expect(u.searchParams.get('version')).toBe('1.7.0');
  expect(u.searchParams.get('steps')).toBe('1. Signed in as the risk analyst\n2. On the Risk page (/risks/:id)\n3. ');
  expect(u.searchParams.get('logs')).toContain('Browser: Firefox 140');
});

test('a suggestion opens the feature form with the context in "What problem does this solve?"', () => {
  const u = new URL(githubIssueUrl({ repo: REPO, kind: 'feature', page: null, env }));
  expect(u.searchParams.get('template')).toBe('feature_request.yml');
  expect(u.searchParams.get('title')).toBe('Suggestion: ');
  expect(u.searchParams.get('problem')).toMatch(/^CIRKS version: 1\.7\.0\n/);
  expect(u.searchParams.has('version')).toBe(false);
});

test('the email has a subject and the context under a -- line, spaces as %20', () => {
  const link = mailtoUrl({ email: 'it.help@example.org', kind: 'bug', page, env });
  expect(link.startsWith('mailto:it.help@example.org?subject=Bug%3A%20Risk%20page&body=')).toBe(true);
  expect(link).not.toContain('+');
  expect(decodeURIComponent(link.split('body=')[1])).toContain('--\nPage: Risk (/risks/:id)\nCIRKS version: 1.7.0');
});

test('the service desk gets kind, page, path and version, keeping its own parameters', () => {
  const u = new URL(serviceDeskUrl({ url: 'https://desk.example.org/new?form=cirks', kind: 'feature', page, env }));
  expect(Object.fromEntries(u.searchParams)).toEqual({ form: 'cirks', kind: 'feature', page: 'Risk', path: '/risks/:id', version: '1.7.0' });
});

test('the browser in a few words', () => {
  expect(browserName('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('Firefox 140');
  expect(browserName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0')).toBe('Edge 141');
  expect(browserName('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15')).toBe('Safari 19');
  expect(browserName('Mozilla/5.0 (X11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36')).toBe('Chrome 141');
});

test('roles as people say them', async () => {
  const { roleName } = await import('./report');
  expect(roleName('ciso')).toBe('CISO');
  expect(roleName('soc_analyst')).toBe('SOC analyst');
  expect(roleName('information_asset_owner')).toBe('information asset owner');
});
