// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import axios from 'axios';

// The browser half of H-02: the access token is kept in memory only and fetched
// from the refresh cookie (which no script can read) before the first request.
// The server half is riskapp/src/__tests__/integration/refreshCookie.integration.test.js.
//
// Requests never leave the test: a fake axios adapter answers them, and records
// what was sent.

let calls;           // [{ url, headers }]
let answer;          // (config) => { status, data }

function fakeAdapter(config) {
  calls.push({ url: config.url, headers: { ...config.headers } });
  const { status, data } = answer(config);
  const response = { status, data, statusText: String(status), headers: {}, config };
  if (status >= 200 && status < 300) return Promise.resolve(response);
  return Promise.reject(new axios.AxiosError(`status ${status}`, 'ERR_BAD_RESPONSE', config, null, response));
}

const USER = JSON.stringify({ id: 'u1', email: 'a@b', role: 'risk_analyst' });
// A token whose payload names the role (keepRoleHonest reads it).
const token = (n, role = 'risk_analyst') => `h.${btoa(JSON.stringify({ role, n }))}.s`;
const isRefresh = (c) => c.url.endsWith('/auth/refresh');

let client;
let mod;
const realLocation = window.location;

beforeEach(async () => {
  calls = [];
  localStorage.clear();
  // Navigation is not something jsdom does; record where the page was sent.
  delete window.location;
  window.location = { pathname: '/dashboard', href: '/dashboard', reload: vi.fn() };
  vi.resetModules();
  axios.defaults.adapter = fakeAdapter;
  mod = await import('./client');
  client = mod.default;
  client.defaults.adapter = fakeAdapter;
});

afterEach(() => {
  window.location = realLocation;
  localStorage.clear();
  delete axios.defaults.adapter;
});

describe('api/client — where the tokens live (H-02)', () => {
  it('with a signed-in person and no token yet, refreshes from the cookie first, then sends the token', async () => {
    localStorage.setItem('user', USER);
    answer = (c) => (isRefresh(c) ? { status: 200, data: { access_token: token(1) } } : { status: 200, data: { ok: true } });

    await client.get('/risks');

    expect(calls.map((c) => c.url)).toEqual(['/api/v1/auth/refresh', '/risks']);
    expect(calls[1].headers.Authorization).toBe(`Bearer ${token(1)}`);
    // The refresh carries no token of its own: the browser adds the cookie.
    expect(calls[0].headers.Authorization).toBeUndefined();
  });

  it('never writes either token to localStorage', async () => {
    localStorage.setItem('user', USER);
    answer = (c) => (isRefresh(c) ? { status: 200, data: { access_token: token(1) } } : { status: 200, data: {} });
    await client.get('/risks');
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
    expect(mod.getAccessToken()).toBe(token(1));
  });

  it('ten requests at once share one refresh', async () => {
    localStorage.setItem('user', USER);
    answer = (c) => (isRefresh(c) ? { status: 200, data: { access_token: token(1) } } : { status: 200, data: {} });
    await Promise.all(Array.from({ length: 10 }, (_, i) => client.get(`/r/${i}`)));
    expect(calls.filter(isRefresh)).toHaveLength(1);
  });

  it('another tab refreshed a moment ago (409 refresh_raced): tries again and carries on', async () => {
    localStorage.setItem('user', USER);
    let refreshes = 0;
    answer = (c) => {
      if (!isRefresh(c)) return { status: 200, data: {} };
      refreshes += 1;
      return refreshes === 1
        ? { status: 409, data: { refresh_raced: true } }
        : { status: 200, data: { access_token: token(2) } };
    };
    await client.get('/risks');
    expect(refreshes).toBe(2);
    expect(calls.at(-1).headers.Authorization).toBe(`Bearer ${token(2)}`);
    expect(localStorage.getItem('user')).toBe(USER);
  });

  it('an expired access token (401) is refreshed once and the request retried', async () => {
    localStorage.setItem('user', USER);
    mod.setAccessToken(token(1));
    let first = true;
    answer = (c) => {
      if (isRefresh(c)) return { status: 200, data: { access_token: token(2) } };
      if (first) { first = false; return { status: 401, data: {} }; }
      return { status: 200, data: { ok: true } };
    };
    const res = await client.get('/risks');
    expect(res.data).toEqual({ ok: true });
    expect(calls.at(-1).headers.Authorization).toBe(`Bearer ${token(2)}`);
  });

  // The loop this guards: a `user` object with no session behind it made
  // LoginPage send the person to /dashboard, whose requests failed and sent
  // them back — 11 navigations in 10 seconds before it was fixed.
  it('a refused refresh clears everything BEFORE going to sign-in', async () => {
    localStorage.setItem('user', USER);
    localStorage.setItem('capabilities', '["risks.read"]');
    localStorage.setItem('department_isolation', 'true');
    answer = () => ({ status: 401, data: { error: 'Not signed in.' } });

    await expect(client.get('/risks')).rejects.toBeTruthy();

    expect(localStorage.getItem('user')).toBeNull();
    expect(localStorage.getItem('capabilities')).toBeNull();
    expect(localStorage.getItem('department_isolation')).toBeNull();
    expect(window.location.href).toBe('/login');
    expect(calls.map((c) => c.url)).toEqual(['/api/v1/auth/refresh']);   // the request itself never went
  });

  it('the server being unreachable does not sign the person out', async () => {
    localStorage.setItem('user', USER);
    answer = () => ({ status: 502, data: {} });
    await expect(client.get('/risks')).rejects.toBeTruthy();
    expect(localStorage.getItem('user')).toBe(USER);
    expect(window.location.href).toBe('/dashboard');
  });

  it('nobody signed in: sends the request without a token and without refreshing', async () => {
    answer = () => ({ status: 200, data: {} });
    await client.get('/org/phase');
    expect(calls.map((c) => c.url)).toEqual(['/org/phase']);
    expect(calls[0].headers.Authorization).toBeUndefined();
  });

  it('a caller\'s own Authorization (the two-factor gatekeeper) is kept', async () => {
    localStorage.setItem('user', USER);
    answer = () => ({ status: 200, data: {} });
    await client.post('/auth/totp/setup', {}, { headers: { Authorization: 'Bearer gate' } });
    expect(calls).toHaveLength(1);
    expect(calls[0].headers.Authorization).toBe('Bearer gate');
  });

  it('a refresh that comes back with a different role updates the stored user and reloads', async () => {
    localStorage.setItem('user', USER);
    answer = (c) => (isRefresh(c) ? { status: 200, data: { access_token: token(1, 'admin') } } : { status: 200, data: {} });
    await expect(client.get('/risks')).rejects.toThrow(/role changed/);
    expect(JSON.parse(localStorage.getItem('user')).role).toBe('admin');
    expect(window.location.reload).toHaveBeenCalled();
  });
});
