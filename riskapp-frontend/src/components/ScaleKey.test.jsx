// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { render, screen, fireEvent } from '@testing-library/react';
import { ScaleKey, ScaleKeyTip } from './ScaleKey';
import { ChipSelector } from './CiaTable';

describe('ScaleKey', () => {
  it('shows likelihood as value, frequency and difficulty, and impact as value and word', () => {
    render(<ScaleKey />);
    const [likelihood, impact] = screen.getAllByRole('table');
    expect(likelihood).toHaveTextContent('Likelihood');
    expect(likelihood).toHaveTextContent('> Monthly');
    expect(likelihood).toHaveTextContent('Easy');
    expect(likelihood).toHaveTextContent('Extreme');
    expect(impact).toHaveTextContent('Severe');
    expect(impact).toHaveTextContent('Minimal');
  });

  it('pairs each value with its own words, highest first', () => {
    render(<ScaleKey />);
    const rows = screen.getAllByRole('table')[0].querySelectorAll('tbody tr');
    expect(rows[0]).toHaveTextContent(/^5> MonthlyEasy/);
    expect(rows[4]).toHaveTextContent(/^1< DecadalExtreme/);
  });
});

describe('ScaleKeyTip', () => {
  it('opens the compact likelihood table on hover and closes on Escape', () => {
    render(<ScaleKeyTip />);
    const btn = screen.getByRole('button', { name: 'What the likelihood values mean' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.mouseEnter(btn);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Difficulty');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('is carried by a likelihood picker but not an impact one or a read-only one', () => {
    const { rerender } = render(<ChipSelector value={3} onChange={() => {}} wordScale="probability" />);
    expect(screen.getByRole('button', { name: 'What the likelihood values mean' })).toBeInTheDocument();
    rerender(<ChipSelector value={3} onChange={() => {}} wordScale="impact" />);
    expect(screen.queryByRole('button', { name: 'What the likelihood values mean' })).toBeNull();
    rerender(<ChipSelector value={3} onChange={() => {}} wordScale="probability" disabled />);
    expect(screen.queryByRole('button', { name: 'What the likelihood values mean' })).toBeNull();
  });
});
