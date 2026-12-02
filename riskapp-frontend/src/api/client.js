// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * api/client.js
 *
 * Axios instance pre-configured for the riskapp API, and the one place the
 * access token is kept.
 *
 * Where the tokens live (H-02):
 *   - The refresh token (30 days) is an HttpOnly cookie the server sets. No
 *     script on the page can read it; the browser sends it by itself, and only
 *     to /api/v1/auth (riskapp/src/auth/refreshCookie.js).
 *   - The access token (15 minutes) is kept in this module's memory only, never
 *     in localStorage. A reload or a new tab starts without one and gets one
 *     from the cookie before its first request.
 *   So a script injected into the page (cross-site scripting) can no longer
 *   copy away a session that lasts a month. Both used to sit in localStorage.
 *
 * Interceptors:
 *   Request  — attaches Authorization: Bearer <accessToken>. With no token yet
 *              and a signed-in person on record, fetches one first.
 *   Response — on 401, refreshes once and retries. If the server says the
 *              session is over (the refresh answers 401), clears what is
 *              stored and hard-redirects to /login.
 *
 * Every function in api/index.js goes through this one instance, so this file
 * is where "why was I logged out?" questions start.
 *
 * What an expired session looks like to the user:
 *   - Access token expired, cookie fine: nothing visible. The failed request is
 *     repeated with a new token and the page carries on.
 *   - Cookie expired, revoked, or the account deactivated: the browser is sent
 *     to /login with no message saying why. The API's reason is in the
 *     /auth/refresh response in the browser's Network tab, not on screen.
 *   - Server unreachable: the request fails and the person stays signed in.
 *
 * Errors other than 401 are passed straight back to the caller unchanged, as
 * an axios error. The API's own message is at `err.response.data.error`; each
 * page decides how to show it.
 */
import axios from 'axios';

// Relative, so requests go to whichever host served the page. In development
// the Vite dev server forwards /api to the API on localhost:3000
// (vite.config.js); in production the same web server serves both.
const BASE_URL = '/api/v1';

const client = axios.create({
  baseURL: BASE_URL,
  headers: { 'Content-Type': 'application/json' },
});

// ── The access token, in memory only ─────────────────────────────────────────
let accessToken = null;

export function setAccessToken(token) { accessToken = token || null; }
export function getAccessToken() { return accessToken; }

// Requests that must never wait for, or trigger, a refresh: they are how a
// session starts, renews or ends.
const AUTH_URLS = ['/auth/login', '/auth/refresh', '/auth/logout'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── One refresh at a time ────────────────────────────────────────────────────
// Every request that finds no token, or comes back 401, shares the same
// refresh: a page that opens with ten requests makes one refresh call, not ten.
let refreshing = null;

export function refreshAccessToken() {
  if (!refreshing) refreshing = doRefresh().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh() {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // An empty JSON body: the server refuses a refresh that is not JSON
      // (refreshCookie.requireJson), and the token itself travels in the cookie.
      const { data } = await axios.post(`${BASE_URL}/auth/refresh`, {}, {
        headers: { 'Content-Type': 'application/json' },
      });
      keepRoleHonest(data.access_token);
      accessToken = data.access_token;
      return accessToken;
    } catch (err) {
      // Another tab refreshed with the same cookie a moment ago (409
      // refresh_raced, authController.refresh). By now this browser holds the
      // new cookie, so trying again a little later succeeds.
      if (err.response?.status === 409 && err.response.data?.refresh_raced && attempt < 3) {
        await sleep(250 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

// Keep the displayed role honest. The stored user object is what the UI
// reads, and it used to survive a refresh untouched — so if the refreshed
// token came back with a different role, the screen went on showing the
// old one. That is how a silently-lost role switch stayed invisible until
// an action failed with an unrelated-sounding error.
//
// The server decides the role; this only stops the UI contradicting it.
function keepRoleHonest(token) {
  let claims = null;
  try { claims = JSON.parse(atob(token.split('.')[1])); } catch { return; }
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem('user') || 'null'); } catch { return; }
  if (stored && claims?.role && stored.role !== claims.role) {
    localStorage.setItem('user', JSON.stringify({ ...stored, role: claims.role }));
    // A role change mid-session alters what the user may do, and the React
    // tree is holding the old value. Reload rather than leave a stale menu
    // that offers actions the token will now refuse.
    window.location.reload();
    throw new Error('Session role changed; reloading.');
  }
}

function signedIn() {
  return !!localStorage.getItem('user');
}

// The refresh answered 401: the session is over (expired, signed out, ended by
// an administrator). Anything else — the server restarting, the network
// dropping — leaves the person signed in, so the next request can try again.
function sessionIsOver(err) {
  return err?.response?.status === 401;
}

// ── Request: attach the access token, fetching one first if need be ──────────
client.interceptors.request.use(async (config) => {
  // A caller that sets its own Authorization (the two-factor gatekeeper) keeps it.
  if (config.headers['Authorization'] || AUTH_URLS.includes(config.url)) return config;
  if (!accessToken && signedIn()) {
    try {
      await refreshAccessToken();
    } catch (err) {
      if (sessionIsOver(err)) endSession();
      throw err;
    }
  }
  if (accessToken) config.headers['Authorization'] = `Bearer ${accessToken}`;
  return config;
});

// ── Response: refresh once on 401, then retry ────────────────────────────────
client.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config; // the request that failed, so it can be sent again

    // Only intercept 401s from our API that haven't already been retried.
    // `_retried` is a flag this file puts on the request so a request that
    // still gets 401 after a fresh token is not refreshed again in a loop.
    // A 401 from /auth/login is a wrong password, not an expired session, so
    // it goes straight back to the login page to show.
    if (
      error.response?.status !== 401 ||
      !original ||
      original._retried ||
      AUTH_URLS.includes(original.url) ||
      !signedIn()
    ) {
      return Promise.reject(error);
    }
    original._retried = true;

    try {
      const token = await refreshAccessToken();
      original.headers['Authorization'] = `Bearer ${token}`;
      return client(original);
    } catch (refreshError) {
      if (sessionIsOver(refreshError)) endSession();
      return Promise.reject(refreshError);
    }
  }
);

/**
 * Forget the session in this page and go to the sign-in page. The cookie is the
 * server's to clear (it does when a refresh fails, and on sign-out).
 *
 * Clear BEFORE redirecting: leaving the `user` object behind is an infinite
 * loop — LoginPage sends an apparently-signed-in user straight back to
 * /dashboard, whose requests fail, which lands here again.
 */
function endSession() {
  accessToken = null;
  clearAuthStorage();
  if (window.location.pathname !== '/login') window.location.href = '/login';
}

export function clearAuthStorage() {
  localStorage.removeItem('user');
  localStorage.removeItem('capabilities');
  localStorage.removeItem('department_isolation');
  // Left by versions before H-02, which kept both tokens here. Removed so no
  // copy of an old session lingers in the browser.
  localStorage.removeItem('access_token');
  localStorage.removeItem('refresh_token');
}

export default client;
