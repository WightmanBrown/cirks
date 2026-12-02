// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// hooks/useTableSort.js — click-to-sort for list tables, used by most list
// and report pages with the <SortableTh> column header. Sorting happens in the
// browser on rows already fetched; no API calls.
import { useCallback, useMemo, useState } from 'react';

// Sort `rows` by `accessor(row)`, ascending or descending. A null/undefined/''
// value always sorts to the bottom, regardless of direction (matches the
// "unrated sorts last" convention used on RiskSummaryPage). Numbers compare
// numerically; everything else compares as a case-insensitive locale string,
// with any digits inside it compared as numbers.
// The value as a number if it is one (or a numeric string), else null.
const asNumber = (v) => {
  if (typeof v === 'number') return v;
  // Postgres COUNT()/bigint columns arrive as numeric strings — treat those as
  // numbers so counts/scores sort 2 < 10, not "10" < "2".
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return null;
};

// Returns a sorted copy; `rows` itself is not changed. Exported for tests and
// for pages that sort without the hook.
export function sortRows(rows, accessor, dir = 'asc') {
  const factor = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const va = accessor(a);
    const vb = accessor(b);
    const na = va == null || va === '';  // a has no value
    const nb = vb == null || vb === '';  // b has no value
    if (na && nb) return 0;
    if (na) return 1;   // blanks always at the bottom…
    if (nb) return -1;  // …regardless of direction
    const nva = asNumber(va);  // a as a number, or null if it is text
    const nvb = asNumber(vb);
    if (nva !== null && nvb !== null) return (nva - nvb) * factor;
    // numeric: digits inside text compare as numbers, so a reference ending .9
    // sorts before one ending .10 (CIRKS1.AA-9 < CIRKS1.AA-10).
    return String(va).localeCompare(String(vb), undefined, { sensitivity: 'base', numeric: true }) * factor;
  });
}

// Reusable client-side column sort for list tables. Pair with <SortableTh>.
// `accessors` maps a column key → (row) => value. `defaultCompare` (optional)
// orders the rows when no column is active, so a list keeps its meaningful
// default order until the user clicks a header. Clicking a header cycles
// ascending → descending → back to the default order.
// `state` (optional) is a `[sort, setSort]` pair to use instead of the hook's
// own, e.g. useUrlSortState() to keep the sort in the address.
export function useTableSort(rows, { accessors = {}, defaultCompare = null, state = null } = {}) {
  // key + dir in ONE state object so a single pure updater cycles them
  // (nesting one setter inside another's updater double-fires under StrictMode).
  const own = useState({ key: null, dir: 'asc' }); // used only when no `state` is passed in
  const [sort, setSort] = state || own;

  const toggleSort = useCallback((key) => {
    setSort((prev) => {
      if (prev.key !== key)   return { key, dir: 'asc' };   // new column → ascending
      if (prev.dir === 'asc') return { key, dir: 'desc' };  // same column → descending
      return { key: null, dir: 'asc' };                     // third click → default order
    });
  }, [setSort]);

  const clearSort = useCallback(() => setSort({ key: null, dir: 'asc' }), [setSort]);

  // Returns { sorted, sortKey, sortDir, toggleSort, clearSort }. A sort key
  // with no accessor (e.g. an old ?sort= value in the address) is ignored.
  const sorted = useMemo(() => {
    if (sort.key && accessors[sort.key]) return sortRows(rows, accessors[sort.key], sort.dir);
    return defaultCompare ? [...rows].sort(defaultCompare) : rows;
  }, [rows, sort, accessors, defaultCompare]);

  return { sorted, sortKey: sort.key, sortDir: sort.dir, toggleSort, clearSort };
}
