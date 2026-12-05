// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// help/report.js — builds where "Report a bug" and "Suggest a change" send a
// person (components/ReportDialog.jsx, docs/help-menu.md, issue #410): a
// GitHub issue form already filled in, a pre-filled email, or the
// organisation's own service desk form. Pure functions, no React, so
// help/report.test.js can check every link.
//
// THE RULE: a report carries only
//   - the page's fixed name and route PATTERN (help/pages.js) — never the real
//     address, its record id, query string or #fragment;
//   - the CIRKS version;
//   - the active role's name (roles are the same words in every install);
//   - the browser and window size.
// Never anything shown on the page. That is the organisation's data, and a
// GitHub issue is public. report.test.js holds this.
//
// GitHub issue forms take a query parameter per field `id`, so the fields of
// the public forms (.github/ISSUE_TEMPLATE/bug_report.yml, feature_request.yml)
// can be filled in from here: bug → version, steps, logs; feature → problem.
// The `install` dropdown is left for the person to choose.

export const KINDS = {
  bug:     { label: 'Report a bug',               template: 'bug_report.yml',      titleStart: 'Bug: ' },
  feature: { label: 'Suggest a change or feature', template: 'feature_request.yml', titleStart: 'Suggestion: ' },
};

// A role's name as people say it: "CISO", "SIRO", "SOC analyst", "risk analyst".
export function roleName(role) {
  return role.split('_').map(w => (['ciso', 'siro', 'soc'].includes(w) ? w.toUpperCase() : w)).join(' ');
}

// The context, as lines of plain text. `page` is { name, pattern } or null
// ("about something else"). `env` is { version, role, browser, window }.
export function contextLines({ page, env }) {
  const lines = [];
  if (page) lines.push(`Page: ${page.name} (${page.pattern})`);
  lines.push(`CIRKS version: ${env.version || 'not known'}`);
  if (env.role) lines.push(`Signed in as: ${roleName(env.role)}`);
  if (env.browser) lines.push(`Browser: ${env.browser}`);
  if (env.window) lines.push(`Window: ${env.window}`);
  return lines;
}

// The issue's starting title, for the person to finish: "Bug: Risk page: …".
function title(kind, page) {
  return KINDS[kind].titleStart + (page ? `${page.name} page: ` : '');
}

// A GitHub "new issue" address with the form filled in. `repo` is the
// repository's https://github.com/owner/name address.
export function githubIssueUrl({ repo, kind, page, env }) {
  const q = new URLSearchParams({ template: KINDS[kind].template, title: title(kind, page) });
  if (kind === 'bug') {
    q.set('version', env.version || '');
    // Numbered steps, the ones CIRKS knows first; the last is for the person.
    const steps = [
      ...(env.role ? [`Signed in as the ${roleName(env.role)}`] : []),
      ...(page ? [`On the ${page.name} page (${page.pattern})`] : []),
      '',
    ];
    q.set('steps', steps.map((s, i) => `${i + 1}. ${s}`).join('\n'));
    q.set('logs', contextLines({ page, env }).join('\n'));
  } else {
    q.set('problem', `${contextLines({ page, env }).join('\n')}\n\n`);
  }
  return `${repo}/issues/new?${q.toString()}`;
}

// A mailto: address with the subject and the context filled in. The person
// writes their comment above the context.
export function mailtoUrl({ email, kind, page, env }) {
  const body = [
    kind === 'bug' ? 'What happened, and what did you expect?' : 'What would you like CIRKS to do, and why?',
    '',
    '',
    '--',
    ...contextLines({ page, env }),
  ].join('\n');
  // encodeURIComponent, not URLSearchParams: mailto wants %20 for a space, not +.
  return `mailto:${email}?subject=${encodeURIComponent(title(kind, page).replace(/: $/, ''))}&body=${encodeURIComponent(body)}`;
}

// The organisation's own service desk form, with the context as query
// parameters it may use or ignore: kind, page, path, version.
export function serviceDeskUrl({ url, kind, page, env }) {
  const u = new URL(url);
  u.searchParams.set('kind', kind);
  if (page) { u.searchParams.set('page', page.name); u.searchParams.set('path', page.pattern); }
  if (env.version) u.searchParams.set('version', env.version);
  return u.toString();
}

// The browser in a few words ("Firefox 140", "Chrome 141", "Safari 19") from
// the user agent string, or the first 80 characters of it when none matches.
// Edge and Opera claim to be Chrome too, so they are tested first.
export function browserName(ua = '') {
  const tests = [[/Edg\/(\d+)/, 'Edge'], [/OPR\/(\d+)/, 'Opera'], [/Firefox\/(\d+)/, 'Firefox'],
                 [/Chrome\/(\d+)/, 'Chrome'], [/Version\/(\d+).*Safari/, 'Safari']];
  for (const [re, name] of tests) {
    const m = re.exec(ua);
    if (m) return `${name} ${m[1]}`;
  }
  return ua.slice(0, 80);
}
