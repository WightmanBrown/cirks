// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: FoldChevron, THE mark beside anything that folds. It says shut or
// open, is hidden from screen readers (the control says it), and no fold in the
// app draws the old small ▸/▾ characters any more.
// Run this file alone: npx vitest run src/components/FoldChevron.test.jsx
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from '@testing-library/react';
import FoldChevron from './FoldChevron';

test('shut points right, open points down, and it is decorative', () => {
  const { container, rerender } = render(<FoldChevron />);
  const svg = container.querySelector('svg');
  expect(svg.dataset.fold).toBe('shut');
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  rerender(<FoldChevron open />);
  expect(container.querySelector('svg').dataset.fold).toBe('open');
});

test('no fold draws the old ▸/▾ characters', () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), '..');
  const walk = (d) => readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(jsx?|css)$/.test(n) && !/\.test\.jsx?$/.test(n) ? [p] : [];
  });
  const code = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|\*).*$/gm, '');
  const found = walk(src).filter((p) => /[▸▾]/.test(code(readFileSync(p, 'utf8'))));
  expect(found.map((p) => p.slice(src.length + 1))).toEqual([]);
});
