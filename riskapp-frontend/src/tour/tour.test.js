// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: the tour's steps (tour/steps.js) still point at something real. Every
// Automap box a step names is in the drawing, every data-tour marker a step
// names is written in the source, every step's page is a route, and every
// step has help text. So a redesign cannot silently leave the tour's arrow
// pointing at nothing (issue #407).
// Run this file alone: npx vitest run src/tour/tour.test.js
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import drawing from '../automap/drawing.json';
import { BOXES } from '../automap/boxes';
import { HELP_DEFAULTS } from '../help/defaults';
import { TOUR_STEPS, TOUR_INTRO, stepsFor, selectorFor } from './steps';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.jsx?$/.test(name) && !/\.test\.jsx?$/.test(name) ? [p] : [];
  });
}

test('every Automap box a step points at is in the drawing', () => {
  const missing = TOUR_STEPS.flatMap((s) => [s.box, s.also]).filter(Boolean)
    .filter((b) => !drawing.boxes[b] || !BOXES[b]);
  expect(missing).toEqual([]);
});

test('every data-tour marker a step points at is written in the source', () => {
  const text = sourceFiles(SRC).filter((f) => !f.endsWith(join('tour', 'steps.js')))
    .map((f) => readFileSync(f, 'utf8')).join('\n');
  // Written literally (data-tour="x") or as the result of a choice ('x').
  const missing = TOUR_STEPS.filter((s) => s.target)
    .filter((s) => !text.includes(`data-tour="${s.target}"`) && !new RegExp(`data-tour=\\{[^}]*'${s.target}'`).test(text))
    .map((s) => s.target);
  expect(missing).toEqual([]);
});

test("every step's page is a route", () => {
  const app = readFileSync(join(SRC, 'App.jsx'), 'utf8');
  const routes = new Set([...app.matchAll(/path="([^"]+)"/g)].map((m) => m[1]));
  expect(TOUR_STEPS.filter((s) => s.path && !routes.has(s.path)).map((s) => s.path)).toEqual([]);
});

test('every step, and the opening card, has a title and words', () => {
  const bad = [TOUR_INTRO, ...TOUR_STEPS].map((s) => s.helpKey)
    .filter((k) => !HELP_DEFAULTS[k]?.title || !HELP_DEFAULTS[k]?.body);
  expect(bad).toEqual([]);
});

test('a step that points at something says what, for a screen reader', () => {
  expect(TOUR_STEPS.filter((s) => selectorFor(s) && !s.where).map((s) => s.id)).toEqual([]);
});

test('the Change Role step is shown only to someone holding more than one role', () => {
  expect(stepsFor({ roles: ['ciso'] }).map((s) => s.id)).not.toContain('change-role');
  expect(stepsFor({ roles: ['ciso', 'siro'] }).map((s) => s.id)).toContain('change-role');
});

test('the step ids are unique, and the tour ends on its closing card', () => {
  const ids = TOUR_STEPS.map((s) => s.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(selectorFor(TOUR_STEPS[TOUR_STEPS.length - 1])).toBeNull();
});
