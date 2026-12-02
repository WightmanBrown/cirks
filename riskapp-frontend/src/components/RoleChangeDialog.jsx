// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/RoleChangeDialog.jsx — confirm a change to a component's roles
// (which questions about a system, "slots", it can answer). Opened by
// ComponentModal when an existing component's roles are edited, and by
// pages/SystemPatternsPage.jsx ("Which components fulfil which roles?").
// API: previewComponentRoles → GET /architecture/components/:id/roles?roles=…
// (the change made and rolled back, returning every system recording the
// component with the gaps it would gain or lose); setComponentRoles → PUT the
// same address with { roles, confirm_gaps }. The server refuses (409) a change
// that leaves a gap unless confirm_gaps is true.
// Styles partly come from pages/ScopesPage.module.css (`shared`).
import { useEffect, useState } from 'react';
import { previewComponentRoles, setComponentRoles } from '../api';
import shared from '../pages/ScopesPage.module.css';
import styles from './RoleChangeDialog.module.css';

// Changing what a component can answer (v178), with what it does first. Every
// system recording the component is read before and after; a change that leaves
// one of them with a gap must be confirmed with a tick. The preview is the real
// change rolled back, so it says what saving will do. Security solutions do not
// change: the triggers follow components, not roles.
//
// component: { id, name, roles }   roles: the roles it would have afterwards
// roleLabel(key) → words            onDone() after saving, onClose() to cancel
export function RoleChangeDialog({ component, roles, roleLabel, onDone, onClose }) {
  const [preview, setPreview] = useState(null);   // the server's preview, null while it is worked out
  const [error, setError] = useState('');
  const [sure, setSure] = useState(false);        // the "I understand … will show a gap" tick
  const [busy, setBusy] = useState(false);        // saving
  // The roles as one stable string, so the effect below re-runs when the set of
  // roles changes and not merely because the caller passed a new array.
  const rolesKey = [...roles].sort().join(',');
  // Ask for a fresh preview whenever the component or its proposed roles
  // change, and clear the tick: it was given for a different change.
  useEffect(() => {
    let live = true;
    setPreview(null); setSure(false);
    previewComponentRoles(component.id, roles).then(p => { if (live) setPreview(p); })
      .catch(e => live && setError(e?.response?.data?.error || 'Could not work out what this would do.'));
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-preview when the roles change, not on each render
  }, [component.id, rolesKey]);

  // A list of role keys in words ("nothing" for none).
  const words = (list) => (list.length ? list.map(roleLabel).join(', ') : 'nothing');
  // Only the systems the change actually affects are listed by name.
  const touched = (preview?.systems || []).filter(x => x.new_gaps.length || x.closed_gaps.length);
  // How many systems would gain a gap; above zero, saving needs the tick.
  const gaps = preview?.gaps_created || 0;

  // Save the roles. confirm_gaps is sent only when the preview found gaps, so
  // if something changed since the preview the server still refuses.
  async function save() {
    setBusy(true); setError('');
    try { await setComponentRoles(component.id, roles, gaps > 0); onDone(); }
    catch (e) { setError(e?.response?.data?.error || 'Not saved.'); setBusy(false); }
  }

  return (
    <div className={styles.dialog} role="dialog" aria-label={`Change what ${component.name} can answer`}>
      <p className={styles.change}>
        <b>{component.name}</b> can answer: <span className={styles.was}>{words(component.roles || [])}</span> → <b>{words(roles)}</b>
      </p>
      {!preview && !error && <p className={shared.muted}>Working out what this does…</p>}
      {preview && (
        <div className={`${styles.ripple} ${gaps ? styles.risky : ''}`}>
          <h4 className={styles.head}>What this change does</h4>
          <ul>
            <li><b>{preview.systems.length} system{preview.systems.length === 1 ? '' : 's'}</b> record{preview.systems.length === 1 ? 's' : ''} it.</li>
            {touched.map(x => (
              <li key={x.id}>
                {x.name}: {x.new_gaps.length > 0 && <span className={styles.bad}>loses {x.new_gaps.join(', ')}</span>}
                {x.new_gaps.length > 0 && x.closed_gaps.length > 0 && '; '}
                {x.closed_gaps.length > 0 && <span className={styles.good}>now answers {x.closed_gaps.join(', ')}</span>}
              </li>
            ))}
            {touched.length === 0 && <li>No slot is answered or left empty on any of them.</li>}
            <li>No security solution changes: the security pattern triggers follow components, not roles. No score changes.</li>
          </ul>
        </div>
      )}
      {error && <p className={shared.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        {gaps > 0 && (
          <label className={styles.sure}>
            <input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} />
            I understand {gaps} system{gaps === 1 ? '' : 's'} will show a gap
          </label>
        )}
        <button type="button" className={shared.primary} disabled={!preview || busy || (gaps > 0 && !sure)} onClick={save}>
          {busy ? 'Saving…' : 'Change what it can answer'}
        </button>
        <button type="button" className={shared.linkBtn} onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}
