// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Failed attempts since the last sign-in, told once (H-13, v188).
import { describe, test, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SignInNotice } from './SignInNotice';

beforeEach(() => sessionStorage.clear());

describe('SignInNotice', () => {
  test('says how many attempts failed, and goes once dismissed', () => {
    sessionStorage.setItem('sign_in_notice', '3');
    render(<SignInNotice />);
    expect(screen.getByRole('status')).toHaveTextContent('3 failed sign-in attempts on your account since you last signed in.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(sessionStorage.getItem('sign_in_notice')).toBeNull();
  });

  test('nothing when none failed', () => {
    render(<SignInNotice />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
