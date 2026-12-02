// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/Modal.jsx — the shared dialog frame, used by AddControlModal,
// ExceptionFormModal, RiskCreateModal and WithdrawControlDialog. No API calls.
import { useEffect, useRef } from 'react';
import styles from './Modal.module.css';

// The elements Tab can reach, for the focus trap below.
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), ' +
  'input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Shared modal shell: full-screen backdrop + centring + the cross-cutting
 * behaviour every dialog needs:
 *   - click-outside-to-close and Escape-to-close (both suppressed while `busy`)
 *   - `role="dialog" aria-modal aria-label`
 *   - focus management: focus moves into the dialog on open, Tab/Shift-Tab are
 *     trapped inside it, and focus returns to the previously-focused element on
 *     close (this is what makes `aria-modal` honest).
 *
 * The panel itself stays the caller's responsibility (each modal keeps its own
 * width/padding), passed as children — typically a `<div className={styles.modal}>`.
 *
 * Props: label — the dialog's accessible name; onClose — called on Escape or a
 * click on the backdrop; busy — true while the dialog is saving, so it cannot
 * be closed half way; children — the panel.
 */
export function Modal({ label, onClose, busy = false, children }) {
  const backdropRef = useRef(null);
  const restoreRef  = useRef(null);

  // Focus into the dialog on mount; restore focus to the opener on unmount.
  // Runs once: restoreRef remembers what had focus when the dialog opened.
  useEffect(() => {
    restoreRef.current = document.activeElement;
    const root = backdropRef.current;
    const first = root?.querySelector(FOCUSABLE);
    (first || root)?.focus();
    return () => {
      const el = restoreRef.current;
      if (el && typeof el.focus === 'function') el.focus();
    };
  }, []);

  // Escape closes; Tab is trapped within the dialog. Re-registered when onClose
  // or busy changes so the handler never uses a stale value. Listens on the
  // window, so it works wherever focus is.
  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape' && !busy) {
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = backdropRef.current;
      if (!root) return;
      const items = root.querySelectorAll(FOCUSABLE);
      if (items.length === 0) return;
      const first = items[0];
      const last  = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  // Only a click on the backdrop itself closes; a click inside the panel
  // bubbles up with a different target and is ignored.
  function onBackdrop(e) {
    if (e.target === e.currentTarget && !busy) onClose();
  }

  return (
    <div
      ref={backdropRef}
      className={styles.backdrop}
      onClick={onBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
    >
      {children}
    </div>
  );
}
