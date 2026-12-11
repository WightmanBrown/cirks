// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// The NCSC CAF 4.0 reporting set (v200): the reference file and the mapping
// sheet agree with each other and with the CIRKS objectives.
const fs = require('fs');
const path = require('path');
const { readCafMapping } = require('../../db/seed/cafMappings');

const SEED = path.join(__dirname, '../../db/seed');
const reference = fs.readFileSync(path.join(SEED, 'ncsc_caf_reference.sql'), 'utf8');
const outcomes = [...reference.matchAll(/^\s+\('([A-D][1-6]\.[a-f])',/gm)].map((m) => m[1]);

describe('NCSC CAF 4.0', () => {
  test('ships the 41 contributing outcomes, each once, A1.a to D2.b', () => {
    expect(outcomes).toHaveLength(41);
    expect(new Set(outcomes).size).toBe(41);
    expect(outcomes[0]).toBe('A1.a');
    expect(outcomes[40]).toBe('D2.b');
  });

  test('carries the Open Government Licence attribution', () => {
    expect(reference).toMatch(/Crown copyright 2025/);
    expect(reference).toMatch(/Open Government Licence v3\.0/);
  });

  test('every outcome has a mapping row naming real CIRKS objectives', () => {
    const rows = readCafMapping(outcomes);
    expect(rows).toHaveLength(41);
    // Threat hunting is deliberately unmapped: no CIRKS objective covers it.
    expect(rows.filter((r) => !r.objectives.length).map((r) => r.outcome)).toEqual(['C2.a']);
  });

  test('a mapping row for an outcome the CAF does not have is refused', () => {
    expect(() => readCafMapping(outcomes.filter((o) => o !== 'B4.d')))
      .toThrow(/B4\.d is not in the CAF/);
  });
});
