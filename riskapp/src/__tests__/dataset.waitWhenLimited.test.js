'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// db/dataset/waitWhenLimited.js (v193): a dataset build waits out the per-person
// request limit (a 429 with Retry-After) and sends the request again, instead of
// stopping halfway. A wait longer than two minutes is not waited out.

function answer(status, retryAfter) {
  return { status, headers: { get: (h) => (h.toLowerCase() === 'retry-after' ? retryAfter : null) },
    arrayBuffer: async () => new ArrayBuffer(0) };
}

describe('waitWhenLimited', () => {
  let realFetch;
  beforeEach(() => { jest.resetModules(); realFetch = globalThis.fetch; jest.useFakeTimers(); });
  afterEach(() => { globalThis.fetch = realFetch; jest.useRealTimers(); });

  function load(answers) {
    const calls = [];
    globalThis.fetch = jest.fn(async (...args) => { calls.push(args); return answers.shift(); });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    require('../../db/dataset/waitWhenLimited');
    return calls;
  }

  it('waits as long as the API says, then sends the same request again', async () => {
    const calls = load([answer(429, '3'), answer(200)]);
    const p = globalThis.fetch('http://api/x', { method: 'PUT', body: '{"a":1}' });
    await jest.advanceTimersByTimeAsync(2999);
    expect(calls).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    const res = await p;
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(['http://api/x', { method: 'PUT', body: '{"a":1}' }]);
  });

  it('does not wait out a long hold (the sign-in throttle): the 429 goes back to the script', async () => {
    const calls = load([answer(429, '900')]);
    const res = await globalThis.fetch('http://api/auth/login', { method: 'POST' });
    expect(res.status).toBe(429);
    expect(calls).toHaveLength(1);
  });

  it('passes every other answer straight through', async () => {
    load([answer(404)]);
    expect((await globalThis.fetch('http://api/y')).status).toBe(404);
  });
});
