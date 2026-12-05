// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: the Help menu (components/HelpMenu.jsx, components/ReportDialog.jsx,
// docs/help-menu.md, issue #410), through the real Shell. What the menu holds
// and for whom; the keyboard; Show Automap; the report dialog — this page or
// something else, GitHub / email / service desk as the operator set it, and
// never a record id or search words in what it opens; About CIRKS.
// Run this file alone: npx vitest run src/components/HelpMenu.test.jsx
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { vi } from 'vitest';

let who;
let canEditHelp;
let settings;
const setEditMode = vi.fn();
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: who, logout: vi.fn(), hasCapability: () => true, capabilitiesReady: true }),
}));
vi.mock('../context/HelpContext', () => ({
  useHelp: () => ({ canEditHelp, editMode: false, setEditMode, help: () => null, drafts: true, ensureKey: vi.fn() }),
}));
vi.mock('../api', () => ({
  getMenuMode: vi.fn(async () => ({ menu_mode: 'full', chosen: null, role_default: 'full' })),
  putMenuMode: vi.fn(),
  getHelpMenu: vi.fn(async () => {
    if (settings instanceof Error) throw settings;
    return settings;
  }),
}));

import { Shell } from './Shell';
import { resetHelpMenuCache } from './HelpMenu';
import { resetMenuModeCache } from '../hooks/useMenuMode';

const GITHUB = {
  version: '1.7.0', docs_url: 'https://wightmanbrown.github.io/cirks/', source_url: 'https://github.com/WightmanBrown/cirks',
  reports: { to: 'github', github_repo: 'https://github.com/WightmanBrown/cirks', url: null, email: 'cirks@wightmanbrown.ltd.uk' },
};

const show = (path = '/dashboard') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/dashboard" element={<Shell><p>dashboard</p></Shell>} />
      <Route path="/risks/current" element={<Shell><p>register</p></Shell>} />
      <Route path="/risks/:id" element={<Shell><p>one risk</p></Shell>} />
    </Routes>
  </MemoryRouter>,
);
const helpButton = () => screen.getByRole('button', { name: 'Help' });
const menu = () => screen.queryByRole('menu', { name: 'Help' });
// An item of the menu, a plain item or a tick item.
const item = (name) => within(menu()).queryByRole('menuitem', { name })
  || within(menu()).getByRole('menuitemcheckbox', { name });
// Open the menu once its settings have arrived (the report items depend on them).
async function openMenu() {
  await waitFor(() => expect(settingsLoaded()).toBe(true));
  await act(async () => {});   // let the answer reach the menu's state
  fireEvent.click(helpButton());
  return menu();
}
let loaded = false;
const settingsLoaded = () => loaded;

beforeEach(async () => {
  who = { id: 'u1', role: 'risk_analyst', roles: ['risk_analyst'], email: 'a@x' };
  canEditHelp = false;
  settings = GITHUB;
  setEditMode.mockClear();
  localStorage.clear();
  sessionStorage.clear();
  // The tour has been seen, so its card does not cover the page.
  localStorage.setItem('cirks.tour.u1', JSON.stringify({ seen: true }));
  resetHelpMenuCache();
  resetMenuModeCache?.();
  const api = await import('../api');
  loaded = false;
  api.getHelpMenu.mockImplementation(async () => {
    loaded = true;
    if (settings instanceof Error) throw settings;
    return settings;
  });
});

test('Help replaces the Automap, Tour and Edit help buttons', async () => {
  show();
  await screen.findByText('dashboard');
  expect(helpButton()).toHaveAttribute('aria-haspopup', 'menu');
  expect(helpButton()).toHaveAttribute('data-tour-button');
  expect(screen.queryByRole('button', { name: /^Automap$/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tour' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Edit help/ })).toBeNull();
});

test('the menu holds the help items; Edit help text only for those who may edit help', async () => {
  show();
  await openMenu();
  const names = [...menu().querySelectorAll('[role^="menuitem"]')].map(el => el.textContent.replace('✓', '').trim());
  expect(names).toEqual(['Take the tour', 'Show Automap', 'Documentation', 'Report a bug…', 'Suggest a change or feature…', 'About CIRKS']);
  expect(item('Documentation')).toHaveAttribute('href', 'https://wightmanbrown.github.io/cirks/');
  expect(item('Documentation')).toHaveAttribute('target', '_blank');
  expect(item('Documentation')).toHaveAttribute('rel', 'noopener noreferrer');
});

test('an administrator also gets Edit help text, a tick item', async () => {
  canEditHelp = true;
  show();
  await openMenu();
  const edit = item('Edit help text');
  expect(edit).toHaveAttribute('role', 'menuitemcheckbox');
  expect(edit).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(edit);
  expect(setEditMode).toHaveBeenCalled();
  expect(menu()).toBeNull();
});

test('the keyboard: arrows, Home and End move; Escape closes and returns to Help', async () => {
  show();
  await waitFor(() => expect(settingsLoaded()).toBe(true));
  await act(async () => {});
  fireEvent.keyDown(helpButton(), { key: 'ArrowDown' });
  await waitFor(() => expect(document.activeElement).toBe(item('Take the tour')));
  fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(item('Show Automap'));
  fireEvent.keyDown(document.activeElement, { key: 'End' });
  expect(document.activeElement).toBe(item('About CIRKS'));
  fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(item('Take the tour'));
  fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(item('About CIRKS'));
  fireEvent.keyDown(document.activeElement, { key: 'Home' });
  expect(document.activeElement).toBe(item('Take the tour'));
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(menu()).toBeNull();
  expect(document.activeElement).toBe(helpButton());
});

test('Show Automap is a tick that folds and unfolds Automap', async () => {
  show();
  await openMenu();
  expect(document.getElementById('automap')).not.toBeNull();
  expect(item('Show Automap')).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(item('Show Automap'));
  expect(document.getElementById('automap')).toBeNull();
  fireEvent.click(helpButton());
  expect(item('Show Automap')).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(item('Show Automap'));
  expect(document.getElementById('automap')).not.toBeNull();
});

test('Report a bug: about this page by default, on GitHub with email beside it', async () => {
  show('/risks/current');
  await openMenu();
  fireEvent.click(item('Report a bug…'));
  const dialog = screen.getByRole('dialog', { name: 'Report a bug' });
  expect(within(dialog).getByRole('radio', { name: /This page: Current risks/ })).toBeChecked();
  expect(within(dialog).getByText(/GitHub issues are public/)).toBeInTheDocument();
  const gh = new URL(within(dialog).getByRole('link', { name: 'Open on GitHub' }).getAttribute('href'));
  expect(gh.pathname).toBe('/WightmanBrown/cirks/issues/new');
  expect(gh.searchParams.get('template')).toBe('bug_report.yml');
  expect(gh.searchParams.get('steps')).toContain('On the Current risks page (/risks/current)');
  expect(within(dialog).getByRole('link', { name: 'Email us instead' }).getAttribute('href'))
    .toMatch(/^mailto:cirks@wightmanbrown\.ltd\.uk\?subject=/);
  // What CIRKS adds is shown word for word.
  expect(within(dialog).getByText(/Page: Current risks \(\/risks\/current\)/)).toBeInTheDocument();
});

test('Something else leaves the page out', async () => {
  show('/risks/current');
  await openMenu();
  fireEvent.click(item('Suggest a change or feature…'));
  const dialog = screen.getByRole('dialog', { name: 'Suggest a change or feature' });
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Something else' }));
  const href = within(dialog).getByRole('link', { name: 'Open on GitHub' }).getAttribute('href');
  expect(decodeURIComponent(href)).not.toContain('Current risks');
  expect(new URL(href).searchParams.get('template')).toBe('feature_request.yml');
});

test('on a record, nothing it opens carries the record id', async () => {
  show('/risks/7c0ffee0-1234-4abc-9def-000000000042');
  await openMenu();
  fireEvent.click(item('Report a bug…'));
  const dialog = screen.getByRole('dialog', { name: 'Report a bug' });
  expect(within(dialog).getByRole('radio', { name: /This page: Risk$/ })).toBeChecked();
  for (const link of within(dialog).getAllByRole('link')) {
    const href = decodeURIComponent(link.getAttribute('href'));
    expect(href).not.toContain('7c0ffee0');
    expect(href).toContain('/risks/:id');
  }
  expect(dialog.textContent).not.toContain('7c0ffee0');
});

test('closing the dialog returns the focus to Help', async () => {
  show();
  await openMenu();
  fireEvent.click(item('About CIRKS'));
  const dialog = screen.getByRole('dialog', { name: 'About CIRKS' });
  expect(within(dialog).getByText('1.7.0')).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(helpButton());
});

test('reports to a service desk open its form; no GitHub, no public warning', async () => {
  settings = { ...GITHUB, reports: { to: 'url', github_repo: null, url: 'https://desk.example.org/new', email: null } };
  show('/dashboard');
  await openMenu();
  fireEvent.click(item('Report a bug…'));
  const dialog = screen.getByRole('dialog', { name: 'Report a bug' });
  expect(within(dialog).queryByRole('link', { name: 'Open on GitHub' })).toBeNull();
  expect(within(dialog).queryByText(/GitHub issues are public/)).toBeNull();
  const desk = new URL(within(dialog).getByRole('link', { name: 'Open the service desk' }).getAttribute('href'));
  expect(Object.fromEntries(desk.searchParams)).toEqual({ kind: 'bug', page: 'Dashboard', path: '/dashboard', version: '1.7.0' });
});

test('reports by email only', async () => {
  settings = { ...GITHUB, reports: { to: 'email', github_repo: null, url: null, email: 'it.help@example.org' } };
  show();
  await openMenu();
  fireEvent.click(item('Report a bug…'));
  const dialog = screen.getByRole('dialog', { name: 'Report a bug' });
  expect(within(dialog).getByRole('link', { name: 'Write the email' }).getAttribute('href')).toMatch(/^mailto:it\.help@example\.org\?/);
  expect(within(dialog).queryByRole('link', { name: 'Open on GitHub' })).toBeNull();
});

test('reports switched off, or the settings not reached: no report items', async () => {
  settings = { ...GITHUB, reports: { to: 'off', github_repo: null, url: null, email: null } };
  const first = show();
  await openMenu();
  expect(within(menu()).queryByRole('menuitem', { name: 'Report a bug…' })).toBeNull();
  first.unmount();

  resetHelpMenuCache();
  settings = new Error('network');
  loaded = false;
  show();
  await openMenu();
  expect(within(menu()).queryByRole('menuitem', { name: 'Report a bug…' })).toBeNull();
  expect(item('Documentation')).toBeInTheDocument();
});
