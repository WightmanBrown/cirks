// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Review cycles (v197): created as a draft and opened from the screens.
// cycles.manage creates, edits and opens; everyone else only reads.

import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

let caps;
let rows;
const createCycle = vi.fn();
const updateCycle = vi.fn();
const openCycle = vi.fn();

vi.mock('../api', () => ({
  getCycles: () => Promise.resolve({ cycles: rows }),
  createCycle: (...a) => createCycle(...a),
  updateCycle: (...a) => updateCycle(...a),
  openCycle: (...a) => openCycle(...a),
}));
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'ciso' }, hasCapability: (c) => caps.has(c), capabilitiesReady: true }),
}));
vi.mock('../components/Shell', () => ({ Shell: ({ children }) => <div>{children}</div> }));

const { ReviewCyclesPage, quarterEnd, suggestName, showDate } = await import('./ReviewCyclesPage');

const page = () => render(<MemoryRouter><ReviewCyclesPage /></MemoryRouter>);
const cycle = (over) => ({ id: 'c1', name: 'Review cycle Jan 2027 to Mar 2027', description: null, status: 'draft',
  start_date: '2027-01-01', end_date: '2027-03-31', meeting_count: 0, last_meeting_date: null, ...over });

beforeEach(() => {
  caps = new Set(['cycles.manage']);
  rows = [cycle()];
  for (const f of [createCycle, updateCycle, openCycle]) { f.mockReset(); f.mockResolvedValue({}); }
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('dates and names', () => {
  test('a quarter ends the day before the same date three months on', () => {
    expect(quarterEnd('2027-01-01')).toBe('2027-03-31');
    expect(quarterEnd('2026-12-09')).toBe('2027-03-08');
  });
  test('a name is suggested from the dates, and dates are shown in words', () => {
    expect(suggestName('2027-01-01', '2027-03-31')).toBe('Review cycle Jan 2027 to Mar 2027');
    expect(suggestName('2027-01-01', '')).toBe('Review cycle from Jan 2027');
    expect(showDate('2027-03-31')).toBe('31 Mar 2027');
  });
});

describe('the review cycles page', () => {
  test('lists each cycle with its status in words', async () => {
    rows = [cycle(), cycle({ id: 'c0', name: 'Q4', status: 'completed', approved_by_name: 'Sam SIRO', meeting_count: 1, last_meeting_date: '2026-12-01' })];
    page();
    expect(await screen.findByText('Draft — not open yet')).toBeInTheDocument();
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(screen.getByText('by Sam SIRO')).toBeInTheDocument();
    expect(screen.getByText('last 1 Dec 2026')).toBeInTheDocument();
  });

  test('creates a draft with the name following the dates', async () => {
    page();
    await screen.findByText('Draft — not open yet');
    const form = screen.getByRole('form', { name: 'New review cycle' });
    const start = within(form).getByLabelText('Starts');
    const end = within(form).getByLabelText('Ends');
    await userEvent.clear(start); await userEvent.type(start, '2027-04-01');
    await userEvent.clear(end); await userEvent.type(end, '2027-06-30');
    expect(within(form).getByLabelText('Name')).toHaveValue('Review cycle Apr 2027 to Jun 2027');
    await userEvent.click(within(form).getByRole('button', { name: 'Create as draft' }));
    expect(createCycle).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Review cycle Apr 2027 to Jun 2027', start_date: '2027-04-01', end_date: '2027-06-30' }));
  });

  test('opens a draft after asking', async () => {
    page();
    await userEvent.click(await screen.findByRole('button', { name: 'Open this cycle' }));
    expect(window.confirm).toHaveBeenCalled();
    expect(openCycle).toHaveBeenCalledWith('c1');
  });

  test('cannot open a draft while another cycle is open', async () => {
    rows = [cycle(), cycle({ id: 'c2', name: 'Current', status: 'active' })];
    page();
    expect(await screen.findByRole('button', { name: 'Open this cycle' })).toBeDisabled();
  });

  test('shows the API’s refusal in words', async () => {
    openCycle.mockRejectedValue({ response: { data: { error: '"Current" is still open.' } } });
    page();
    await userEvent.click(await screen.findByRole('button', { name: 'Open this cycle' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('"Current" is still open.');
  });

  test('without cycles.manage there is no form and no buttons', async () => {
    caps = new Set();
    page();
    await screen.findByText('Draft — not open yet');
    expect(screen.queryByRole('form', { name: 'New review cycle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open this cycle' })).toBeNull();
    expect(screen.getByText('view only')).toBeInTheDocument();
  });
});
