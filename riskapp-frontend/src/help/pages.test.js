// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: the page names a bug report or change request may carry (help/pages.js,
// issue #410). The list must name every signed-in page in App.jsx and nothing
// else, so a new page cannot be added without a name for reports.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGE_NAMES, pageFor } from './pages';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

// The routes App.jsx draws a page for: every path="…" whose element is not a
// redirect (<Navigate>), less the ones nobody reports from inside CIRKS.
function appPages() {
  const app = readFileSync(join(SRC, 'App.jsx'), 'utf8');
  const out = new Set();
  for (const m of app.matchAll(/path="([^"]+)"\s+element=\{\s*<(\w+)/g)) {
    if (m[2] !== 'Navigate') out.add(m[1]);
  }
  for (const p of ['/login', '/unauthorized', '/', '*']) out.delete(p);
  return out;
}

test('every signed-in page in App.jsx has a name, and every name is a page', () => {
  const pages = appPages();
  const named = new Set(Object.keys(PAGE_NAMES));
  expect([...pages].filter(p => !named.has(p))).toEqual([]);
  expect([...named].filter(p => !pages.has(p))).toEqual([]);
});

test('an address gives the pattern and name, never the record', () => {
  expect(pageFor('/risks/9f1c2d3e-0000-4000-8000-000000000001')).toEqual({ pattern: '/risks/:id', name: 'Risk' });
  expect(pageFor('/dashboard')).toEqual({ pattern: '/dashboard', name: 'Dashboard' });
  expect(pageFor('/knowledge/graph/system/42')).toEqual({ pattern: '/knowledge/graph/:type/:id', name: 'Knowledge graph' });
});

test('a fixed page beats a pattern that would also match it', () => {
  expect(pageFor('/meetings/plan').pattern).toBe('/meetings/plan');
  expect(pageFor('/assets/new').pattern).toBe('/assets/new');
  expect(pageFor('/risks/current').pattern).toBe('/risks/current');
  expect(pageFor('/suppliers/control-sets').pattern).toBe('/suppliers/control-sets');
});

test('an address not in the list has no name', () => {
  expect(pageFor('/no/such/page')).toBeNull();
});
