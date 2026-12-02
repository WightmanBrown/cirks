// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// THE way two-factor sign-in is set up: scan a code into an authenticator app,
// type the code it shows. Used on My account and at the gatekeeper (H-05,
// v187), which pass their own `setup` and `confirm` calls (the gatekeeper's use
// its set-up token). The key is shown once; CIRKS never shows it again.
//
// Imported by pages/MyAccountPage.jsx and components/TwoFactorGate.jsx.
// No API calls of its own: the caller passes them in.
import { useState } from 'react';
import styles from './TwoFactorSetup.module.css';

// The API's own error message when it sent one, else the fallback words.
const errorOf = (err, fallback) => err?.response?.data?.error || fallback;

// The two steps. Props:
//   setup()        returns { secret, otpauth_url, qr } (qr is an image data URL)
//   confirm(code)  switches two-factor on; its result is passed to onConfirmed
//                  (the gatekeeper's carries the recovery codes and a session)
//   onCancel       optional: shows a Cancel button during the scan step
//   startLabel     the first button's words
// State: `scan` is the key being set up; null shows just the start button.
export function TwoFactorSetup({ setup, confirm, onConfirmed, onCancel, startLabel = 'Set up two-factor sign-in' }) {
  const [scan, setScan] = useState(null);     // { secret, otpauth_url, qr }
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function start() {
    setBusy(true); setError('');
    try { setScan(await setup()); setCode(''); }
    catch (err) { setError(errorOf(err, 'That did not work. Try again.')); }
    finally { setBusy(false); }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await confirm(code.trim());
      setScan(null); setCode('');
      onConfirmed?.(result);
    } catch (err) {
      setError(errorOf(err, 'That code is not right. Use the newest code from the app.'));
    } finally { setBusy(false); }
  }

  if (!scan) {
    return (
      <>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <button className={styles.primary} disabled={busy} onClick={start}>{busy ? 'Starting…' : startLabel}</button>
      </>
    );
  }

  return (
    <form onSubmit={submit} className={styles.steps}>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <ol>
        <li>In an authenticator app on your phone (Microsoft Authenticator, Google Authenticator, 1Password and
          others), add an account and scan this code.
          <div className={styles.qr}><img src={scan.qr} alt="QR code to scan into your authenticator app" width={220} height={220} /></div>
          <span className={styles.muted}>Cannot scan? Enter this key by hand: </span>
          {/* the key in groups of four, easier to type by hand */}
          <code className={styles.secret}>{scan.secret.match(/.{1,4}/g).join(' ')}</code>
        </li>
        <li>Type the six-digit code the app now shows, to prove it is set up.
          <div className={styles.row}>
            {/* maxLength 7 leaves room for a code typed as "123 456" */}
            <input className={styles.input} inputMode="numeric" autoComplete="one-time-code" maxLength={7}
              aria-label="Code from your authenticator app" placeholder="123456"
              value={code} onChange={e => setCode(e.target.value)} autoFocus />
            <button className={styles.primary} type="submit" disabled={busy || code.trim().length < 6}>Switch on</button>
            {onCancel && (
              <button className={styles.link} type="button" onClick={() => { setScan(null); setCode(''); onCancel(); }}>Cancel</button>
            )}
          </div>
        </li>
      </ol>
      <p className={styles.muted}>This key is shown only now. Next you get recovery codes, for the day you lose your phone.</p>
    </form>
  );
}

/**
 * The ten one-time recovery codes, shown once. Each signs in once in place of
 * a code from the app. `onDone` is the button that moves on.
 */
export function RecoveryCodes({ codes, onDone, doneLabel = 'I have saved them' }) {
  const [copied, setCopied] = useState(false);
  // The same text is copied and downloaded, so the saved copy explains itself.
  const text = `CIRKS recovery codes\nEach one signs you in once, in place of a code from your authenticator app.\n\n${codes.join('\n')}\n`;
  // navigator.clipboard is missing on plain http; then Copy does nothing and
  // Download is the way to save them.
  const copy = () => navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => {});
  // Save as a file by clicking a temporary link to an in-memory file.
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'cirks-recovery-codes.txt'; a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className={styles.codesBox}>
      <p>
        <b>Save these recovery codes now.</b> If you lose your phone, each one signs you in once, in place of a code
        from the app. They are shown only now: print them or keep them in a password manager, not on the phone.
      </p>
      <ul className={styles.codes} aria-label="Recovery codes">
        {codes.map(c => <li key={c}><code>{c}</code></li>)}
      </ul>
      <div className={styles.row}>
        <button type="button" className={styles.secondary} onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className={styles.secondary} onClick={download}>Download as a text file</button>
        {onDone && <button type="button" className={styles.primary} onClick={onDone}>{doneLabel}</button>}
      </div>
    </div>
  );
}
