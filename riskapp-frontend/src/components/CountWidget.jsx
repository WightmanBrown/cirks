// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/CountWidget.jsx — used by AnalystSignalsWidget,
// ControlEffectivenessWidget and SiroActionsWidget (each a thin wrapper that
// supplies the fetch and the words). No API call of its own.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import styles from './CountWidget.module.css';
import { HelpDot } from './HelpDot';

/**
 * Shared "big-count headline" dashboard widget (Pattern B). Canonical style is
 * the former SiroActionsWidget. Each caller supplies a `fetchCount` returning a
 * number; the rest is presentation.
 *
 * Props:
 *  - title, badge          header text + role chip
 *  - helpKey, helpPlacement optional ⓘ help key shown after the title
 *  - fetchCount            async () => number
 *  - errorText             message shown if fetchCount throws
 *  - singular / plural     count label (chosen by count === 1)
 *  - accent                'amber' | 'red' | 'none' (default) — tint when count > 0
 *  - to                    optional navigation target
 *  - linkLabel             optional footer link text (requires `to`)
 *  - clickable             whole widget navigates to `to` (renders footer as text)
 *  - zeroText              optional: shown instead of the number when count === 0
 */
// State: the count (null until loaded), loading, and the error text shown
// when fetchCount throws.
export function CountWidget({
  title,
  badge,
  fetchCount,
  errorText = 'Could not load data.',
  singular,
  plural,
  accent = 'none',
  to,
  linkLabel,
  clickable = false,
  zeroText,
  helpKey,
  helpPlacement = 'bottom',
}) {
  const [count,   setCount]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState(null);
  const navigate = useNavigate();

  // Runs whenever fetchCount changes identity. Callers pass an inline arrow,
  // so this refetches each time the parent re-renders. `cancelled` stops a
  // late answer from an earlier run (or after unmount) being shown.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const value = await fetchCount();
        if (!cancelled) setCount(value);
      } catch (err) {
        if (!cancelled) setError(errorText);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [fetchCount, errorText]);

  // The tint is only for a count above zero.
  const lit = count > 0 && accent !== 'none';
  const accentWidget = lit ? (accent === 'red' ? styles.accentRed : styles.accentAmber) : '';
  const accentCount  = lit ? (accent === 'red' ? styles.countRed  : styles.countAmber) : '';

  const go = to ? () => navigate(to) : undefined;
  // `clickable` makes the whole card a keyboard-usable button; otherwise only
  // the footer link navigates.
  const widgetProps = clickable && go
    ? { onClick: go, role: 'button', tabIndex: 0,
        onKeyDown: (e) => e.key === 'Enter' && go(), style: { cursor: 'pointer' } }
    : {};

  // zeroText replaces "0 things" with a sentence such as "Nothing pending".
  const showZero = zeroText != null && count === 0;

  return (
    <div className={`${styles.widget} ${accentWidget}`} {...widgetProps}>
      <div className={styles.header}>
        <span className={styles.title}>{title}{helpKey && <HelpDot k={helpKey} placement={helpPlacement} />}</span>
        <span className={styles.badge}>{badge}</span>
      </div>

      <div className={styles.body}>
        {loading && (
          <div className={styles.skeleton} aria-label="Loading…">
            <div className={styles.skeletonCount} />
            <div className={styles.skeletonLabel} />
          </div>
        )}

        {!loading && error && <p className={styles.error}>{error}</p>}

        {!loading && !error && showZero && (
          <span className={styles.countLabel}>{zeroText}</span>
        )}

        {!loading && !error && !showZero && (
          <>
            <span className={`${styles.count} ${accentCount}`}>{count}</span>
            <span className={styles.countLabel}>
              {count === 1 ? singular : plural}
            </span>
          </>
        )}
      </div>

      {!loading && !error && linkLabel && to && (
        <div className={styles.footer}>
          {clickable
            ? <span className={styles.link}>{linkLabel}</span>
            : <Link to={to} className={styles.link}>{linkLabel}</Link>}
        </div>
      )}
    </div>
  );
}
