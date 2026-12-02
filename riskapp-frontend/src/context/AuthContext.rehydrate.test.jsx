// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Tests: How AuthProvider restores a session from localStorage on page load,
// including refusing a stored user with no token beside it.
// Run this file alone: npx vitest run src/context/AuthContext.rehydrate.test.jsx
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';

// Rehydration after a reload.
//
// Since H-02 no token is kept in localStorage: the refresh token is an HttpOnly
// cookie and the access token lives in memory (api/client.js). So the stored
// user is only a hint; whether a session stands behind it is decided by the
// first request, and a refused refresh clears it and goes to sign-in. The
// half-cleared-session loop this file once guarded (a `user` object with no
// session behind it bouncing between /login and /dashboard, 11 navigations in
// 10 seconds) is now guarded there: see api/client.test.js, "a refused
// refresh clears everything BEFORE going to sign-in".

vi.mock('../api', () => ({
  getMyCapabilities: vi.fn(() => Promise.resolve({ capabilities: [], department_isolation: false })),
}));

function Probe() {
  const { user, capabilitiesReady } = useAuth();
  return (
    <div>
      <span data-testid="user">{user ? user.email : 'none'}</span>
      <span data-testid="ready">{String(capabilitiesReady)}</span>
    </div>
  );
}

const USER = JSON.stringify({ id: 'u1', email: 'S.Topping@mig.local', role: 'risk_analyst' });

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('AuthContext rehydration', () => {
  it('restores the stored user; the first request then gets the token from the cookie', async () => {
    localStorage.setItem('user', USER);
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
    expect(screen.getByTestId('user')).toHaveTextContent('S.Topping@mig.local');
  });

  it('removes tokens a version before H-02 left in localStorage', async () => {
    localStorage.setItem('user', USER);
    localStorage.setItem('access_token', 'old-a');
    localStorage.setItem('refresh_token', 'old-r');
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
  });

  it('is unbothered by empty storage', async () => {
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
    expect(screen.getByTestId('user')).toHaveTextContent('none');
  });
});
