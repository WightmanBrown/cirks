// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// Is a copy of the audit trail leaving the server? (H-21, v189.) The panel on
// the Audit log page says, in every state; the admin dashboard banner speaks
// only when shipping is on and not delivering, since rows are then piling up
// with nowhere to go. Switched on and off on the server, never from here.
// The database's own audit log (pgaudit, H-06) goes the same way; the panel
// says whether it does.
//
// Exports: LogShippingStatus (the panel, pages/AuditLogPage.jsx) and
// LogShippingBanner (the admin's dashboard, pages/DashboardPage.jsx).
// No props. API call: getLogShipping() (GET /admin/log-shipping, admin only),
// whose `state` is off | delivering | not_delivering | shipper_silent.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getLogShipping } from '../api';
import { HelpDot } from './HelpDot';
import styles from './LogShipping.module.css';

// A timestamp as "03 Nov, 14:05" in the reader's locale; "never" when absent.
function when(iso) {
  if (!iso) return 'never';
  return new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
// "1 row" / "1,204 rows".
const rows = (n) => `${Number(n).toLocaleString()} ${Number(n) === 1 ? 'row' : 'rows'}`;
const lines = (n) => `${Number(n).toLocaleString()} ${Number(n) === 1 ? 'line' : 'lines'}`;

// The database's own audit log (H-06): sent beside the audit trail, or why not.
function databaseLog(s) {
  if (s.db_log_status === 'reading') {
    return <>The database's own audit log goes too: {lines(s.db_log_delivered_total)} sent
      {s.db_log_last_delivered_at ? <>, the last {when(s.db_log_last_delivered_at)}</> : null}.</>;
  }
  if (s.db_log_status === 'no_log') {
    return <>The database's own audit log does not: the log shipper finds no database log. The database needs the
      CIRKS database image, which <code>docker compose up -d --build</code> builds.</>;
  }
  if (s.db_log_status === 'off') {
    return <>The database's own audit log is not sent: <code>LOG_SHIP_DB_AUDIT</code> is off.</>;
  }
  return null;
}

// Fetch the shipping state once. A failure leaves it null, so both the panel
// and the banner simply draw nothing.
function useLogShipping() {
  const [s, setS] = useState(null);
  useEffect(() => {
    let live = true;
    getLogShipping().then(r => { if (live) setS(r); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return s;
}

// The words for the two bad states: the shipper container has gone quiet, or
// it runs but cannot reach the log server. Both say that nothing is lost.
function trouble(s) {
  if (s.state === 'shipper_silent') {
    return <>The log shipper has not been heard from since {when(s.shipper_seen_at)}. Nothing is leaving the server;
      the copies are being kept ({rows(s.queued)} waiting) and go out once it runs again. Check the log-shipper container.</>;
  }
  return <>Not being delivered to {s.destination}: {rows(s.queued)} waiting
    {s.oldest_queued_at ? <> since {when(s.oldest_queued_at)}</> : null}. None is lost: they are sent once it can be
    reached.{s.last_error ? <> Last error, {when(s.last_error_at)}: <i>{s.last_error}</i></> : null}</>;
}

// The panel: says what is happening in every state. ship_requests = the API
// request log is copied too, not only the audit log.
export function LogShippingStatus() {
  const s = useLogShipping();
  if (!s) return null;
  const what = s.ship_requests ? 'audit and request-log row' : 'audit row';
  const bad = s.state === 'not_delivering' || s.state === 'shipper_silent';
  return (
    <section className={`${styles.panel} ${bad ? styles.bad : s.state === 'off' ? styles.off : styles.good}`}>
      <h2 className={styles.title}>A copy outside this server <HelpDot k="audit_log.log_shipping" /></h2>
      {s.state === 'off' && (
        <p>Off. This database holds the only copy of the audit trail, so someone who took over the server could erase
          it. To send a copy to your log server as each row is written, see <i>Send the audit trail to your log
          server</i> in the install guide.</p>
      )}
      {s.state === 'delivering' && (
        <p>On. Every {what} is sent to <b>{s.destination}</b> as it is written. Last delivered {when(s.last_delivered_at)};
          {' '}{rows(s.queued)} waiting; {Number(s.delivered_total).toLocaleString()} sent since it was switched on.</p>
      )}
      {s.state !== 'off' && databaseLog(s) && <p>{databaseLog(s)}</p>}
      {bad && <p>{trouble(s)}</p>}
    </section>
  );
}

// The dashboard banner: only when shipping is on and failing.
export function LogShippingBanner() {
  const s = useLogShipping();
  if (!s || (s.state !== 'not_delivering' && s.state !== 'shipper_silent')) return null;
  return (
    <div className={styles.banner} role="alert">
      <b>The audit trail is not reaching your log server.</b> {trouble(s)} <Link to="/admin/audit">Audit log</Link>
    </div>
  );
}
