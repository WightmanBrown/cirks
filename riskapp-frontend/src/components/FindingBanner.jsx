// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// An assurance finding on the page of the thing it is about. The finding is
// derived, so this appears only while it holds. It has one answer or none: an
// open action (linked), an acceptance until a date (v136, with its reason), or
// neither — in which case it offers to raise an action (findings.act, own
// department for IAM/IAO) or to accept it (exceptions.accept).
//
// kind: 'rating-incomplete' (an asset, v134) | 'component-record' (a system, v138)
//   | 'document-review' (a policy or document, v140) — the finding kind in
//   the API's /findings/:kind routes.
//
// The generic FindingBanner is used through the three wrappers at the foot of
// this file: ComponentRecordFindingBanner (SystemDetailPage),
// DocumentReviewFindingBanner (ComponentDetailPage) and RatingFindingBanner
// (InformationAssetDetailPage, via the RatingFindingBanner.jsx re-export).
// API: raiseFindingAction (POST /findings/:kind/:id/actions),
// revokeFindingAcceptance (PATCH /findings/exceptions/:id/revoke); accepting
// is FindingAcceptForm's. After each, `onChanged` reloads the page's record,
// which is what makes the banner change or disappear.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { seatCanWrite } from '../utils/seatScope';
import { componentRecordReasonItems } from '../utils/componentRecord';
import { FindingReason } from './FindingReason';
import { raiseFindingAction, revokeFindingAcceptance } from '../api';
import { FindingAcceptForm } from './FindingAcceptForm';
import { HelpDot } from './HelpDot';
import styles from './RatingFindingBanner.module.css';
import FoldChevron from './FoldChevron';

// Words for the open action's status, shown on its link.
const STATUS_WORD = {
  proposed: 'awaiting acceptance', planned: 'accepted', in_progress: 'in progress',
  deferred: 'deferred',
};

// `helpKey` adds an ⓘ after the title; each banner below passes its own key.
// Props: kind, subjectId (the asset/system/component id), departmentId (for
// the IAM/IAO seat check; null for organisation-wide subjects), title, detail
// (the reasons, shown when unfolded), action (the open action, if any),
// accepted (the active acceptance, if any), onChanged, helpKey.
export function FindingBanner({ kind, subjectId, departmentId, title, detail, action, accepted, onChanged, helpKey = null }) {
  const { user, hasCapability, departmentIsolation } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr]   = useState('');
  const [accepting, setAccepting] = useState(false);
  // Folded to one line (owner, 2026-11-19): the title and the answer; the reasons
  // open beneath on request.
  const [open, setOpen] = useState(false);

  // Raising needs findings.act AND, for a department-scoped role, a seat in the
  // subject's department (seatCanWrite); accepting is organisation-wide.
  const canAccept = hasCapability('exceptions.accept');
  const canRaise = hasCapability('findings.act')
    && seatCanWrite(user, departmentIsolation, departmentId);

  // Raise a proposed action from the finding; errors show the server's words.
  async function raise() {
    setBusy(true); setErr('');
    try { await raiseFindingAction(kind, subjectId); await onChanged(); }
    catch (e) { setErr(e.response?.data?.error || 'Could not raise the action'); }
    finally { setBusy(false); }
  }

  // Revoke the acceptance, so the finding is open again.
  async function revoke() {
    setBusy(true); setErr('');
    try { await revokeFindingAcceptance(accepted.id); await onChanged(); }
    catch (e) { setErr(e.response?.data?.error || 'Could not revoke the exception'); }
    finally { setBusy(false); }
  }

  const fmt = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <div className={`${styles.banner} ${open ? '' : styles.folded}`} role="status">
      <div className={styles.body}>
        <div className={styles.titleRow}>
          <button type="button" className={styles.toggle} aria-expanded={open} onClick={() => setOpen(o => !o)}
            title={open ? 'Fold the reasons away' : 'Show the reasons'}>
            <FoldChevron open={open} />
          </button>
          <div className={styles.title}>{title}{helpKey && <> <HelpDot k={helpKey} placement="bottom" /></>}</div>
        </div>
        {open && <div className={styles.detail}>{detail}</div>}
        {open && accepted && (
          <div className={styles.accepted}>
            Accepted until <strong>{fmt(accepted.expires_at)}</strong>
            {accepted.accepted_by_name && <> by {accepted.accepted_by_name}</>}: &ldquo;{accepted.justification}&rdquo;
          </div>
        )}
        {accepting && (
          <FindingAcceptForm kind={kind} subjectId={subjectId}
            onDone={async () => { setAccepting(false); await onChanged(); }}
            onCancel={() => setAccepting(false)} />
        )}
        {err && <div className={styles.error}>{err}</div>}
      </div>
      {/* The one answer: accepted (revoke), an open action (link), or neither (offer
          to raise or accept, when the person may). */}
      <div className={styles.side}>
        {accepted ? (
          hasCapability('exceptions.revoke')
            ? <button className={styles.btnGhost} disabled={busy} onClick={revoke}>Revoke exception</button>
            : <span className={styles.muted}>Accepted</span>
        ) : action ? (
          <Link to={`/actions/${action.id}`} className={styles.link}>
            Action {STATUS_WORD[action.status] || action.status} →
          </Link>
        ) : (canRaise || canAccept) && !accepting ? (
          <div className={styles.buttons}>
            {canRaise && (
              <button className={styles.btn} disabled={busy} onClick={raise}>
                {busy ? 'Raising…' : 'Raise an action'}
              </button>
            )}
            {canAccept && (
              <button className={styles.btnGhost} disabled={busy} onClick={() => setAccepting(true)}>Accept…</button>
            )}
          </div>
        ) : !accepting ? (
          <span className={styles.muted}>No action raised</span>
        ) : null}
      </div>
    </div>
  );
}

// v134 — an information asset not rated against every mandatory impact table.
// The finding, its action and its acceptance come on the asset record (GET /assets/:id).
export function RatingFindingBanner({ asset, onChanged }) {
  const f = asset?.rating_finding;
  if (!f) return null;
  const n = f.missing_count;
  return (
    <FindingBanner kind="rating-incomplete" helpKey="finding_banner.rating_incomplete" subjectId={asset.id} departmentId={asset.department_id}
      action={asset.rating_action} accepted={asset.rating_exception} onChanged={onChanged}
      title={<>{f.band === 'never_rated' ? 'Not yet rated' : 'Not fully rated'} — {n} mandatory impact table{n === 1 ? '' : 's'} missing</>}
      detail={<>{f.missing_table_names.join(', ')}. Until {n === 1 ? 'it is' : 'they are'} rated,
        this asset&rsquo;s impact — and every risk score on the systems holding it — can only be understated.</>} />
  );
}

// v140 — a published policy, standard or procedure past its review date. The
// document has no department, so only organisation-wide roles raise the action.
export function DocumentReviewFindingBanner({ component, onChanged }) {
  if (component?.document_kind === 'guideline') return null;
  // status 'operational' is how a component reads Published.
  // A published document with no review date predates the rule (v141) — it is
  // never flagged by a date, so it is flagged here.
  const noDate = component?.status === 'operational' && !component.document_next_review;
  if (!component?.review_overdue && !noDate) return null;
  const due = component.document_next_review
    ? new Date(`${String(component.document_next_review).slice(0, 10)}T00:00:00`)  // local midnight, so the date shown is not a day early west of UTC
        .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : null;
  return (
    <FindingBanner kind="document-review" helpKey="finding_banner.document_review" subjectId={component.id} departmentId={null}
      action={component.review_action} accepted={component.review_exception} onChanged={onChanged}
      title={noDate ? <>Published with no review date</> : <>Overdue for review{due && <> — was due {due}</>}</>}
      detail={noDate
        ? <>A published document must have a review date, or nothing will ever flag it. Record the next review
            date below; the finding closes when you do.</>
        : <>It reads as Under review on every system that relies on it. Review it and record the next
            review date below; the finding closes when you do.</>} />
  );
}

// v138 — a system missing per-system components its own controls need; v148 —
// or what the security architecture asks of it.
// The finding comes on the system record (GET /systems/:id `component_finding`),
// with its reasons; a single reason is put straight into the title.
export function ComponentRecordFindingBanner({ system, onChanged }) {
  const f = system?.component_finding;
  if (!f) return null;
  const items = componentRecordReasonItems(f);
  const reasons = items;  // an alias of items; both names are used below
  return (
    <FindingBanner kind="component-record" helpKey="finding_banner.component_record" subjectId={system.id} departmentId={system.department_id}
      action={f.action} accepted={f.exception} onChanged={onChanged}
      title={<>Record incomplete — {reasons.length === 1 ? <FindingReason item={items[0]} /> : `${reasons.length} things to record or decide`}</>}
      detail={<>
        {reasons.length > 1 && items.map((r, i) => <span key={i}><FindingReason item={r} />. </span>)}
        Until the record is complete, CIRKS cannot say what security this system should have, and the
        controls that depend on what is missing read as incomplete on every risk here.
      </>} />
  );
}
