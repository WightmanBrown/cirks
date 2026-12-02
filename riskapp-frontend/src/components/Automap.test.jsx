// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: Automap (docs/automap.md). The page's own box is highlighted; a box
// opens its main page; a box the role cannot open is not a link but stays in
// the drawing; a page with no box shows the whole drawing; the side bar lists
// the lines with a pip each; folding is remembered per person.
// Run this file alone: npx vitest run src/components/Automap.test.jsx
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { vi } from 'vitest';

let caps = new Set(['systems.read', 'risk_heatmap.read', 'threats.read', 'controls.read']);
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ hasCapability: (c) => caps.has(c) }),
}));
vi.mock('../context/HelpContext', () => ({
  useHelp: () => ({ help: () => null, drafts: true, editMode: false, canEditHelp: false, ensureKey: vi.fn(), saveHelp: vi.fn() }),
}));

import { Automap, useAutomap } from './Automap';

function Where() { return <p data-testid="where">{useLocation().pathname}</p>; }
const show = (path, view = 'drawn') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes><Route path="*" element={<><Automap view={view} setView={vi.fn()} /><Where /></>} /></Routes>
  </MemoryRouter>,
);
const box = (c, id) => c.querySelector(`[data-box="${id}"]`);

beforeEach(() => { caps = new Set(['systems.read', 'risk_heatmap.read', 'threats.read', 'controls.read']); localStorage.clear(); });

test("a system's page highlights the System box, and a box opens its main page", () => {
  const { container } = show('/systems/abc');
  expect(box(container, 'system').getAttribute('aria-current')).toBe('page');
  expect(screen.getByText('System and what it connects to')).toBeInTheDocument();
  fireEvent.click(box(container, 'risk'));
  expect(screen.getByTestId('where').textContent).toBe('/risks/current');
});

test('a box the role cannot open stays in the drawing but is not a link, and says so when chosen', () => {
  const { container } = show('/systems');
  const closed = box(container, 'security-standard');
  expect(closed.tagName.toLowerCase()).toBe('g');
  expect(closed.getAttribute('role')).toBe('button');
  expect(box(container, 'control-library').tagName.toLowerCase()).toBe('a');
  fireEvent.click(closed);
  expect(screen.getByText('Your role does not open this page.')).toBeInTheDocument();
  expect(screen.getByTestId('where').textContent).toBe('/systems');
});

test('the side bar lists lines in and out, each with a pip', () => {
  show('/systems');
  expect(screen.getByRole('heading', { name: 'Lines in from' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Lines out to' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'About Threat and its link to System' })).toBeInTheDocument();
});

test('Control objective opens the Control library, and an objective page highlights it', () => {
  const { container } = show('/controls/xyz');
  expect(box(container, 'control-objective').getAttribute('aria-current')).toBe('page');
  expect(box(container, 'control-objective').getAttribute('href')).toBe('/controls');
});

test('a page with no box shows the whole drawing, nothing highlighted and no view buttons', () => {
  const { container } = show('/reporting');
  expect(container.querySelector('[aria-current="page"]')).toBeNull();
  expect(screen.getByText('The CIRKS model', { selector: 'h2 span' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Neighbours' })).toBeNull();
});

test('Neighbours draws the box and only its neighbours', () => {
  const { container } = show('/threats', 'neighbours');
  const ids = [...container.querySelectorAll('[data-box]')].map((b) => b.dataset.box).sort();
  // As drawn: Threat → System and Threat → Control objective.
  expect(ids).toEqual(['control-objective', 'system', 'threat']);
});

test('folding is remembered for the person; the meeting secretary starts folded', () => {
  const a = renderHook(() => useAutomap({ id: 'p1', role: 'ciso' }));
  expect(a.result.current.folded).toBe(false);
  act(() => a.result.current.setFolded(true));
  expect(renderHook(() => useAutomap({ id: 'p1', role: 'ciso' })).result.current.folded).toBe(true);
  expect(renderHook(() => useAutomap({ id: 'p2', role: 'meeting_secretary' })).result.current.folded).toBe(true);
});
