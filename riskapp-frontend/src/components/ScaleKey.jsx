// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/ScaleKey.jsx — the key to the likelihood and impact scales (owner,
// 2026-12-07): what each value 1–5 means. Likelihood is read two ways: how often
// the attack would succeed (the scale's own words), or how easy it is to carry
// through to success (docs/attacker-capability.md). Neither changes a value; the
// key only helps a person choose one.
//
//   <ScaleKey />                       both tables, beside the risk page's grid
//   <ScaleKeyTip scale="probability"/> a small "key" button that shows the
//                                      compact table on hover, focus or click;
//                                      every likelihood picker carries one
//                                      (ChipSelector, ProbabilityLine)
//
// The tip's popover is placed as HelpDot's is (placePopover, rendered into
// <body>), so a table or a modal cannot cut it off. No API calls.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { placePopover } from './HelpDot';
import { rawColorClass, chipClass } from '../utils/riskColors';
import {
  IMPACT_WORDS, PROBABILITY_WORDS, LIKELIHOOD_DIFFICULTY_WORDS, LIKELIHOOD_DIFFICULTY_MEANINGS,
} from '../utils/ratingScale';
import styles from './ScaleKey.module.css';

const VALUES = [5, 4, 3, 2, 1];   // highest first, as the grid reads upwards

function Value({ v }) {
  return <span className={`${chipClass()} ${rawColorClass(v)} ${styles.value}`}>{v}</span>;
}

/** The likelihood table: value, frequency, difficulty. `compact` drops the meanings. */
export function LikelihoodKey({ compact = false }) {
  return (
    <table className={`${styles.table} ${compact ? styles.compact : ''}`}>
      <caption className={styles.caption}>Likelihood</caption>
      <thead>
        <tr><th scope="col">Value</th><th scope="col">Frequency</th><th scope="col">Difficulty</th></tr>
      </thead>
      <tbody>
        {VALUES.map(v => (
          <tr key={v}>
            <td><Value v={v} /></td>
            <td>{PROBABILITY_WORDS[v - 1]}</td>
            <td>
              {LIKELIHOOD_DIFFICULTY_WORDS[v - 1]}
              {!compact && <span className={styles.meaning}>{LIKELIHOOD_DIFFICULTY_MEANINGS[v - 1]}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The impact table: value, word. */
export function ImpactKey({ compact = false }) {
  return (
    <table className={`${styles.table} ${compact ? styles.compact : ''}`}>
      <caption className={styles.caption}>Impact</caption>
      <thead>
        <tr><th scope="col">Value</th><th scope="col">Word</th></tr>
      </thead>
      <tbody>
        {VALUES.map(v => (
          <tr key={v}><td><Value v={v} /></td><td>{IMPACT_WORDS[v - 1]}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

/** Both tables, for the space beside the risk page's grid. */
export function ScaleKey() {
  return (
    <div className={styles.key} aria-label="What the likelihood and impact values mean">
      <LikelihoodKey />
      <ImpactKey />
      <p className={styles.note}>
        Read likelihood either way: how often the attack would succeed, or how easy it is to carry through to success.
      </p>
    </div>
  );
}

/**
 * A small "key" button beside a picker; shows the compact table on hover, focus
 * or click, closes on Escape, a click elsewhere, or the pointer leaving.
 * @param {'probability'|'impact'} scale
 */
export function ScaleKeyTip({ scale = 'probability', placement = 'right' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);
  const popId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const onClick = (e) => {
      if (!btnRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onClick); };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      if (!btnRef.current || !popRef.current) return;
      setPos(placePopover(btnRef.current.getBoundingClientRect(), popRef.current.getBoundingClientRect(),
        placement, { width: window.innerWidth, height: window.innerHeight }));
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open, placement]);

  const label = scale === 'impact' ? 'What the impact values mean' : 'What the likelihood values mean';
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={styles.tipBtn}
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? popId : undefined}
        onClick={() => setOpen(o => !o)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={(e) => { if (!popRef.current?.contains(e.relatedTarget)) setOpen(false); }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => { if (!popRef.current?.contains(e.relatedTarget)) setOpen(false); }}
      >key</button>
      {open && createPortal(
        <div
          ref={popRef}
          id={popId}
          role="tooltip"
          className={styles.pop}
          style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
          onMouseLeave={(e) => { if (!btnRef.current?.contains(e.relatedTarget)) setOpen(false); }}
        >
          {scale === 'impact' ? <ImpactKey compact /> : <LikelihoodKey compact />}
        </div>,
        document.body,
      )}
    </>
  );
}
