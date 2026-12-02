// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// The audit trail's copy outside the server (H-21): what the Audit log page
// and the admin dashboard say in each state.
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../api', () => ({ getLogShipping: vi.fn() }));
vi.mock('./HelpDot', () => ({ HelpDot: () => null }));
import { getLogShipping } from '../api';
import { LogShippingStatus, LogShippingBanner } from './LogShipping';

const base = { enabled: true, ship_requests: true, destination: 'syslog+tls://logs.example.org:6514',
  queued: 0, delivered_total: 1234, last_delivered_at: '2026-11-26T10:00:00Z', shipper_seen_at: '2026-11-26T10:00:00Z' };
const show = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('Audit log page panel', () => {
  test('off: says the database holds the only copy and where to read how to switch it on', async () => {
    getLogShipping.mockResolvedValue({ ...base, enabled: false, state: 'off' });
    show(<LogShippingStatus />);
    expect(await screen.findByText(/This database holds the only copy of the audit trail/)).toBeInTheDocument();
    expect(screen.getByText(/Send the audit trail to your log server/)).toBeInTheDocument();
  });

  test('delivering: where it goes and how it is going', async () => {
    getLogShipping.mockResolvedValue({ ...base, state: 'delivering' });
    show(<LogShippingStatus />);
    expect(await screen.findByText('syslog+tls://logs.example.org:6514')).toBeInTheDocument();
    expect(screen.getByText(/Every audit and request-log row is sent/)).toBeInTheDocument();
    expect(screen.getByText(/1,234 sent since it was switched on/)).toBeInTheDocument();
  });

  test('the database\'s own audit log (H-06): sent, not found, or switched off', async () => {
    getLogShipping.mockResolvedValue({ ...base, state: 'delivering', db_log_status: 'reading', db_log_delivered_total: 5678,
      db_log_last_delivered_at: '2026-11-26T10:00:00Z' });
    const { unmount } = show(<LogShippingStatus />);
    expect(await screen.findByText(/database's own audit log goes too: 5,678 lines sent/)).toBeInTheDocument();
    unmount();
    getLogShipping.mockResolvedValue({ ...base, state: 'delivering', db_log_status: 'no_log' });
    show(<LogShippingStatus />);
    expect(await screen.findByText(/finds no database log/)).toBeInTheDocument();
  });

  test('not delivering: how many wait, that none is lost, and the error', async () => {
    getLogShipping.mockResolvedValue({ ...base, state: 'not_delivering', queued: 42,
      oldest_queued_at: '2026-11-26T09:00:00Z', last_error: 'connect ECONNREFUSED', last_error_at: '2026-11-26T10:01:00Z' });
    show(<LogShippingStatus />);
    expect(await screen.findByText(/42 rows waiting/)).toBeInTheDocument();
    expect(screen.getByText(/None is lost/)).toBeInTheDocument();
    expect(screen.getByText('connect ECONNREFUSED')).toBeInTheDocument();
  });
});

describe('admin dashboard banner', () => {
  test('silent while off or delivering', async () => {
    getLogShipping.mockResolvedValue({ ...base, state: 'delivering' });
    const { container } = show(<LogShippingBanner />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });

  test('speaks when the shipper has gone quiet', async () => {
    getLogShipping.mockResolvedValue({ ...base, state: 'shipper_silent', queued: 7 });
    show(<LogShippingBanner />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/not reaching your log server.*log shipper has not been heard from.*7 rows waiting/);
  });
});
