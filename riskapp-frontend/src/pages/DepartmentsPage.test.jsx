// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// A department's owner is whoever holds the Information Asset Owner role in
// it, never a field on the New Department form (2026-12-09): the form says
// where the owner comes from and sends no owner.

import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const createDepartment = vi.fn(async (body) => ({ id: 'd9', ...body }));
vi.mock('../api', () => ({
  getDepartments: () => Promise.resolve([{ id: 'd1', name: 'Finance', iao_names: 'Ada', iam_names: null }]),
  createDepartment: (...a) => createDepartment(...a),
}));
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin' }, hasCapability: () => true, capabilitiesReady: true }),
}));
vi.mock('../components/Shell', () => ({ Shell: ({ children }) => <div>{children}</div> }));

const { DepartmentsPage } = await import('./DepartmentsPage');

describe('the New Department form', () => {
  test('has no Owner field, says where the owner comes from, and sends none', async () => {
    render(<MemoryRouter><DepartmentsPage /></MemoryRouter>);
    await screen.findByText('Finance');
    await userEvent.click(screen.getByRole('button', { name: /New Department/i }));
    expect(screen.queryByLabelText('Owner')).toBeNull();
    expect(screen.getByRole('link', { name: 'Account Management' })).toHaveAttribute('href', '/admin/users');
    await userEvent.type(screen.getByLabelText('Name'), 'Legal');
    await userEvent.click(screen.getByRole('button', { name: 'Create Department' }));
    expect(createDepartment).toHaveBeenCalledWith({ name: 'Legal', description: undefined });
  });
});
