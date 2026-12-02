// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// FoldChevron: THE mark beside anything that folds open and shut. It points
// right when shut and down when open. It replaces the small ▸/▾ text
// characters, which were hard to see (owner, 2026-12-02). A native
// <details>/<summary> gets the same chevron from globals.css, so the two match.
//
//   <button onClick={toggle} aria-expanded={open}><FoldChevron open={open} /> Attachments</button>
//
// Decorative only: the control that holds it says whether it is open
// (aria-expanded, or <details>).
import styles from './FoldChevron.module.css';

export default function FoldChevron({ open = false, className = '' }) {
  return (
    <svg
      className={`${styles.chevron} ${open ? styles.open : ''} ${className}`}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
      data-fold={open ? 'open' : 'shut'}
    >
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
