// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/ReportDialog.jsx — "Report a bug" and "Suggest a change or
// feature", opened from the Help menu (components/HelpMenu.jsx,
// docs/help-menu.md, issue #410).
//
// Two questions: is it about this page or something else, and how to send it.
// Where it can go is the operator's setting (lib/helpMenuSettings.js on the
// server): the CIRKS project's GitHub issue forms (with "Email us instead"
// beside them, for people without a GitHub account), an email address, or the
// organisation's own service desk form. CIRKS never submits anything itself:
// each choice opens a page or an email, already filled in, that the person
// reads and sends.
//
// The dialog shows, word for word, what CIRKS will add (help/report.js
// contextLines): the page's fixed name and route pattern, the version, the
// role and the browser. Never anything shown on the page.
//
// Props: kind — 'bug' | 'feature'; page — { name, pattern } for the page the
// person is on, or null when it has no name (then only "something else");
// settings — GET /help/menu; env — { version, role, browser, window };
// onClose.
// API calls: none (the settings are passed in).
import { useState } from 'react';
import { Modal } from './Modal';
import { HelpDot } from './HelpDot';
import { KINDS, contextLines, githubIssueUrl, mailtoUrl, serviceDeskUrl } from '../help/report';
import styles from './HelpMenu.module.css';

export function ReportDialog({ kind, page, settings, env, onClose }) {
  const [about, setAbout] = useState(page ? 'page' : 'other');
  const r = settings.reports;
  const chosenPage = about === 'page' ? page : null;
  const args = { kind, page: chosenPage, env };
  const { label } = KINDS[kind];

  return (
    <Modal label={label} onClose={onClose}>
      <div className={styles.dialog}>
        {/* No help dot on the title: the dialog puts the focus on its first
            control, and a dot there would open its bubble over the dialog.
            The dot sits by "CIRKS adds only this" instead. */}
        <h2 className={styles.title}>{label}</h2>

        <fieldset className={styles.choice}>
          <legend className={styles.legend}>What is it about?</legend>
          <label className={styles.radio}>
            <input type="radio" name="report-about" value="page" checked={about === 'page'}
              disabled={!page} onChange={() => setAbout('page')} />
            {page ? <>This page: <strong>{page.name}</strong></> : 'This page (CIRKS cannot name it)'}
          </label>
          <label className={styles.radio}>
            <input type="radio" name="report-about" value="other" checked={about === 'other'}
              onChange={() => setAbout('other')} />
            Something else
          </label>
        </fieldset>

        {r.to === 'github' && (
          <p className={styles.warning} role="note">
            <strong>GitHub issues are public.</strong> Don&apos;t include anything about your
            organisation: no system names, risks, people or internal addresses. Describe it with
            the Misty Isles training data or made-up names. Opening it needs a GitHub account
            {r.email ? '; without one, email us instead.' : '.'}
          </p>
        )}
        {r.to === 'email' && (
          <p className={styles.note}>This opens an email to {r.email} in your email program, for you to finish and send.</p>
        )}
        {r.to === 'url' && (
          <p className={styles.note}>This opens your organisation&apos;s service desk form in a new tab.</p>
        )}

        <div className={styles.context}>
          <div className={styles.legend}>
            CIRKS adds only this{' '}
            {kind === 'bug' ? <HelpDot k="help_menu.report_bug" placement="top" />
                            : <HelpDot k="help_menu.suggest" placement="top" />}
          </div>
          <pre className={styles.contextLines}>{contextLines(args).join('\n')}</pre>
        </div>

        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={onClose}>Cancel</button>
          {r.to === 'github' && r.email && (
            <a className={styles.secondary} href={mailtoUrl({ ...args, email: r.email })} onClick={onClose}>
              Email us instead
            </a>
          )}
          {r.to === 'github' && (
            <a className={styles.primary} href={githubIssueUrl({ ...args, repo: r.github_repo })}
              target="_blank" rel="noopener noreferrer" onClick={onClose}>
              Open on GitHub
            </a>
          )}
          {r.to === 'email' && (
            <a className={styles.primary} href={mailtoUrl({ ...args, email: r.email })} onClick={onClose}>
              Write the email
            </a>
          )}
          {r.to === 'url' && (
            <a className={styles.primary} href={serviceDeskUrl({ ...args, url: r.url })}
              target="_blank" rel="noopener noreferrer" onClick={onClose}>
              Open the service desk
            </a>
          )}
        </div>
      </div>
    </Modal>
  );
}

// "About CIRKS": the version, the licence, the source and the documentation.
// Props: settings — GET /help/menu (null while it loads); onClose.
export function AboutDialog({ settings, onClose }) {
  return (
    <Modal label="About CIRKS" onClose={onClose}>
      <div className={styles.dialog}>
        {/* The help dot is in the closing line, after the links, so the
            focus does not open its bubble when the dialog opens. */}
        <h2 className={styles.title}>About CIRKS</h2>
        <dl className={styles.about}>
          <dt>Version</dt><dd>{settings?.version || 'not known'}</dd>
          <dt>Licence</dt><dd>Apache License 2.0</dd>
          {settings?.source_url && <><dt>Source code</dt>
            <dd><a href={settings.source_url} target="_blank" rel="noopener noreferrer">{settings.source_url.replace(/^https:\/\//, '')}</a></dd></>}
          {settings?.docs_url && <><dt>Documentation</dt>
            <dd><a href={settings.docs_url} target="_blank" rel="noopener noreferrer">{settings.docs_url.replace(/^https:\/\//, '').replace(/\/$/, '')}</a></dd></>}
        </dl>
        <p className={styles.note}>CIRKS is created and maintained by Wightman Brown Limited. <HelpDot k="help_menu.about" placement="top" /></p>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
}
