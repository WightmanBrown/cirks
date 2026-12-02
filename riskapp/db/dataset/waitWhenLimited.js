'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Loaded with `node --require` into each step install.js runs (v193). A build
// drives the API as fast as it answers, and since saves stopped recalculating the
// whole security record when nothing it reads changed, a build can make more than
// the per-person limit allows (USER_RATE_LIMIT_PER_MIN, 600 a minute, H-13). The
// limit answers 429 with Retry-After before the route runs, so nothing was done
// and the same request can simply be sent again: this waits as long as the API
// says and sends it again, rather than stopping the build halfway.
//
// A wait longer than MAX_WAIT_S (the sign-in throttle's is 15 minutes) is not
// waited out: the 429 goes back to the script, which stops with the API's message.
//
// How it is used: install.js starts every step as
//   node --require riskapp/db/dataset/waitWhenLimited.js <step script>
// so the step's own code is unchanged; only the global fetch() is wrapped. It
// reads nothing and writes nothing but one console line. Tested by
// src/__tests__/dataset.waitWhenLimited.test.js (which imports both exports, so
// do not rename them).

// The longest Retry-After, in seconds, that is waited out. Longer waits are
// handed back to the caller as the 429 they are.
const MAX_WAIT_S = 120;
// Node's own fetch, kept so the wrapper can call it (and so the wrapper is not
// wrapped twice, see the guard at the bottom).
const realFetch = globalThis.fetch;
// Whether the "waiting" message has been printed yet: once per process is enough.
let told = false;

// A drop-in replacement for fetch(input, init). Returns the first response that
// is not a 429, or a 429 whose Retry-After is missing, not a number of seconds
// (an HTTP date is treated as missing), zero or negative, or above MAX_WAIT_S.
// Never throws on its own account; a network error from fetch is passed through.
// Resending is safe only because the limiter refuses BEFORE the route runs, so a
// 429 means nothing was done.
async function fetchWaitingWhenLimited(input, init) {
  for (;;) {
    const res = await realFetch(input, init);
    if (res.status !== 429) return res;
    const wait = Number(res.headers.get('retry-after'));
    if (!Number.isFinite(wait) || wait <= 0 || wait > MAX_WAIT_S) return res;
    if (!told) {
      console.log(`  (the API's request limit was reached; waiting ${wait}s each time it is — USER_RATE_LIMIT_PER_MIN)`);
      told = true;
    }
    // Read and discard the 429's body so its connection is released before the wait.
    await res.arrayBuffer().catch(() => {});
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}

// Install the wrapper once. The marker property stops a second --require (or a
// script that requires this file itself) wrapping the wrapper.
if (realFetch && !realFetch.waitsWhenLimited) {
  fetchWaitingWhenLimited.waitsWhenLimited = true;
  globalThis.fetch = fetchWaitingWhenLimited;
}

module.exports = { fetchWaitingWhenLimited, MAX_WAIT_S };
