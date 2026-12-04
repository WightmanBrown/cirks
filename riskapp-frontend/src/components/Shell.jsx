// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/Shell.jsx — the frame around every signed-in page: the top bar with
// the CIRKS brand, the main menu, the Automap and Tour buttons, the help-editing
// switch, the active role, the Change Role button, the account link and Sign out. Pages wrap their content in
// <Shell>; almost every page in pages/ does (RunMeetingPage is the deliberate
// exception: the meeting kiosk is full screen). Also used by ReviewQueue,
// QuestionPage and CapabilityGate.
//
// Props: children — the page content, drawn under the top bar, after Automap
// (components/Automap.jsx) when the person has it unfolded. The first-sign-in
// tour (components/Tour.jsx) floats over it all when it is showing.
// API calls: none directly. useMenuMode reads and saves the person's menu
// choice (GET/PUT /users/me/menu-mode); logout() comes from AuthContext.
// CLAUDE.md: "CIRKS is the user-facing brand only" — the top-bar tag is one of
// the few places the name appears. The menu decides what is SHOWN, never what
// is allowed: the API's capability checks are the real authority.
import { PatternChip } from './PatternChip';
import { useState, useRef, useEffect } from 'react';
import { useAuth }                    from '../context/AuthContext';
import { useHelp }                    from '../context/HelpContext';
import { useNavigate, useLocation }   from 'react-router-dom';
import { getRoleHome }                from '../utils/getRoleHome';
import { useMenuMode }                from '../hooks/useMenuMode';
import { Automap, useAutomap }        from './Automap';
import { Tour, useTour }              from './Tour';
import styles from './Shell.module.css';
import FoldChevron from './FoldChevron';

// The main menu, in the order it appears across the top bar.
// Each nav item declares a `cap` (RBAC capability key) that gates its visibility,
// resolved against the caller's capability set (Phase 4). Items without a clean
// capability mapping fall back to a `roles` array.
// Rendering logic:
//   0 visible items → group hidden
//   1 visible item  → rendered as a plain link using that item's label
//   2+ visible items → rendered as dropdown using the group label
// Other item fields:
//   type    'divider' (a line) or 'header' (a small section title); no path.
//   full    true = left out of the simple menu (v183, the design and library
//           pages). The page is still reachable from links elsewhere.
//   pattern which PatternChip icon to draw before the label.
// roles: null means "every signed-in person".
// An entry may appear in two groups (System patterns, Standard builds); the
// count of hidden entries below counts each page once.
const NAV_GROUPS = [
  { label: 'Dashboard', path: '/dashboard', roles: null },
  { label: 'Knowledge', path: '/knowledge', cap: 'knowledge.query' },

  {
    label: 'Risk Management', dropdown: true,
    items: [
      { label: 'Current Risks',        path: '/risks/current',  cap: 'risk_heatmap.read' },
      { label: 'New Risks',            path: '/risks/future',   cap: 'risk_heatmap.read' },
      { label: 'Pending Review',       path: '/risks/pending',  cap: 'governance.review' },
      { label: 'Threats',              path: '/threats',        cap: 'threats.read', full: true },
      { label: 'Security Actions',     path: '/actions',        cap: 'actions.read' },
      { label: 'Security Exceptions',  path: '/exceptions',     cap: 'exceptions.read' },
      { label: 'Assurance Findings',   path: '/findings',       cap: 'findings.read' },
      { label: 'Impact Tables',         path: '/impact-tables',      cap: 'bil.read' },
      { type: 'divider' },
      { type: 'header', label: 'Security Meetings' },
      { label: 'All Meetings',    path: '/meetings',       cap: 'meetings.read' },
      { label: 'Plan Meeting',    path: '/meetings/plan',  cap: 'meetings.write' },
      { label: 'Acceptance Queue', path: '/acceptance-queue', cap: 'actions.adopt_queue' },
    ],
  },

  {
    label: 'Business Architecture', dropdown: true,
    items: [
      { label: 'Organisation',       path: '/departments', roles: null },
      { type: 'divider' },
      { label: 'Business Services',  path: '/services', cap: 'services.read' },
      { label: 'Information Assets', path: '/assets',   cap: 'assets.read' },
      { label: 'Systems',            path: '/systems',  cap: 'systems.read' },
      // Also under Security Controls → Security Architecture (v177).
      { label: 'System patterns',    path: '/system-patterns', cap: 'controls.read', pattern: 'template', full: true },
      { label: 'Suppliers',          path: '/suppliers', cap: 'suppliers.read' },
      { type: 'divider' },
      { type: 'header', label: 'System Components' },
      { label: 'People & Groups',       path: '/people-groups', cap: 'components.read' },
      { label: 'Processes',             path: '/processes',     cap: 'components.read' },
      { label: 'Technology Components', path: '/technology',    cap: 'components.read' },
      { label: 'Facilities',            path: '/facilities',    cap: 'components.read' },
      // Also under Security Controls → Security Architecture: the patterns are
      // sets of components, so they are found from here too (owner, 2026-10-02).
      { label: 'Standard builds', path: '/architecture-patterns', cap: 'controls.read', pattern: 'pattern', full: true },
    ],
  },

  {
    label: 'Security Controls', dropdown: true,
    items: [
      { label: 'Control Library',            path: '/controls',    cap: 'controls.read', full: true },
      { label: 'Statement of Applicability', path: '/soa',         cap: 'controls.read', full: true },
      { label: 'Scopes',                     path: '/scopes',      cap: 'controls.read', full: true },
      { label: 'Policies & documents',       path: '/policies-documents', cap: 'components.read' },
      { label: 'Remediation roll-up',        path: '/remediation', cap: 'actions.read', full: true },
      { type: 'divider' },
      { type: 'header', label: 'Security Architecture' },
      { label: 'Security solutions',            path: '/security-solutions',        cap: 'controls.read', pattern: 'solution', full: true },
      { label: 'Security solution patterns',    path: '/security-solution-patterns', cap: 'controls.read', pattern: 'solution', full: true },
      { label: 'System patterns', path: '/system-patterns',          cap: 'controls.read', pattern: 'template', full: true },
      { label: 'Security pattern triggers',     path: '/security-pattern-triggers', cap: 'controls.read', full: true },
      { label: 'Standard builds',  path: '/architecture-patterns',     cap: 'controls.read', pattern: 'pattern', full: true },
    ],
  },

  {
    label: 'Setup', dropdown: true,
    items: [
      // Loading control objectives and standards; gated on controls.import.
      { label: 'Objectives & standards', path: '/setup/control-sets', cap: 'controls.import' },
    ],
  },

  {
    label: 'Admin', dropdown: true,
    items: [
      { label: 'Risk Appetite',      path: '/admin/risk-appetite', cap: 'risk_appetite.write' },
      { label: 'Account Management', path: '/admin/users',  cap: 'admin.manage' },
      { label: 'Access Control',     path: '/admin/rbac',   cap: 'admin.manage' },
      { label: 'Audit Log',          path: '/admin/audit',  cap: 'admin.manage' },
      { label: 'API Keys',           path: '/admin/api-keys', cap: 'admin.manage' },
      { label: 'Help Content',       path: '/admin/help',   cap: 'admin.manage' },
      { label: 'Colours & Fonts',    path: '/admin/colours', cap: 'admin.manage' },
    ],
  },

  {
    label: 'SIRO', dropdown: true,
    items: [
      { label: 'Review Cycles', path: '/siro/cycles', cap: 'siro.review' },
    ],
  },

  {
    label: 'Insights', dropdown: true,
    items: [
      { label: 'Insights', path: '/reporting', roles: null },
      { label: 'My department',       path: '/reporting/department', cap: 'reports.department' },
      { label: 'My systems',          path: '/reporting/systems', cap: 'reports.department' },
      { label: 'Board summary',       path: '/reporting/board', cap: 'reports.read' },
      { label: 'SIRO report',         path: '/reporting/siro', cap: 'reports.read' },
      { label: 'CISO report',         path: '/reporting/ciso', cap: 'reports.read' },
      { label: 'My work',             path: '/reporting/analyst', cap: 'risks.write' },
      { label: 'Unknown risk',        path: '/reporting/unknown', cap: 'reports.read' },
      { label: 'Who owns what',       path: '/reporting/owners', cap: 'reports.read' },
      { label: 'Security team',       path: '/reporting/team', cap: 'reports.read' },
      { label: 'Audit readiness',     path: '/reporting/audit', cap: 'reports.read' },
      { label: 'Is the record current?', path: '/reporting/record', cap: 'reports.read' },
    ],
  },

];

// Drop section headers and dividers left with nothing under them (the simple
// menu can empty a whole section, such as Security Architecture).
// Exported so Shell.test.jsx can check it directly.
// A header is dropped when no real entry follows it before the next divider or
// header; a divider is dropped when it would be first, follow another divider
// or header, or have nothing after it.
export function tidyMenu(items) {
  const out = [];
  for (let n = 0; n < items.length; n++) {
    const i = items[n];
    if (i.type) {
      // Look ahead: where is the next real entry, and the next divider/header?
      const rest = items.slice(n + 1);
      const nextReal = rest.findIndex(x => !x.type);
      const nextStruct = rest.findIndex(x => x.type);
      if (nextReal === -1 || (nextStruct !== -1 && nextStruct < nextReal && i.type === 'header')) continue;
      if (i.type === 'divider' && (out.length === 0 || out[out.length - 1].type)) continue;
    }
    out.push(i);
  }
  return out;
}

// The foot of every dropdown: switch between the simple and the full menu
// (v183). Says how many entries the full menu adds, so it is never a mystery.
// Props: menu — { simple, hidden, toggle } built in Shell, or null when the
// person's menu has no "full only" entries (then there is nothing to switch);
// onDone — closes the dropdown before the switch is saved.
function MenuSwitch({ menu, onDone }) {
  if (!menu) return null;
  const text = menu.simple
    ? `Show the full menu${menu.hidden ? ` (${menu.hidden} more)` : ''}`
    : 'Show the simple menu';
  return (
    <>
      <hr className={styles.dropDivider} />
      <button type="button" className={styles.dropSwitch}
        title="The simple menu leaves out the design and library pages. They are still reachable from links on other pages."
        onClick={async () => { onDone(); await menu.toggle(); }}>
        {text}
      </button>
    </>
  );
}

// One menu group shown as a dropdown button. Keeps only whether it is open.
// Props: label, items (already filtered and tidied), location and navigate
// (passed down from Shell rather than re-read), menu (for MenuSwitch).
// The button is highlighted when the current address starts with any item's
// path. Navigating passes state.fromMenu so a page can tell a menu visit from
// a Back/Forward one.
function DropdownNavItem({ label, items, location, navigate, menu }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const isActive = items.some(i => i.path && location.pathname.startsWith(i.path));

  // Close the dropdown on a click anywhere outside it.
  useEffect(() => {
    function handler(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <div className={styles.dropdownWrap} ref={ref}>
      <button
        className={isActive ? styles.navLinkActive : styles.navLink}
        onClick={() => setOpen(o => !o)}
      >
        {label.includes(' ') ? `${label.slice(0, label.lastIndexOf(' '))} ` : ''}
        <span className={styles.navNoWrap}>{label.slice(label.lastIndexOf(' ') + 1)}<FoldChevron open className={styles.dropCaret} /></span>
      </button>
      {open && (
        <div className={styles.dropdownMenu}>
          {items.map((i, idx) => {
            if (i.type === 'divider') return <hr key={idx} className={styles.dropDivider} />;
            if (i.type === 'header')  return <div key={idx} className={styles.dropHeader}>{i.label}</div>;
            return (
              <button
                key={i.path}
                className={location.pathname.startsWith(i.path) ? styles.dropItemActive : styles.dropItem}
                onClick={() => { navigate(i.path, { state: { fromMenu: true } }); setOpen(false); }}
              >
                {i.pattern && <><PatternChip kind={i.pattern} iconOnly />{' '}</>}{i.label}
              </button>
            );
          })}
          <MenuSwitch menu={menu} onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

// The frame itself. Holds no state of its own beyond what the hooks keep.
export function Shell({ children }) {
  const { user, logout, hasCapability, capabilitiesReady } = useAuth();
  const { canEditHelp, editMode, setEditMode } = useHelp();
  const navigate = useNavigate();
  const location = useLocation();
  const role = user?.role;
  // Automap (docs/automap.md): folded or not, and its view, for this person.
  const automap = useAutomap(user);
  // The tour (docs/tour.md): offered once, on a person's first sign-in, when
  // their capabilities are known (a step's page depends on them).
  const tour = useTour(user);
  useEffect(() => {
    if (user?.id && capabilitiesReady && !tour.seen && !tour.run) tour.offer();
  }, [user?.id, capabilitiesReady, tour.seen, tour.run]); // eslint-disable-line react-hooks/exhaustive-deps -- tour.offer is a new function each render

  // An item is visible if its capability is held, or (legacy) its role matches.
  // Header/divider items are structural — always passed through.
  const allowed = (i) => i.type ? true : (i.cap ? hasCapability(i.cap) : (!i.roles || i.roles.includes(role)));
  // v183: the simple menu leaves out the entries marked `full` (the design and
  // library pages). Still reachable by link; only the menu changes.
  const menuMode = useMenuMode();
  // Visible = allowed for this person AND not left out by the simple menu.
  const itemVisible = (i) => allowed(i) && !(menuMode.simple && i.full);
  // The pages the simple menu leaves out that this person could open, counted
  // once each (a Set of paths, because two pages sit in two groups). None means
  // the switch would change nothing, so it is not offered.
  const hiddenPaths = new Set(NAV_GROUPS.flatMap(g => g.items || []).filter(i => !i.type && i.full && allowed(i)).map(i => i.path));
  const menu = hiddenPaths.size === 0 ? null : {
    simple: menuMode.simple,
    hidden: hiddenPaths.size,
    toggle: () => menuMode.setMenuMode(menuMode.simple ? 'full' : 'simple'),
  };

  // Draw one entry of NAV_GROUPS: a plain button, a single-item group shown as
  // a plain button, a dropdown, or nothing when the person can see none of it.
  function renderNavGroup(group) {
    if (!group.dropdown) {
      if (group.cap && !hasCapability(group.cap)) return null;
      if (group.roles && !group.roles.includes(role)) return null;
      const active = location.pathname.startsWith(group.path);
      return (
        <button
          key={group.path}
          className={active ? styles.navLinkActive : styles.navLink}
          onClick={() => navigate(group.path, { state: { fromMenu: true } })}
        >
          {group.label}
        </button>
      );
    }

    const visible = tidyMenu(group.items.filter(itemVisible));
    if (visible.length === 0) return null;

    // One entry left: show it as a plain link with its own label.
    if (visible.length === 1 && !visible[0].type) {
      const item = visible[0];
      const active = location.pathname.startsWith(item.path);
      return (
        <button
          key={group.label}
          className={active ? styles.navLinkActive : styles.navLink}
          onClick={() => navigate(item.path, { state: { fromMenu: true } })}
        >
          {item.label}
        </button>
      );
    }

    return (
      <DropdownNavItem
        key={group.label}
        label={group.label}
        items={visible}
        location={location}
        navigate={navigate}
        menu={menu}
      />
    );
  }

  async function handleLogout() {
    await logout();
    navigate('/login');
  }

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div
          className={styles.brand}
          onClick={() => navigate(getRoleHome(role))}
          role="link"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && navigate(getRoleHome(role))}
          style={{ cursor: 'pointer' }}
        >
          <span className={styles.brandMark}>▲</span>
          <span className={styles.brandName}>CIRKS</span>
          {/* The console's name beside the CIRKS mark (owner, 2026-12-02: was "Governance Console"). */}
          <span className={styles.brandSub}>Cyber Knowledge Console</span>
        </div>

        <nav className={styles.navLinks}>
          {NAV_GROUPS.map(group => renderNavGroup(group))}
        </nav>

        <nav className={styles.nav}>
          {/* One button folds and unfolds Automap on every page at once. */}
          <button
            type="button"
            className={automap.folded ? styles.changeRoleBtn : `${styles.changeRoleBtn} ${styles.automapOn}`}
            aria-expanded={!automap.folded}
            aria-controls="automap"
            onClick={() => automap.setFolded(!automap.folded)}
            title={automap.folded ? 'Show Automap, the CIRKS model, above every page' : 'Fold Automap away on every page'}
          >
            <FoldChevron open={!automap.folded} /> Automap
          </button>
          {/* Replays the tour of the CIRKS model (the first-sign-in tour). */}
          <button
            type="button"
            className={styles.changeRoleBtn}
            data-tour-button
            onClick={() => tour.offer()}
            title="Take the quick tour of the CIRKS model again"
          >
            Tour
          </button>
          {/* Only those allowed to edit help (HelpContext) see this switch. */}
          {canEditHelp && (
            <button
              className={styles.changeRoleBtn}
              onClick={() => setEditMode(e => !e)}
              title="Toggle in-app help editing — click any ⓘ to write its description"
              style={editMode ? { borderColor: 'var(--amber)', color: 'var(--amber)' } : undefined}
            >
              {editMode ? '✓ Editing help' : '✎ Edit help'}
            </button>
          )}
          <span className={styles.badge}>
            {role?.replace(/_/g, ' ').toUpperCase()}
          </span>
          {/* Only people with more than one role can switch. */}
          {user?.roles?.length > 1 && (
            <button
              className={styles.changeRoleBtn}
              data-tour="change-role"
              onClick={() => navigate('/select-role')}
            >
              Change Role
            </button>
          )}
          <button className={styles.userEmail} onClick={() => navigate('/account')}
            title="My account: two-factor sign-in">{user?.email}</button>
          <button className={styles.logoutBtn} onClick={handleLogout}>
            Sign out
          </button>
        </nav>
      </header>

      <main className={styles.main}>
        {!automap.folded && <Automap view={automap.view} setView={automap.setView} />}
        {children}
      </main>
      <Tour tour={tour} automap={automap} />
    </div>
  );
}
