// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * The draft help text that ships with CIRKS, keyed by help key.
 *
 * A HelpDot shows this text unless an admin has written their own in the help
 * editor (saved in the database), which then takes precedence. Clearing the
 * saved text brings the draft back. Each area of the app has its own file;
 * `shared.js` holds the column keys (`col.*`) used across many tables.
 *
 * Used by components/HelpDot.jsx (the fallback text) and pages/HelpContentPage
 * (the admin's list of every help key, where a draft shows as "Code default").
 * To add help for a new title or column: give it a <HelpDot> with k set to
 * a new key such as area.thing, and add that key to the file for the area.
 */
import shared from './shared';
import risk from './risk';
import architecture from './architecture';
import controls from './controls';
import meetings from './meetings';
import admin from './admin';
import reports from './reports';
import automap from './automap';
import tour from './tour';
import helpMenu from './helpMenu';

const SOURCES = { shared, risk, architecture, controls, meetings, admin, reports, automap, tour, helpMenu };

// Join the per-area files into one { key: entry } object. A key defined in
// two files throws at start-up (and in the test), naming the second file,
// rather than letting one silently replace the other.
export function mergeDefaults(sources) {
  const out = {};
  for (const [file, entries] of Object.entries(sources)) {
    for (const [key, entry] of Object.entries(entries)) {
      if (out[key]) throw new Error(`help key "${key}" is defined twice (again in ${file}.js)`);
      out[key] = entry;
    }
  }
  return out;
}

// Every shipped draft, keyed by help key.
export const HELP_DEFAULTS = mergeDefaults(SOURCES);
