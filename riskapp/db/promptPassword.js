'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// A password typed at the terminal, never echoed — shared by create-admin.js
// and the Misty Isles install, so both ask the same way. ADMIN_PASSWORD in the
// environment is the non-interactive alternative; there is never a default.
//
// reset-password.js carries its own copy of promptHidden (keep the two alike).
// Needs a real terminal (stdin a TTY) for the prompt; under
// `docker compose exec` that means NOT passing -T.

// Hidden prompt — echoes nothing as the user types.
// Input: the question to print. Output: a Promise of the typed text (without
// the Enter). It puts the terminal in raw mode, so every key arrives as it is
// pressed and nothing is echoed; we do our own line editing below. Ctrl-C
// exits the whole process with status 130 (the shell's "killed by Ctrl-C").
// Only Backspace is understood: arrow keys and other escape sequences are
// added to the password as printable characters, so a mistyped password is
// best re-typed from scratch.
function promptHidden(question) {
  return new Promise((res) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    const wasRaw = stdin.isRaw;                 // restored afterwards
    // setRawMode exists only when stdin is a TTY; on a pipe it is undefined,
    // so this line is skipped (callers check isTTY before getting here).
    stdin.setRawMode && stdin.setRawMode(true);
    stdin.resume();
    let val = '';
    const finish = () => {
      stdin.setRawMode && stdin.setRawMode(wasRaw);
      stdin.pause();
      stdin.removeListener('data', onData);
      process.stdout.write('\n');
    };
    // Called with each chunk of keystrokes (usually one key, but a paste
    // arrives as one chunk). Anything after an Enter in the same chunk is
    // ignored.
    const onData = (chunk) => {
      const typed = chunk.toString('utf8');
      for (const c of typed) {
        const code = c.charCodeAt(0);
        if (code === 13 || code === 10 || code === 4) {       // Enter / Ctrl-D
          finish(); res(val); return;
        } else if (code === 3) {                              // Ctrl-C
          finish(); process.exit(130);
        } else if (code === 127 || code === 8) {              // Backspace / Del
          val = val.slice(0, -1);
        } else if (code >= 32) {                              // printable only
          val += c;
        }
      }
    };
    stdin.on('data', onData);
  });
}

// Get the password the caller should set. Order: ADMIN_PASSWORD from the
// environment (used as is, never confirmed), else ask twice at the terminal.
// Throws (with a message meant for the person running the script) when there
// is no terminal and no ADMIN_PASSWORD, or the two entries differ. It does NOT
// check the password policy; the caller does that (assertPassword).
async function resolvePassword(label = 'New admin password: ') {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  if (!process.stdin.isTTY) {
    throw new Error('No password: set ADMIN_PASSWORD or run interactively (a TTY is required for the hidden prompt).');
  }
  const p1 = await promptHidden(label);
  const p2 = await promptHidden('Confirm password: ');
  if (p1 !== p2) throw new Error('Passwords do not match.');
  return p1;
}

module.exports = { promptHidden, resolvePassword };
