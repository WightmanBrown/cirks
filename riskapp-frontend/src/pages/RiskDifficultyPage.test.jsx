// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { levelFor, setting, toRow } from './RiskDifficultyPage';

vi.mock('../components/Shell', () => ({ Shell: ({ children }) => <div>{children}</div> }));
vi.mock('../api', () => ({
  getCurrentRisks: vi.fn(() => Promise.resolve({ risks: [
    { risk_id: 'r1', system_name: 'Billing', threat_name: 'Ransomware', department_name: 'Finance',
      prob_c: 4, prob_i: 2, prob_a: 3, impact_c: 5, impact_i: 5, impact_a: 2, tgt_p_c: 2, tgt_p_i: 2, tgt_p_a: 2 },
    { risk_id: 'r2', system_name: 'Desktop', threat_name: 'Phishing', department_name: 'IT',
      prob_c: 5, prob_i: null, prob_a: null, impact_c: 1, impact_i: 1, impact_a: 1 },
    { risk_id: 'r4', system_name: 'Radar', threat_name: 'Malware', department_name: 'Roads',
      prob_c: 3, impact_c: 4, tgt_p_c: 3 },
    { risk_id: 'r3', system_name: 'Data centre', threat_name: 'Flood', department_name: 'IT', threat_category: 'environmental',
      prob_c: 2, impact_c: 3 },
  ] })),
}));

describe('reading likelihood as the least capable attacker', () => {
  it('maps likelihood 5 to Minimal (1) and 1 to State-level (5)', () => {
    expect(levelFor(5)).toBe(1);
    expect(levelFor(1)).toBe(5);
    expect(levelFor(null)).toBeNull();
    expect(levelFor(0)).toBeNull();
  });

  it('takes the dimension that sets the score, the easier attack on a tie', () => {
    expect(setting({ prob_c: 4, prob_i: 2, prob_a: 3, impact_c: 5, impact_i: 5, impact_a: 2 }, 'prob_'))
      .toEqual({ score: 20, likelihood: 4 });
    expect(setting({ prob_c: 2, prob_i: 4, impact_c: 4, impact_i: 2 }, 'prob_')).toEqual({ score: 8, likelihood: 4 });
    expect(setting({}, 'tgt_p_')).toBeNull();
  });

  it('gives no target when no work is planned', () => {
    const row = toRow({ risk_id: 'x', prob_c: 5, impact_c: 1 });
    expect(row).toMatchObject({ level: 1, target: null, score: 5 });
  });
});

describe('RiskDifficultyPage', () => {
  it('draws each risk with today and, where work is planned, after it', async () => {
    const { RiskDifficultyPage } = await import('./RiskDifficultyPage');
    render(<MemoryRouter><RiskDifficultyPage /></MemoryRouter>);
    expect(await screen.findByRole('img', { name: 'Today: Intermediate; after the planned work: Expert' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Today: Minimal; no work planned' })).toBeInTheDocument();
    expect(screen.getByText(/makes 1 of them harder/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Today: Advanced; the planned work does not change it' })).toBeInTheDocument();
    expect(screen.getByText('planned work does not change it')).toBeInTheDocument();
  });

  it('keeps accidental and environmental threats off the attacker scale', async () => {
    const { RiskDifficultyPage } = await import('./RiskDifficultyPage');
    render(<MemoryRouter><RiskDifficultyPage /></MemoryRouter>);
    expect(await screen.findByText('1 risk from accidental or environmental threats')).toBeInTheDocument();
    expect(screen.getByText('Environmental')).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(3);   // only the three deliberate risks are drawn
  });
});
