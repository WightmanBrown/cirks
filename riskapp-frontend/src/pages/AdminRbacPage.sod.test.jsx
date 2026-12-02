// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

vi.mock('../components/Shell', () => ({ Shell: ({ children }) => <div>{children}</div> }));
vi.mock('../components/BackButton', () => ({ BackButton: () => null }));
vi.mock('../components/HelpDot', () => ({ HelpDot: () => null }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' }, refreshCapabilities: vi.fn() }) }));

const RULE = { key: 'role.grant', description: 'A user may not grant a role to themselves', enabled: true,
  changed_at: null, change_reason: null, changed_by_name: null };
vi.mock('../api', () => ({
  getAdminRbac: vi.fn(async () => ({ roles: ['admin'], capabilities: [], matrix: { admin: [] }, sod_rules: [RULE], department_isolation: false })),
  getAdminUsers: vi.fn(async () => []),
  getTwoFactorSetting: vi.fn(async () => ({ required: false, people_without: 0, you_have_it: true })), setTwoFactorRequired: vi.fn(),
  putRolePermissions: vi.fn(), patchDepartmentIsolation: vi.fn(), patchAdminUser: vi.fn(), addUserRole: vi.fn(), removeUserRole: vi.fn(),
  patchSodRule: vi.fn(async (key, enabled, reason) => ({ ...RULE, enabled, changed_at: '2026-11-24T15:00:00Z',
    change_reason: reason, changed_by_name: 'Alex Admin' })),
}));

import { patchSodRule } from '../api';
import { AdminRbacPage } from './AdminRbacPage';

describe('separation of duties: a rule changes only with a reason (H-22)', () => {
  test('ticking the box asks why, saves nothing until a reason is given, then shows who changed it and why', async () => {
    render(<MemoryRouter><AdminRbacPage /></MemoryRouter>);
    const box = await screen.findByRole('checkbox', { name: /role\.grant/ });
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(patchSodRule).not.toHaveBeenCalled();
    const save = screen.getByRole('button', { name: 'Switch off' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: /Why are you switching this rule off/ }), { target: { value: 'One-person pilot' } });
    fireEvent.click(save);
    await waitFor(() => expect(patchSodRule).toHaveBeenCalledWith('role.grant', false, 'One-person pilot'));
    expect(await screen.findByText(/Switched off by Alex Admin on .*: One-person pilot/)).toBeInTheDocument();
  });

  test('Cancel leaves the rule as it was', async () => {
    patchSodRule.mockClear();
    render(<MemoryRouter><AdminRbacPage /></MemoryRouter>);
    const box = await screen.findByRole('checkbox', { name: /role\.grant/ });
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(box).toBeChecked();
    expect(patchSodRule).not.toHaveBeenCalled();
  });
});
