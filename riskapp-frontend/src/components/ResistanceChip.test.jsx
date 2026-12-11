// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { render, screen } from '@testing-library/react';
import { ResistanceChip } from './ResistanceChip';
import { RESISTANCE_MEANINGS, SUPPORTING_MEANING } from '../utils/ratingScale';

describe('ResistanceChip', () => {
  it('says how capable an attacker it resists, in words and number', () => {
    render(<ResistanceChip value={3} />);
    expect(screen.getByText('Advanced (3)')).toBeInTheDocument();
  });

  it('explains the whole scale on mouseover, one sentence a level, with its own level marked', () => {
    render(<ResistanceChip value={4} />);
    const title = screen.getByText('Expert (4)').getAttribute('title');
    expect(title).toMatch(/^Resists attacks up to:/);
    for (const m of RESISTANCE_MEANINGS) expect(title).toContain(m);
    expect(title).toContain(SUPPORTING_MEANING);
    expect(title).toContain('▶ 4 Expert:');
    expect(title).not.toContain('▶ 3');
  });

  it('carries the explanation in the number variant too', () => {
    render(<ResistanceChip value={2} variant="number" />);
    expect(screen.getByText('2').getAttribute('title')).toContain('▶ 2 Intermediate:');
  });

  it('shows a supporting objective as supporting, never as a level', () => {
    render(<ResistanceChip value={null} supporting />);
    const chip = screen.getByText('n/a (supporting)');
    expect(chip.getAttribute('title')).toContain('▶ n/a (supporting):');
  });

  it('says when a control is not rated, still explaining the scale', () => {
    render(<ResistanceChip value={null} />);
    const chip = screen.getByText('Not rated');
    expect(chip.getAttribute('title')).toMatch(/^Not yet rated\./);
  });
});
