// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Degraded says why (v199): the dialog asks, refuses a blank answer, and the
// hook resolves with the reason or null when cancelled.

import { describe, test, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useDegradedReason, DegradedReason } from './DegradedReasonDialog';

let api;
function Host() {
  api = useDegradedReason();
  return <div>{api.reasonDialog}</div>;
}

describe('asking why a part is degraded', () => {
  test('resolves with the reason typed, and refuses a blank one', async () => {
    render(<Host />);
    let answer;
    act(() => { api.askWhyDegraded('Wazuh agent').then((r) => { answer = r; }); });
    expect(await screen.findByText('Why is Wazuh agent degraded on this system?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark degraded' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Say what is wrong');
    await userEvent.type(screen.getByLabelText('Reason'), 'Agents two versions behind');
    await userEvent.click(screen.getByRole('button', { name: 'Mark degraded' }));
    await act(async () => {});
    expect(answer).toBe('Agents two versions behind');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('resolves with null when cancelled', async () => {
    render(<Host />);
    let answer = 'unset';
    act(() => { api.askWhyDegraded('Veeam Backup').then((r) => { answer = r; }); });
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await act(async () => {});
    expect(answer).toBeNull();
  });
});

describe('showing the reason', () => {
  test('with who said so, or that nobody has', () => {
    const { rerender } = render(<DegradedReason part={{ status_reason: 'Restore test failed', status_set_by_name: 'Sam Analyst', status_set_at: '2026-12-09T10:00:00Z' }} />);
    expect(screen.getByText(/Restore test failed/)).toBeInTheDocument();
    expect(screen.getByText(/Sam Analyst, 9 Dec 2026/)).toBeInTheDocument();
    rerender(<DegradedReason part={{ status_reason: null }} />);
    expect(screen.getByText('No reason recorded')).toBeInTheDocument();
  });
});
