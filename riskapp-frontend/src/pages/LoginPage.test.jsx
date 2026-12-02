// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// The code step of sign-in (v166). Until v166 no account could reach it; a
// wrong code used to clear the step silently, leaving the person guessing.
import { describe, test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const login = vi.fn();
const adoptSession = vi.fn();
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, login, adoptSession, loading: false }) }));
const api = {
  gateSetupTotp: vi.fn(async () => ({ secret: 'JBSWY3DPEHPK3PXP', otpauth_url: 'otpauth://x', qr: 'data:image/png;base64,AAAA' })),
  gateConfirmTotp: vi.fn(async () => ({ enabled: true, recovery_codes: ['aaaaa-bbbbb'], session: { access_token: 'a', refresh_token: 'r', user: { id: 'u' } } })),
};
vi.mock('../api', () => api);

const { LoginPage } = await import('./LoginPage');
const refuse = (error) => login.mockRejectedValueOnce({ response: { data: { error, totp_required: true } } });

describe('signing in with a second factor', () => {
  test('asks for the code, sends it, and says when it is wrong', async () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    refuse('Enter the code from your authenticator app.');
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ciso@org.local' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const code = await screen.findByLabelText('Code');
    expect(screen.queryByText('Enter the code from your authenticator app.')).toBeNull();

    refuse('That code is not right. Use the newest code from your authenticator app.');
    fireEvent.change(code, { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    expect(await screen.findByText(/That code is not right/)).toBeInTheDocument();
    expect(login).toHaveBeenLastCalledWith({ email: 'ciso@org.local', password: 'a-password-123', totp_code: '111111' });
  });
});

describe('the gatekeeper (v187)', () => {
  test('a password alone, when two-factor is required, leads only to setting it up, then into CIRKS', async () => {
    login.mockResolvedValueOnce({ totp_setup_required: true, setup_token: 'gate-token', user: { email: 'new@org.local', full_name: 'New Person' } });
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'new@org.local' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: /Set up two-factor sign-in/ })).toBeInTheDocument();
    expect(screen.getByText(/nothing in CIRKS opens/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await screen.findByAltText(/QR code/);
    expect(api.gateSetupTotp).toHaveBeenCalledWith('gate-token');
    fireEvent.change(screen.getByLabelText('Code from your authenticator app'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    expect(await screen.findByText('aaaaa-bbbbb')).toBeInTheDocument();
    expect(api.gateConfirmTotp).toHaveBeenCalledWith('gate-token', '123456');
    expect(adoptSession).not.toHaveBeenCalled();     // not until the codes are saved
    fireEvent.click(screen.getByRole('button', { name: /I have saved them/ }));
    await vi.waitFor(() => expect(adoptSession).toHaveBeenCalledWith({ access_token: 'a', refresh_token: 'r', user: { id: 'u' } }));
  });

  test('Back returns to the sign-in form', async () => {
    login.mockResolvedValueOnce({ totp_setup_required: true, setup_token: 't', user: { email: 'x@org.local' } });
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'x@org.local' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(await screen.findByRole('button', { name: /Back to sign in/ }));
    expect(screen.getByLabelText('Email address')).toBeInTheDocument();
  });
});
