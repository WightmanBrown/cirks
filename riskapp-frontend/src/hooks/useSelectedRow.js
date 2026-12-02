// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// hooks/useSelectedRow.js — used by BusinessServicesPage, ComponentLibraryPage,
// InformationAssetsPage and SystemsPage. Dashboard widgets link to those lists
// with ?selected=<id>, and this hook opens that row. No API calls.
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * The `?selected=<id>` row-unfold mechanic shared by the entity list pages
 * (assets / systems / services). Reads/writes the `selected` search param,
 * toggles it, and smooth-scrolls the expanded summary row into view once
 * loading settles.
 *
 * Pass the page's `loading` flag so the scroll fires after data is in.
 * Returns `{ selectedId, toggleSelect, summaryRowRef }` — put the ref on the
 * expanded row.
 */
export function useSelectedRow(loading) {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('selected');
  const summaryRowRef = useRef(null);

  // Open a row, or close it if it is already the open one. Replaces the
  // history entry, so opening rows does not fill up the Back button.
  function toggleSelect(id) {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      if (p.get('selected') === id) p.delete('selected');
      else p.set('selected', id);
      return p;
    }, { replace: true });
  }

  // Bring the open row into view once the list has loaded (it is not in the
  // page before then), and again whenever a different row is opened.
  useEffect(() => {
    if (!selectedId || loading) return;
    if (summaryRowRef.current) {
      summaryRowRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [selectedId, loading]);

  return { selectedId, toggleSelect, summaryRowRef };
}
