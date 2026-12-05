// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: the first-sign-in tour (components/Tour.jsx, docs/tour.md, issue
// #407), through the real Shell and Automap. Offered once; Not now, Escape and
// Finish stop it being offered again; Take the tour (Help menu) replays it; each step
// points at its box or marker, opening the step's page; a step whose page the
// role cannot open is a centred card; Automap is unfolded for the tour and put
// back as it was.
// Run this file alone: npx vitest run src/components/Tour.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { vi } from 'vitest';

let who;
let caps;
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: who, logout: vi.fn(), hasCapability: (c) => caps.has(c), capabilitiesReady: true }),
}));
vi.mock('../context/HelpContext', () => ({
  useHelp: () => ({ canEditHelp: false, editMode: false, setEditMode: vi.fn(), help: () => null, drafts: true, ensureKey: vi.fn() }),
}));
vi.mock('../api', () => ({
  getMenuMode: vi.fn(async () => ({ menu_mode: 'full', chosen: null, role_default: 'full' })),
  putMenuMode: vi.fn(),
  getHelpMenu: vi.fn(async () => ({ version: '1.7.0', docs_url: 'https://docs.example/', source_url: null,
    reports: { to: 'off', github_repo: null, url: null, email: null } })),
}));

import { Shell } from './Shell';
import { resetMenuModeCache } from '../hooks/useMenuMode';

function Where() { return <p data-testid="where">{useLocation().pathname}</p>; }
const page = (inner) => <Shell>{inner}<Where /></Shell>;
const show = (path = '/dashboard') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/dashboard" element={page(<p>dashboard</p>)} />
      <Route path="/risks/current" element={page(<h1 data-tour="risk-register">Current Risk Summary</h1>)} />
      <Route path="/assets" element={page(<h1 data-tour="asset-register">Information Assets</h1>)} />
      <Route path="/systems" element={page(<p>systems</p>)} />
    </Routes>
  </MemoryRouter>,
);
const card = () => screen.queryByRole('dialog');
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
const stepIs = async (id) => waitFor(() => expect(card().getAttribute('data-step')).toBe(id));

beforeEach(() => {
  who = { id: 'u1', role: 'ciso', roles: ['ciso'], email: 'c@x' };
  caps = new Set(['risk_heatmap.read', 'assets.read', 'systems.read', 'threats.read', 'controls.read']);
  localStorage.clear();
  sessionStorage.clear();
  resetMenuModeCache?.();
});

test('a new person is offered the tour once; Not now stops it being offered again', async () => {
  const first = show();
  await waitFor(() => expect(card()).toBeInTheDocument());
  expect(screen.getByText('Take a quick tour?')).toBeInTheDocument();
  click('Not now');
  expect(card()).toBeNull();
  first.unmount();
  show();
  await screen.findByText('dashboard');
  expect(card()).toBeNull();
});

test('Take the tour, in the Help menu, replays it', async () => {
  localStorage.setItem('cirks.tour.u1', JSON.stringify({ seen: true }));
  show();
  await screen.findByText('dashboard');
  expect(card()).toBeNull();
  click('Help');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Take the tour' }));
  expect(screen.getByText('Take a quick tour?')).toBeInTheDocument();
});

test('the steps point at their Automap boxes on the dashboard, opening it first', async () => {
  show('/systems');
  await waitFor(() => expect(card()).toBeInTheDocument());
  click('Start tour');
  await stepIs('information-asset');
  expect(screen.getByTestId('where').textContent).toBe('/dashboard');
  expect(card().getAttribute('data-pointing')).toBe('true');
  expect(screen.getByText('Information assets')).toBeInTheDocument();
  expect(screen.getByText(/Pointing at the Information asset box/)).toBeInTheDocument();
  click('Next');
  await stepIs('system');
  expect(card().getAttribute('data-pointing')).toBe('true');
  click('Back');
  await stepIs('information-asset');
});

test("a step opens its page and points at the page's marker", async () => {
  sessionStorage.setItem('cirks.tour.u1.run', JSON.stringify({ step: 4, restoreFolded: false }));
  show();
  await stepIs('control');
  click('Next');
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/risks/current'));
  await stepIs('risk-register');
  expect(card().getAttribute('data-pointing')).toBe('true');
});

test('a step whose page the role cannot open is a centred card, in place', async () => {
  caps.delete('assets.read');
  sessionStorage.setItem('cirks.tour.u1.run', JSON.stringify({ step: 6, restoreFolded: false }));
  show('/risks/current');
  await stepIs('asset-register');
  expect(screen.getByTestId('where').textContent).toBe('/risks/current');
  expect(card().getAttribute('data-pointing')).toBe('false');
  expect(screen.getByText('Your role does not open this page.')).toBeInTheDocument();
});

test('the Change Role step appears only for someone holding more than one role', async () => {
  sessionStorage.setItem('cirks.tour.u1.run', JSON.stringify({ step: 6, restoreFolded: false }));
  const one = show('/assets');
  await stepIs('asset-register');
  click('Next');
  await stepIs('finish');
  one.unmount();

  who = { ...who, roles: ['ciso', 'siro'] };
  sessionStorage.setItem('cirks.tour.u1.run', JSON.stringify({ step: 6, restoreFolded: false }));
  show('/assets');
  await stepIs('asset-register');
  click('Next');
  await stepIs('change-role');
  expect(card().getAttribute('data-pointing')).toBe('true');
});

test('Finish ends the tour and it is not offered again', async () => {
  sessionStorage.setItem('cirks.tour.u1.run', JSON.stringify({ step: 7, restoreFolded: false }));
  show('/assets');
  await stepIs('finish');
  click('Finish');
  expect(card()).toBeNull();
  expect(JSON.parse(localStorage.getItem('cirks.tour.u1'))).toEqual({ seen: true });
});

test('the arrow keys step through it, and Escape ends it with Automap put back as it was', async () => {
  localStorage.setItem('cirks.automap.u1', JSON.stringify({ folded: true }));
  show();
  await waitFor(() => expect(card()).toBeInTheDocument());
  expect(document.getElementById('automap')).toBeNull();
  click('Start tour');
  await stepIs('information-asset');
  await waitFor(() => expect(document.getElementById('automap')).not.toBeNull());
  fireEvent.keyDown(document, { key: 'ArrowRight' });
  await stepIs('system');
  fireEvent.keyDown(document, { key: 'ArrowLeft' });
  await stepIs('information-asset');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(card()).toBeNull();
  await waitFor(() => expect(document.getElementById('automap')).toBeNull());
  expect(JSON.parse(localStorage.getItem('cirks.tour.u1'))).toEqual({ seen: true });
});

test('the card is a labelled dialog that takes the focus', async () => {
  show();
  await waitFor(() => expect(card()).toBeInTheDocument());
  expect(card()).toHaveAttribute('aria-modal', 'true');
  expect(screen.getByRole('dialog', { name: 'Take a quick tour?' })).toBeInTheDocument();
  await waitFor(() => expect(document.activeElement).toBe(card()));
});
