// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: Automap's data (docs/automap.md, "What it needs"). drawing.json still
// matches the owner's drawing; every box has a page that is a route in App.jsx;
// every page in the table finds its box; every box and line has help text.
// Run this file alone: npx vitest run src/automap/automap.test.js
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDrawing } from '../../scripts/readDrawing.js';
import drawing from './drawing.json';
import { BOXES, boxForPath, automapHelpKeys } from './boxes';
import { HELP_DEFAULTS } from '../help/defaults';

const here = dirname(fileURLToPath(import.meta.url));

test('drawing.json matches the drawing (run node scripts/automap-data.mjs after changing it)', () => {
  const svg = readFileSync(join(here, 'cirks-model.svg'), 'utf8');
  expect(readDrawing(svg, DOMParser)).toEqual(drawing);
});

test('every box in the drawing has a page, and every page a box in the drawing', () => {
  expect(Object.keys(BOXES).sort()).toEqual(Object.keys(drawing.boxes).sort());
});

test('every page a box opens or highlights is a route', () => {
  const app = readFileSync(join(here, '..', 'App.jsx'), 'utf8');
  const routes = new Set([...app.matchAll(/path="([^"]+)"/g)].map((m) => m[1]));
  const missing = Object.entries(BOXES).flatMap(([id, b]) => [b.path, ...b.also].filter((p) => !routes.has(p)).map((p) => `${id} ${p}`));
  expect(missing).toEqual([]);
});

test('every page in the table finds its own box', () => {
  for (const [id, b] of Object.entries(BOXES)) {
    // /controls is the library's; Control objective is found from an objective's page.
    if (id !== 'control-objective') expect(boxForPath(b.path)).toBe(id);
    for (const p of b.also) expect(boxForPath(p.replace(/:[a-zA-Z]+/g, 'abc'))).toBe(id);
  }
  expect(boxForPath('/controls/123')).toBe('control-objective');
  expect(boxForPath('/suppliers/control-sets')).toBe('supplier');
  expect(boxForPath('/systems/')).toBe('system');
});

test('a page with no box finds none, so the whole drawing is shown', () => {
  for (const p of ['/dashboard', '/reporting', '/scopes', '/risks/pending', '/admin/users', '/systemsx']) {
    expect(boxForPath(p)).toBeNull();
  }
});

test('every box and every line has help text: what it is, and why the two are linked', () => {
  const missing = automapHelpKeys(drawing).filter((k) => !HELP_DEFAULTS[k]?.body);
  expect(missing).toEqual([]);
});

test('the drawing uses only colours CIRKS has a token for', () => {
  const used = new Set([...Object.values(drawing.boxes), ...drawing.lines].map((x) => x.colour));
  expect([...used].filter((c) => !['amber', 'blue', 'red', 'teal', 'green', 'violet'].includes(c))).toEqual([]);
});
