// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Two-factor sign-in required for everyone: the admin's setting and the
// dashboard's standing warning (H-05, v187).
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let setting;
let setup;
const api = {
  getTwoFactorSetting: vi.fn(async () => setting),
  setTwoFactorRequired: vi.fn(async (required, reason) => ({ ...setting, required, reason, changed_at: '2026-11-24T12:00:00Z', changed_by_name: 'Ada Admin', sessions_ended: 3 })),
  getSetupStatus: vi.fn(async () => setup),
};
vi.mock('../api', () => api);

const { TwoFactorSetting } = await import('./TwoFactorSetting');
const { TwoFactorOffBanner } = await import('./TwoFactorOffBanner');
const show = (el) => render(<MemoryRouter>{el}</MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  setting = { required: false, people_without: 12, you_have_it: true, changed_at: null };
  setup = { totp_required: false, items: [] };
});

describe('the setting', () => {
  test('ticking asks why first, and saves only with a reason', async () => {
    show(<TwoFactorSetting />);
    fireEvent.click(await screen.findByRole('checkbox'));
    expect(api.setTwoFactorRequired).not.toHaveBeenCalled();
    const go = screen.getByRole('button', { name: 'Require it' });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Why is two-factor sign-in being required/), { target: { value: 'go-live' } });
    fireEvent.click(go);
    await waitFor(() => expect(api.setTwoFactorRequired).toHaveBeenCalledWith(true, 'go-live'));
    expect(await screen.findByText(/3 session\(s\) without it were ended/)).toBeInTheDocument();
    expect(screen.getByText(/Required by Ada Admin/)).toBeInTheDocument();
  });

  test('an admin without two-factor is told to set it up first', async () => {
    setting.you_have_it = false;
    show(<TwoFactorSetting />);
    expect(await screen.findByText(/Set it up on your own account first/)).toBeInTheDocument();
  });
});

describe('the dashboard warning', () => {
  test('shows while two-factor sign-in is not required', async () => {
    show(<TwoFactorOffBanner />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Two-factor sign-in is not required.');
  });

  test('is gone once it is required', async () => {
    setup.totp_required = true;
    show(<TwoFactorOffBanner />);
    await waitFor(() => expect(api.getSetupStatus).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
