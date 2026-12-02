// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// scripts/readDrawing.js — reads the owner's draw.io drawing of the CIRKS model
// (src/automap/cirks-model.svg) into the boxes and lines Automap draws (docs/automap.md,
// "How it is drawn": the drawing is the source).
//
// A draw.io SVG carries two things: the picture (SVG groups marked
// data-cell-id, with the rendered rectangles and line paths) and the diagram
// itself (an mxfile in the root's `content` attribute, which says which cells
// are boxes, which are lines, and what each line joins). Both are read: the
// mxfile for meaning, the picture for where things are.
//
// Kept out of src/ because the drawing's own colours are listed below, and src/
// may name no colour value (styles/colours.test.js). Used by scripts/automap-data.mjs (writes drawing.json, committed) and by
// src/automap/automap.test.js (fails when drawing.json no longer matches the drawing).
// Takes a DOMParser so it runs in Node (jsdom's) and in the browser alike.

const SVG = 'http://www.w3.org/2000/svg';

// The drawing's stroke colours, as CIRKS colour tokens (globals.css). A colour
// not listed here falls back to violet; the test lists the colours in use.
const COLOURS = {
  '#ffb74d': 'amber', '#ffb570': 'amber',
  '#0000ff': 'blue', '#66b2ff': 'blue',
  '#99004d': 'red',
  '#00ff00': 'teal',
  '#4caf7d': 'green',
  '#9999ff': 'violet', '#6f577a': 'violet', '#7d628a': 'violet',
};

// A box's name as the drawing shows it: draw.io stores HTML in `value`.
function cellName(cell) {
  const raw = cell?.getAttribute('value') || '';
  const text = raw.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
  const el = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
  return text.replace(/&[a-z#0-9]+;/gi, (m) => el[m.toLowerCase()] ?? m).replace(/\s+/g, ' ').trim();
}

// "Security Pattern Trigger" → "security-pattern-trigger": the box's id
// everywhere else (boxes.js, help keys, the address of nothing).
export const slug = (name) => name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');

function colourOf(style) {
  // draw.io writes light-dark(<day>, <night>); the night colour is the one drawn on CIRKS.
  const m = /strokeColor=light-dark\([^,]+,\s*([^)]+)\)/.exec(style || '') || /strokeColor=(#[0-9a-fA-F]{6})/.exec(style || '');
  return COLOURS[m?.[1]?.trim().toLowerCase()] || 'violet';
}

const num = (el, a) => Math.round(parseFloat(el.getAttribute(a)) * 10) / 10;

// Returns { boxes: { id: { name, x, y, w, h, colour, dashed } },
//           lines: [{ from, to, d, head, both, colour, dashed }] }
// where d is the line's path and head its arrowhead path(s), in the drawing's
// own coordinates. Throws on a line not joined to a named box at both ends.
// A line drawn twice between the same two boxes in the same direction is kept once.
export function readDrawing(svgText, DOMParserImpl) {
  const parser = new DOMParserImpl();
  const svg = parser.parseFromString(svgText, 'image/svg+xml').documentElement;
  const model = parser.parseFromString(svg.getAttribute('content'), 'text/xml');
  const cells = new Map([...model.getElementsByTagName('mxCell')].map((c) => [c.getAttribute('id'), c]));

  const boxes = {};
  const lines = [];
  const seen = new Set();
  const groups = [...svg.getElementsByTagNameNS(SVG, 'g')].filter((g) => cells.has(g.getAttribute('data-cell-id')));

  // Boxes first, so a line can be checked against them.
  for (const g of groups) {
    const cell = cells.get(g.getAttribute('data-cell-id'));
    const rect = g.getElementsByTagNameNS(SVG, 'rect')[0];
    const name = cellName(cell);
    if (cell.getAttribute('vertex') !== '1' || !rect || !name) continue;
    const style = cell.getAttribute('style') || '';
    boxes[slug(name)] = {
      name, x: num(rect, 'x'), y: num(rect, 'y'), w: num(rect, 'width'), h: num(rect, 'height'),
      colour: colourOf(style), dashed: /dashed=1/.test(style),
    };
  }

  for (const g of groups) {
    const cell = cells.get(g.getAttribute('data-cell-id'));
    if (cell.getAttribute('edge') !== '1') continue;
    const paths = [...g.getElementsByTagNameNS(SVG, 'path')].map((p) => p.getAttribute('d'));
    if (paths.length === 0) continue;
    const from = slug(cellName(cells.get(cell.getAttribute('source'))));
    const to = slug(cellName(cells.get(cell.getAttribute('target'))));
    if (!boxes[from] || !boxes[to]) {
      throw new Error(`A line in the drawing (cell ${cell.getAttribute('id')}) is not joined to a named box at both ends`);
    }
    if (seen.has(`${from}>${to}`)) continue;
    seen.add(`${from}>${to}`);
    const style = cell.getAttribute('style') || '';
    lines.push({
      from, to, d: paths[0], head: paths.slice(1).join(' '),
      // draw.io draws one arrowhead path per end that has one.
      both: paths.length > 2,
      colour: colourOf(style), dashed: /dashed=1/.test(style),
    });
  }
  return { boxes, lines };
}
