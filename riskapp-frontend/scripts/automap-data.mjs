// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// scripts/automap-data.mjs — writes src/automap/drawing.json from the owner's
// drawing, src/automap/cirks-model.svg. Run it after the drawing changes:
//
//   node scripts/automap-data.mjs
//
// Nobody edits drawing.json by hand; src/automap/automap.test.js fails when it
// no longer matches the drawing, and when a box has no page or a line no reason.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { readDrawing } from './readDrawing.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'automap');
const { DOMParser } = new JSDOM('').window;
const data = readDrawing(readFileSync(join(dir, 'cirks-model.svg'), 'utf8'), DOMParser);
writeFileSync(join(dir, 'drawing.json'), JSON.stringify(data, null, 1) + '\n');
console.log(`drawing.json: ${Object.keys(data.boxes).length} boxes, ${data.lines.length} lines`);
