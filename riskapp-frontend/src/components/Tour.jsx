// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/Tour.jsx — the first-sign-in tour of the CIRKS model (docs/tour.md,
// issue #407).
//
// On a person's first sign-in a card floats over the page asking "Take a quick
// tour?". Each step then dims the page, rings one thing on it (mostly a box in
// Automap) and points an amber arrow at it, with a short explanation. Skip,
// End tour, Escape or Finish all mean it is not offered again; Tour in the top
// bar replays it.
//
// Where things are kept:
//   - "seen" in the browser (localStorage cirks.tour.<user id>), per person, as
//     Automap remembers whether it is folded. A new browser offers it again.
//   - the step in progress in the tab (sessionStorage cirks.tour.<user id>.run),
//     because every page draws its own Shell: opening a step's page unmounts
//     this component, and the new page's copy carries on from there.
//   - whether Automap was folded when the tour started, in the same place, so
//     it is put back as it was at the end.
//
// The words are help text (help/defaults/tour.js), so an administrator can
// reword them in edit mode: a help dot shows on the card while editing.
//
// If what a step points at is not on the screen (the person's role does not
// open that page, or the page has changed), the step shows as a centred card
// and the tour carries on: it never points at nothing.
//
// Props: tour    — from useTour(user) in Shell
//        automap — from useAutomap(user) in Shell: { folded, setFolded }
// Data: tour/steps.js. No API calls.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useHelp } from '../context/HelpContext';
import { HELP_DEFAULTS } from '../help/defaults';
import { HelpDot } from './HelpDot';
import { TOUR_INTRO, selectorFor, stepsFor } from '../tour/steps';
import styles from './Tour.module.css';

const seenKey = (id) => `cirks.tour.${id}`;
const runKey = (id) => `cirks.tour.${id}.run`;

// Browser storage can refuse (private browsing, full); the tour then lasts
// for this page only, which is harmless.
function read(store, key) {
  try { return JSON.parse(store.getItem(key)) || null; } catch { return null; }
}
function write(store, key, value) {
  try {
    if (value == null) store.removeItem(key);
    else store.setItem(key, JSON.stringify(value));
  } catch { /* kept for this page only */ }
}

// The tour's state for the person signed in.
//   run   null (no tour showing) or { step, restoreFolded }; step -1 is the
//         opening card, 0 onwards the steps of stepsFor(user)
//   seen  true once they have finished or turned it down
//   offer()             show the opening card
//   go(step, extra)     move to a step, keeping (or adding to) the rest of run
//   end()               close it, and never offer it again
export function useTour(user) {
  const id = user?.id;
  const [run, setRun] = useState(() => (id ? read(sessionStorage, runKey(id)) : null));
  const [seen, setSeen] = useState(() => (id ? !!read(localStorage, seenKey(id))?.seen : true));
  // Re-read when the person changes (sign-out, then someone else signs in).
  useEffect(() => {
    if (!id) return;
    setRun(read(sessionStorage, runKey(id)));
    setSeen(!!read(localStorage, seenKey(id))?.seen);
  }, [id]);
  const save = useCallback((next) => {
    setRun(next);
    if (id) write(sessionStorage, runKey(id), next);
  }, [id]);
  return {
    run,
    seen,
    offer: () => save({ step: -1 }),
    go: (step, extra = {}) => save({ ...(run || {}), ...extra, step }),
    end: () => {
      save(null);
      if (id) write(localStorage, seenKey(id), { seen: true });
      setSeen(true);
    },
  };
}

const reducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Where an element is on the screen, or null when it is not there.
function rectOf(selector) {
  const el = selector && document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}
const sameRect = (a, b) => (a === b) || (a && b && ['top', 'left', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) < 0.5));

// Keeps the rectangles of what a step points at up to date while it shows:
// Automap zooms, pages load and the window scrolls, so it is read every frame
// and only stored when it moves. Scrolls the target into view once.
function useTargetRects(selector, alsoSelector) {
  const [rects, setRects] = useState({ main: null, also: null });
  useEffect(() => {
    setRects({ main: null, also: null });
    if (!selector) return undefined;
    let scrolled = false;
    let handle;
    const raf = typeof requestAnimationFrame === 'function';
    const tick = () => {
      if (!scrolled) {
        const el = document.querySelector(selector);
        if (el) {
          el.scrollIntoView?.({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
          scrolled = true;
        }
      }
      const main = rectOf(selector);
      const also = rectOf(alsoSelector);
      setRects((prev) => (sameRect(prev.main, main) && sameRect(prev.also, also) ? prev : { main, also }));
      handle = raf ? requestAnimationFrame(tick) : setTimeout(tick, 100);
    };
    tick();
    return () => (raf ? cancelAnimationFrame(handle) : clearTimeout(handle));
  }, [selector, alsoSelector]);
  return rects;
}

// Where the edge of rectangle r meets the line from its centre towards (x, y).
function edgePoint(r, x, y) {
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const dx = x - cx, dy = y - cy;
  if (!dx && !dy) return [cx, cy];
  const s = Math.min(Math.abs((r.width / 2 + 6) / (dx || 1e-9)), Math.abs((r.height / 2 + 6) / (dy || 1e-9)));
  return [cx + dx * s, cy + dy * s];
}

const GAP = 56;      // room for the arrow between the card and what it points at
const MARGIN = 16;   // the card never comes nearer the window's edge than this

// The card's position, and the arrow from it to the target: below the target
// when there is room, else above; never over it.
function layout(target, card, win) {
  if (!target) return null;
  const below = target.top + target.height + GAP + card.height <= win.height - MARGIN
    || target.top - GAP - card.height < MARGIN;
  const top = below ? target.top + target.height + GAP : target.top - GAP - card.height;
  const cx = target.left + target.width / 2;
  const left = Math.min(Math.max(cx - card.width / 2, MARGIN), Math.max(MARGIN, win.width - card.width - MARGIN));
  const ax = Math.min(Math.max(cx, left + 24), left + card.width - 24);
  return {
    top: Math.max(MARGIN, top),
    left,
    arrow: below
      ? { x: ax, from: top - 6, to: target.top + target.height + 8, down: false }
      : { x: ax, from: top + card.height + 6, to: target.top - 8, down: true },
  };
}

export function Tour({ tour, automap }) {
  const { user, hasCapability } = useAuth();
  const { help, editMode } = useHelp();
  const navigate = useNavigate();
  const location = useLocation();
  const titleId = useId();
  const bodyId = useId();
  const cardRef = useRef(null);
  const [cardSize, setCardSize] = useState({ width: 380, height: 220 });
  const [win, setWin] = useState({ width: window.innerWidth, height: window.innerHeight });

  const steps = stepsFor(user);
  const run = tour.run;
  const index = run ? Math.min(run.step, steps.length - 1) : null;
  const step = run && index >= 0 ? steps[index] : null;
  // A step whose page this person cannot open is shown in place, unpointed.
  const allowed = !!step && (!step.cap || hasCapability(step.cap));
  const onPage = !!step && (!step.path || location.pathname === step.path);
  const selector = step && allowed && onPage ? selectorFor(step) : null;
  const alsoSelector = selector && step.also ? `#automap [data-box="${step.also}"]` : null;
  const { main: target, also } = useTargetRects(selector, alsoSelector);

  // Open the step's page. This page's Shell (and this component) then make way
  // for the next page's, which reads the step from sessionStorage.
  useEffect(() => {
    if (step?.path && allowed && location.pathname !== step.path) navigate(step.path);
  }, [step, allowed, location.pathname, navigate]);

  // A step that points into Automap needs it unfolded.
  useEffect(() => {
    if (step?.box && automap.folded) automap.setFolded(false);
  }, [step, automap]);

  // Follow the window's size, for placing the card.
  useEffect(() => {
    const onResize = () => setWin({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Measure the card, for placing it beside its target: again for each step
  // (its words change its height) and when the window changes width.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const w = el.offsetWidth || 380, h = el.offsetHeight || 220;
    setCardSize((s) => (s.width === w && s.height === h ? s : { width: w, height: h }));
  }, [run?.step, win.width, editMode]);

  // Each step takes the keyboard focus to its card, so a screen reader reads it.
  useEffect(() => {
    if (run) cardRef.current?.focus();
  }, [run?.step]); // eslint-disable-line react-hooks/exhaustive-deps -- once per step, not on every run object

  const finish = useCallback(() => {
    if (run && run.restoreFolded !== undefined && run.restoreFolded !== automap.folded) automap.setFolded(run.restoreFolded);
    tour.end();
    // Focus goes back to the Tour button, which is on every page (the element
    // that had it may have gone with the page the tour left).
    document.querySelector('[data-tour-button]')?.focus();
  }, [run, automap, tour]);
  const start = () => tour.go(0, { restoreFolded: automap.folded });
  const next = () => (index >= steps.length - 1 ? finish() : tour.go(index + 1));
  const back = () => { if (index > 0) tour.go(index - 1); };

  // The keyboard: Escape ends the tour; the arrow keys step through it.
  useEffect(() => {
    if (!run) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(); }
      else if (index >= 0 && e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (index > 0 && e.key === 'ArrowLeft') { e.preventDefault(); back(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!run) return null;

  // Keep Tab inside the card while it is open.
  const trapTab = (e) => {
    if (e.key !== 'Tab') return;
    const items = [...cardRef.current.querySelectorAll('button:not([disabled]), [href], [tabindex="0"]')];
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === cardRef.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  // The words: an administrator's saved text, else the shipped draft.
  const key = step ? step.helpKey : TOUR_INTRO.helpKey;
  const saved = help(key);
  const title = saved?.title || HELP_DEFAULTS[key]?.title;
  const body = saved?.body || HELP_DEFAULTS[key]?.body;

  const place = layout(target, cardSize, win);
  const pad = 6;

  return createPortal(
    <div className={styles.tour}>
      {/* The page is dimmed and cannot be clicked while the tour shows. */}
      <div className={target ? styles.blocker : `${styles.blocker} ${styles.dimmed}`} aria-hidden="true" />
      {target && (
        <div className={styles.spot} aria-hidden="true" style={{
          top: target.top - pad, left: target.left - pad, width: target.width + pad * 2, height: target.height + pad * 2,
        }} />
      )}
      {also && <div className={styles.alsoRing} aria-hidden="true" style={{
        top: also.top - pad, left: also.left - pad, width: also.width + pad * 2, height: also.height + pad * 2,
      }} />}
      {target && also && (() => {
        const [x1, y1] = edgePoint(target, also.left + also.width / 2, also.top + also.height / 2);
        const [x2, y2] = edgePoint(also, target.left + target.width / 2, target.top + target.height / 2);
        return (
          <svg className={styles.overlaySvg} aria-hidden="true">
            <defs>
              <marker id="tour-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0L10 5L0 10Z" className={styles.head} />
              </marker>
            </defs>
            <line x1={x1} y1={y1} x2={x2} y2={y2} className={styles.onLine} markerEnd="url(#tour-head)" />
          </svg>
        );
      })()}
      {place && (
        <svg className={styles.overlaySvg} aria-hidden="true">
          <g className={place.arrow.down ? styles.bobDown : styles.bobUp}>
            <line x1={place.arrow.x} y1={place.arrow.from} x2={place.arrow.x} y2={place.arrow.to + (place.arrow.down ? -10 : 10)} className={styles.arrow} />
            <path className={styles.arrowHead} d={place.arrow.down
              ? `M${place.arrow.x - 9} ${place.arrow.to - 12}L${place.arrow.x + 9} ${place.arrow.to - 12}L${place.arrow.x} ${place.arrow.to}Z`
              : `M${place.arrow.x - 9} ${place.arrow.to + 12}L${place.arrow.x + 9} ${place.arrow.to + 12}L${place.arrow.x} ${place.arrow.to}Z`} />
          </g>
        </svg>
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        className={place ? styles.card : `${styles.card} ${styles.centred}`}
        style={place ? { top: place.top, left: place.left } : undefined}
        data-pointing={place ? 'true' : 'false'}
        data-step={step ? step.id : 'intro'}
        onKeyDown={trapTab}
      >
        {step && <p className={styles.count}>Step {index + 1} of {steps.length}</p>}
        <h2 id={titleId} className={styles.title}>
          {title}
          {editMode && <> <HelpDot k={key} placement="bottom" /></>}
        </h2>
        <div id={bodyId}>
          <p className={styles.body}>{body}</p>
          {/* What the arrow shows, for someone who cannot see it. */}
          {place && step.where && <p className={styles.hidden}>Pointing at {step.where}.</p>}
          {step && !allowed && <p className={styles.note}>Your role does not open this page.</p>}
        </div>
        <div className={styles.buttons}>
          {step ? (
            <>
              <button type="button" className={styles.quiet} onClick={finish}>End tour</button>
              <span className={styles.spacer} />
              <button type="button" className={styles.secondary} onClick={back} disabled={index === 0}>Back</button>
              <button type="button" className={styles.primary} onClick={next}>
                {index >= steps.length - 1 ? 'Finish' : 'Next'}
              </button>
            </>
          ) : (
            <>
              <span className={styles.spacer} />
              <button type="button" className={styles.secondary} onClick={finish}>Not now</button>
              <button type="button" className={styles.primary} onClick={start}>Start tour</button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
