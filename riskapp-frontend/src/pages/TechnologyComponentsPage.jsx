// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/TechnologyComponentsPage.jsx
//
// The library of technology components (software, hardware, cloud services),
// at /technology. A thin wrapper that hands
// ComponentLibraryPage (pages/ComponentLibraryPage.jsx) the component type
// "technology" and this page's titles. All the work (list, search, add, edit, the
// linked-systems column) happens there, reading GET /components and
// GET /components/:id; adding and editing go through the dialogs it opens.
// Any signed-in user reaches the page (App.jsx gives it no capability); the
// API needs components.read to list and components.write to add or edit,
// and ComponentLibraryPage hides the Add button without components.write.
// PPITF = People, Process, Information, Technology, Facility: the five kinds
// of building block a system is made from.

import ComponentLibraryPage from './ComponentLibraryPage';

export function TechnologyComponentsPage() {
  return <ComponentLibraryPage componentType="technology" title="Technology Components" singular="Technology Component" helpKey="technology.title" />;
}
