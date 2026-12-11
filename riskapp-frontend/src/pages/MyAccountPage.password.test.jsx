// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Changing your own password on My account (2026-12-09).

import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const changeOwnPassword = vi.fn();
vi.mock('../api', () => ({ changeOwnPassword: (...a) => changeOwnPassword(...a) }));

const { PasswordChange } = await import('./MyAccountPage');

const fill = async (current, fresh, again) => {
  await userEvent.type(screen.getByLabelText('Current password'), current);
  await userEvent.type(screen.getByLabelText(/^New password \(/), fresh);
  await userEvent.type(screen.getByLabelText('New password again'), again);
  await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
};

beforeEach(() => { changeOwnPassword.mockReset(); });

describe('changing your own password', () => {
  test('refuses a short password or two that differ, before asking the API', async () => {
    render(<PasswordChange />);
    await fill('old-one', 'short', 'short');
    expect(screen.getByRole('alert')).toHaveTextContent('at least 12');
    await userEvent.clear(screen.getByLabelText(/^New password \(/));
    await userEvent.type(screen.getByLabelText(/^New password \(/), 'A-long-new-password');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(screen.getByRole('alert')).toHaveTextContent('not the same');
    expect(changeOwnPassword).not.toHaveBeenCalled();
  });

  test('changes it and says how many other sessions were signed out', async () => {
    changeOwnPassword.mockResolvedValue({ ok: true, other_sessions_ended: 2 });
    render(<PasswordChange />);
    await fill('old-one', 'A-long-new-password', 'A-long-new-password');
    expect(changeOwnPassword).toHaveBeenCalledWith('old-one', 'A-long-new-password');
    expect(await screen.findByRole('status')).toHaveTextContent('Your password is changed. 2 other sessions were signed out.');
    expect(screen.getByLabelText('Current password')).toHaveValue('');
  });

  test('shows the API’s refusal in words', async () => {
    changeOwnPassword.mockRejectedValue({ response: { data: { error: 'Your current password is not right.' } } });
    render(<PasswordChange />);
    await fill('wrong', 'A-long-new-password', 'A-long-new-password');
    expect(await screen.findByRole('alert')).toHaveTextContent('Your current password is not right.');
  });
});
