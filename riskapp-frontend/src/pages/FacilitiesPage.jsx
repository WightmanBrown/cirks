// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/FacilitiesPage.jsx — the component library filtered to facilities.
//
// URL: /facilities (Business Architecture → System Components). App.jsx only
// requires a signed-in user; who may create or edit a facility is decided
// inside ComponentLibraryPage (the components.write capability), and the API
// (POST/PATCH /components) is the real authority.
//
// A thin wrapper: everything — the list, search, the create/edit panel and its
// API calls (listComponents, getComponent) — lives in ComponentLibraryPage.
// The sibling pages (people groups, processes, technology, policies &
// documents) are the same wrapper with a different component type.
import ComponentLibraryPage from './ComponentLibraryPage';

// componentType is the database component_type value ('facility'), not a
// label; title/singular are the words the page shows; the help key names the
// title's help text (help/defaults).
export function FacilitiesPage() {
  return <ComponentLibraryPage componentType="facility" title="Facilities" singular="Facility" helpKey="facilities.title" />;
}
