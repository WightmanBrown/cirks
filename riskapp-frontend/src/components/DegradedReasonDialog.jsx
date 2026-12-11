// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/DegradedReasonDialog.jsx — asks why a component is degraded on a
// system before the state is saved (v199). Degraded moves the objectives the
// part delivers, and the risks with them, and nobody can act on it without
// knowing what is wrong, so the API refuses degraded without a reason.
//
// Used through the hook, so every place that sets a part's state asks the
// same way:
//   const { askWhyDegraded, reasonDialog } = useDegradedReason();
//   const reason = await askWhyDegraded('Wazuh agent');   // null = cancelled
//   …render {reasonDialog} somewhere in the component.
// No API calls: the caller saves the state with the reason.

import { useCallback, useRef, useState } from 'react';
import { Modal } from './Modal';
import styles from './DegradedReasonDialog.module.css';

// The dialog itself. Props: componentName (for the question), initial (a
// reason already recorded, to edit), onAnswer(reason) and onCancel().
export function DegradedReasonDialog({ componentName, initial = '', onAnswer, onCancel }) {
  const [reason, setReason] = useState(initial);
  const [error, setError] = useState('');

  function submit(e) {
    e.preventDefault();
    if (!reason.trim()) { setError('Say what is wrong: the reason is kept with the component on this system.'); return; }
    onAnswer(reason.trim());
  }

  return (
    <Modal label={`Why is ${componentName} degraded?`} onClose={onCancel}>
      <form className={styles.modal} onSubmit={submit}>
        <h2 className={styles.title}>Why is {componentName} degraded on this system?</h2>
        <p className={styles.lede}>
          Say what is wrong, so the people deciding what to do about it know. It is shown wherever the
          component appears degraded, with your name and the date.
        </p>
        <label className={styles.field}>
          <span className={styles.label}>Reason</span>
          <textarea className={styles.input} rows={3} maxLength={1000} value={reason} autoFocus
                    placeholder="e.g. Agents are two versions behind the manager; the upgrade is not yet certified."
                    onChange={(e) => { setReason(e.target.value); setError(''); }} />
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="button" className={styles.cancel} onClick={onCancel}>Cancel</button>
          <button type="submit" className={styles.primary}>Mark degraded</button>
        </div>
      </form>
    </Modal>
  );
}

// The hook: askWhyDegraded(componentName, initial?) opens the dialog and
// resolves with the reason typed, or null if the person cancels;
// reasonDialog is the element to render (null while closed).
export function useDegradedReason() {
  const [open, setOpen] = useState(null);       // { componentName, initial }
  const resolver = useRef(null);
  const askWhyDegraded = useCallback((componentName, initial = '') => new Promise((resolve) => {
    resolver.current = resolve;
    setOpen({ componentName, initial });
  }), []);
  const finish = (value) => { setOpen(null); resolver.current?.(value); resolver.current = null; };
  const reasonDialog = open
    ? <DegradedReasonDialog componentName={open.componentName} initial={open.initial}
                            onAnswer={finish} onCancel={() => finish(null)} />
    : null;
  return { askWhyDegraded, reasonDialog };
}

// The reason line shown under a degraded part: what is wrong, who said so and
// when, or that nobody has said (a state recorded before v199). Props: the
// part's row ({ status_reason, status_set_by_name?, status_set_at? }).
export function DegradedReason({ part }) {
  if (!part?.status_reason) return <span className={styles.missing}>No reason recorded</span>;
  const when = part.status_set_at ? new Date(part.status_set_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  const who = [part.status_set_by_name, when].filter(Boolean).join(', ');
  return (
    <span className={styles.reason}>
      {part.status_reason}{who && <span className={styles.who}> — {who}</span>}
    </span>
  );
}
