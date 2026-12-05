// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/HelpMenu.jsx — the Help menu in the top bar (issue #410,
// docs/help-menu.md). It gathers what used to be separate buttons — the tour,
// Automap's fold, help editing — with the documentation, bug reports, change
// requests and About CIRKS:
//
//   Take the tour                  replays the first-sign-in tour (Tour.jsx)
//   ✓ Show Automap                 folds or unfolds Automap on every page
//   Documentation                  the docs site, in a new tab
//   Report a bug…                  ReportDialog, about this page or something else
//   Suggest a change or feature…   ReportDialog
//   ✓ Edit help text               only for those who may edit help (HelpContext)
//   About CIRKS                    version, licence, source, documentation
//
// The two report items are hidden when the operator has switched reports off
// (CIRKS_REPORTS=off, lib/helpMenuSettings.js).
//
// Keyboard: the menu follows the WAI-ARIA menu button pattern — Enter, Space
// or ↓ opens it on the first item, ↑ on the last; ↑/↓, Home and End move;
// Escape closes it and returns to the button; Tab closes it. The button keeps
// `data-tour-button`, so the focus comes back to it when the tour ends.
//
// Props: tour — useTour(user) from Shell; automap — useAutomap(user) from Shell.
// API calls: GET /help/menu (getHelpMenu), once per browser tab (cached
// below: Shell, and so this menu, is mounted afresh on every page).
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useHelp } from '../context/HelpContext';
import { getHelpMenu } from '../api';
import { pageFor } from '../help/pages';
import { browserName } from '../help/report';
import { ReportDialog, AboutDialog } from './ReportDialog';
import FoldChevron from './FoldChevron';
import shellStyles from './Shell.module.css';
import styles from './HelpMenu.module.css';

// Used until GET /help/menu answers, or when it fails: the documentation
// address, and no report items (rather than send reports to a default the
// operator may have changed).
const FALLBACK = {
  version: null, docs_url: 'https://wightmanbrown.github.io/cirks/', source_url: null,
  reports: { to: 'off', github_repo: null, url: null, email: null },
};

// One request per browser tab. Exported for the tests, which start each test
// without it.
let settingsRequest = null;
export function resetHelpMenuCache() { settingsRequest = null; }
function loadSettings() {
  if (!settingsRequest) {
    // Through a promise, so a failure of any kind (even a throw before the
    // request is sent) becomes the fallback, and the next page tries again.
    settingsRequest = Promise.resolve().then(() => getHelpMenu())
      .catch(() => { settingsRequest = null; return FALLBACK; });
  }
  return settingsRequest;
}

export function HelpMenu({ tour, automap }) {
  const { user } = useAuth();
  const { canEditHelp, editMode, setEditMode } = useHelp();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(null);     // 'bug' | 'feature' | 'about' | null
  const [settings, setSettings] = useState(null);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  // Which item takes the focus when the menu opens: 'first' or 'last'.
  const focusOnOpen = useRef('first');

  // The settings, fetched once per browser tab (loadSettings caches the
  // request), so the menu has its report items before it is first opened.
  useEffect(() => {
    let live = true;
    loadSettings().then((s) => { if (live) setSettings(s); });
    return () => { live = false; };
  }, []);

  // Close on a click outside the menu.
  useEffect(() => {
    if (!open) return undefined;
    function onDown(e) { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Put the focus on the first (or last) item each time the menu opens.
  useEffect(() => {
    if (!open) return;
    const items = menuItems();
    (focusOnOpen.current === 'last' ? items[items.length - 1] : items[0])?.focus();
  }, [open]);

  function menuItems() {
    return [...(menuRef.current?.querySelectorAll('[role^="menuitem"]') || [])];
  }

  function close({ refocus = true } = {}) {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  }

  function openAt(where) {
    focusOnOpen.current = where;
    setOpen(true);
  }

  function onButtonKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); openAt('first'); }
    if (e.key === 'ArrowUp')   { e.preventDefault(); openAt('last'); }
  }

  function onMenuKey(e) {
    const items = menuItems();
    const at = items.indexOf(document.activeElement);
    const move = (n) => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
    if (e.key === 'ArrowDown') move(at + 1);
    else if (e.key === 'ArrowUp') move(at - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(items.length - 1);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close({ refocus: false });
  }

  // Run an item's action and close the menu, the focus back on the Help
  // button. A dialog (Modal) remembers what had the focus when it opened and
  // gives it back when it closes, so that is the button too; the tour returns
  // to the button by its `data-tour-button`.
  function choose(action, { refocus = true } = {}) {
    close({ refocus });
    action();
  }

  const s = settings || FALLBACK;
  const reportsOn = s.reports.to !== 'off';
  // What a report may say about where the person is (help/report.js, THE RULE).
  const env = {
    version: s.version,
    role: user?.role || null,
    browser: browserName(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
    window: typeof window !== 'undefined' ? `${window.innerWidth} × ${window.innerHeight}` : null,
  };

  return (
    <div className={shellStyles.dropdownWrap} ref={wrapRef}>
      <button
        type="button"
        ref={buttonRef}
        className={shellStyles.changeRoleBtn}
        data-tour-button
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? 'help-menu' : undefined}
        onClick={() => (open ? close() : openAt('first'))}
        onKeyDown={onButtonKey}
      >
        Help <FoldChevron open className={styles.caret} />
      </button>

      {open && (
        <div id="help-menu" role="menu" aria-label="Help" ref={menuRef}
          className={`${shellStyles.dropdownMenu} ${styles.menu}`} onKeyDown={onMenuKey}>
          <button type="button" role="menuitem" tabIndex={-1} className={shellStyles.dropItem}
            onClick={() => choose(() => tour.offer(), { refocus: false })}>
            Take the tour
          </button>
          <button type="button" role="menuitemcheckbox" tabIndex={-1} aria-checked={!automap.folded}
            className={shellStyles.dropItem} onClick={() => choose(() => automap.setFolded(!automap.folded))}
            title="Automap, the CIRKS model, above every page">
            <span className={styles.tick} aria-hidden="true">{automap.folded ? '' : '✓'}</span>Show Automap
          </button>
          <a role="menuitem" tabIndex={-1} className={shellStyles.dropItem} href={s.docs_url}
            target="_blank" rel="noopener noreferrer" onClick={() => close()}>
            Documentation
          </a>
          {reportsOn && <hr className={shellStyles.dropDivider} />}
          {reportsOn && (
            <button type="button" role="menuitem" tabIndex={-1} className={shellStyles.dropItem}
              onClick={() => choose(() => setDialog('bug'))}>
              Report a bug…
            </button>
          )}
          {reportsOn && (
            <button type="button" role="menuitem" tabIndex={-1} className={shellStyles.dropItem}
              onClick={() => choose(() => setDialog('feature'))}>
              Suggest a change or feature…
            </button>
          )}
          <hr className={shellStyles.dropDivider} />
          {canEditHelp && (
            <button type="button" role="menuitemcheckbox" tabIndex={-1} aria-checked={!!editMode}
              className={shellStyles.dropItem} onClick={() => choose(() => setEditMode(m => !m))}
              title="Click any ⓘ to write its description">
              <span className={styles.tick} aria-hidden="true">{editMode ? '✓' : ''}</span>Edit help text
            </button>
          )}
          <button type="button" role="menuitem" tabIndex={-1} className={shellStyles.dropItem}
            onClick={() => choose(() => setDialog('about'))}>
            About CIRKS
          </button>
        </div>
      )}

      {(dialog === 'bug' || dialog === 'feature') && (
        <ReportDialog kind={dialog} page={pageFor(location.pathname)} settings={s} env={env}
          onClose={() => setDialog(null)} />
      )}
      {dialog === 'about' && (
        <AboutDialog settings={settings} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}
