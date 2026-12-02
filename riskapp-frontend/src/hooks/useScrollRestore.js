// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// hooks/useScrollRestore.js — used by every long list page (risk register,
// systems, assets, services, control library, SoA, component libraries,
// threats, security solutions, suppliers, system patterns, audit log).
// No API calls. Positions are kept in sessionStorage under `cirks.scroll.<key>`,
// so they last for the browser tab and are forgotten when it closes.
import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const PREFIX = 'cirks.scroll.';
// Read and write a saved position. Both swallow storage errors (private
// browsing, storage switched off): the page then simply opens at the top.
const read = (key) => {
  try { const v = sessionStorage.getItem(PREFIX + key); return v == null ? null : Number(v); } catch { return null; }
};
const write = (key, y) => {
  try { sessionStorage.setItem(PREFIX + key, String(Math.round(y))); } catch { /* storage blocked: nothing remembered */ }
};

/**
 * Back to a long list lands where you left it.
 *
 * Every list page fetches its rows when it opens, so when the browser tries to
 * restore the scroll position on Back the page is still short and it lands at
 * the top. This remembers the position of each visit (each history entry, in
 * sessionStorage) and, on Back or Forward, scrolls there once the page says its
 * rows are drawn: pass `ready` = data loaded.
 *
 * Arriving any other way (a link, the menu) changes nothing. Keep the list's
 * own search, filters and sort in the address too (useUrlState), or Back
 * returns to the right height of a different list.
 */
export function useScrollRestore(ready) {
  const { key } = useLocation();        // React Router's id for this history entry
  const navType = useNavigationType();  // 'POP' for Back/Forward, 'PUSH'/'REPLACE' otherwise
  const settled = useRef(null);   // the history entry whose position is settled

  // Decide once per history entry: on Back/Forward, wait until `ready` and
  // jump to the saved position; any other arrival just starts recording.
  useEffect(() => {
    if (settled.current === key) return;
    // 'default' is a page opened afresh (typed or bookmarked): nothing to return to.
    if (navType !== 'POP' || key === 'default') {
      settled.current = key;
      write(key, window.scrollY);   // a search or filter change replaces the entry; keep its place
      return;
    }
    if (!ready) return;
    const y = read(key);
    if (y != null) window.scrollTo(0, y);
    settled.current = key;
  }, [key, navType, ready]);

  // Record the position as the user scrolls, at most once per animation frame
  // (scroll events fire far more often than that).
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // Not before the position is settled: while the rows load the page is
        // short, and the browser's clamped scroll would overwrite the saved one.
        if (settled.current === key) write(key, window.scrollY);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [key]);
}
