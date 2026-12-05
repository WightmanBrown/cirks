'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// lib/helpMenuSettings.js — what the Help menu needs from the server (issue
// #410, docs/help-menu.md): the CIRKS version, the documentation address, and
// where "Report a bug" and "Suggest a change" send people.
//
// Read from the environment, as CIRKS_SOURCE_URL is (app.js), because it is the
// operator's choice for the whole install, made once in .env:
//
//   CIRKS_VERSION         set by the image build (Dockerfile ARG, release.yml);
//                         blank on a developer machine, shown as "not known".
//   CIRKS_REPORTS         github (default) | url | email | off
//   CIRKS_REPORTS_URL     the service desk form, when CIRKS_REPORTS=url (https only)
//   CIRKS_CONTACT_EMAIL   where "Email us instead" goes (default cirks@wightmanbrown.ltd.uk)
//   CIRKS_SOURCE_URL      already set for the source link; GitHub reports go to
//                         its issue forms, and only when it is a github.com address.
//
// A setting that does not make sense (an http:// desk, an email with no @, an
// unknown CIRKS_REPORTS) switches reporting OFF rather than guessing: a report
// sent somewhere the operator did not intend is worse than no report button.
// Served by GET /api/v1/help/menu, to signed-in people only: the version and an
// internal service-desk address are not for anyone who finds the sign-in page.

const UPSTREAM_SOURCE_URL = 'https://github.com/WightmanBrown/cirks';
const DEFAULT_CONTACT     = 'cirks@wightmanbrown.ltd.uk';
const DOCS_URL            = 'https://wightmanbrown.github.io/cirks/';

// A plain address check: something@something.something, no spaces or angle
// brackets (it ends up in a mailto: link).
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

// Is this an https:// address the URL parser accepts?
function isHttps(value) {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

// The GitHub repository the issue forms belong to, or null when the source link
// is not a github.com repository (a modified CIRKS kept elsewhere).
function githubRepo(sourceUrl) {
  const m = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.exec(sourceUrl);
  return m ? sourceUrl.replace(/\/$/, '') : null;
}

// Build the settings from an environment object (process.env in use; the
// tests pass their own). Returns:
//   { version, docs_url, source_url,
//     reports: { to: 'github'|'url'|'email'|'off', github_repo, url, email } }
// `email` is the "Email us instead" address for github, the only address for
// email, and null for url and off.
function helpMenuSettings(env = process.env) {
  const sourceUrl = env.CIRKS_SOURCE_URL || UPSTREAM_SOURCE_URL;
  const version   = (env.CIRKS_VERSION || '').trim().replace(/^v/, '') || null;
  const to        = (env.CIRKS_REPORTS || 'github').trim().toLowerCase();
  const rawEmail  = (env.CIRKS_CONTACT_EMAIL || DEFAULT_CONTACT).trim();
  const email     = EMAIL_RE.test(rawEmail) ? rawEmail : null;
  const off = { to: 'off', github_repo: null, url: null, email: null };

  let reports = off;
  if (to === 'github') {
    const repo = githubRepo(sourceUrl);
    // No GitHub repository to send to: fall back to email when there is one.
    reports = repo ? { to: 'github', github_repo: repo, url: null, email }
                   : (email ? { to: 'email', github_repo: null, url: null, email } : off);
  } else if (to === 'url') {
    const url = (env.CIRKS_REPORTS_URL || '').trim();
    if (isHttps(url)) reports = { to: 'url', github_repo: null, url, email: null };
  } else if (to === 'email') {
    if (email) reports = { to: 'email', github_repo: null, url: null, email };
  }

  return { version, docs_url: DOCS_URL, source_url: sourceUrl, reports };
}

module.exports = { helpMenuSettings, UPSTREAM_SOURCE_URL };
