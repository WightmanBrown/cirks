// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/AcceptanceQueuePage.jsx — the SWG's queue of proposed actions waiting
// to be formally accepted.
//
// URL: /acceptance-queue (the old /adoption-queue redirects here). App.jsx
// lets in only users with the capability actions.adopt_queue; the page makes
// no further check of its own. The API re-checks on every call and is the
// real authority — a user who reaches the page without the right still gets
// a refusal from the accept call, shown under the action.
//
// API: getAcceptanceQueue (GET /actions/acceptance-queue) for the list;
// acceptAction (POST /risks/:riskId/actions/:actionId/accept) for an action on
// a risk; acceptSubjectAction (POST /actions/:id/accept) for an action raised
// from an assurance finding about something other than a risk.
//
// Built from ReviewQueue (components/ReviewQueue), which does the fetching,
// loading/empty states, grouping by risk or subject, and card layout. This
// page supplies only the right-hand column of each card: the item summary,
// the forecast score and the Accept / Confirm buttons.
import { useState } from 'react';
import { getAcceptanceQueue, acceptAction, acceptSubjectAction } from '../api';
import { ReviewQueue, TargetScore, targetMax, fmtDate } from '../components/ReviewQueue';
import styles from './AcceptanceQueuePage.module.css';

// Why a non-risk action exists — its finding (v133/v134). Keyed by the
// action's origin field from the API; an origin not listed here falls back
// to a generic line in the card.
const ORIGIN_BLURB = {
  rating_incomplete: 'Finding: not rated against every mandatory impact table',
  component_record:  'Finding: per-system components not recorded on the system',
  document_review:   'Finding: policy or document past its review date',
};

// Plain-English summary of what a proposed action would commit the org to,
// e.g. "3 controls + 1 component across 2 systems". Returns '' when the
// action has neither controls nor components; the caller only calls it when
// item_count > 0 and drops empty strings from the meta line. The counts come
// from the API as strings (PostgreSQL COUNT), hence Number().
function itemBlurb(a) {
  const ctl = Number(a.control_count ?? 0);
  const cmp = Number(a.component_count ?? 0);
  const sys = Number(a.system_count ?? 0);
  const parts = [];
  if (ctl) parts.push(`${ctl} control${ctl !== 1 ? 's' : ''}`);
  if (cmp) parts.push(`${cmp} component${cmp !== 1 ? 's' : ''}`);
  const across = sys > 1 ? ` across ${sys} systems` : '';
  return `${parts.join(' + ')}${across}`;
}

/**
 * The acceptance queue page. No props.
 *
 * State (all keyed by action_id, because ReviewQueue renders many actions
 * and only one should show its prompt or spinner at a time):
 *   confirmingId — the action whose inline "are you sure?" prompt is open
 *   busy         — the action whose accept call is in flight (disables its buttons)
 *   acceptErr    — { [action_id]: message } — the last accept failure per action,
 *                  shown under that action rather than for the whole page
 */
export function AcceptanceQueuePage() {
  // confirmingId: action whose inline confirm prompt is open; busy: action being accepted
  const [confirmingId, setConfirmingId] = useState(null);
  const [busy,         setBusy]         = useState(null);
  const [acceptErr,    setAcceptErr]    = useState({});

  // Accept one action, then ask ReviewQueue to refetch (reload is its load
  // function) so the accepted action drops out of the list. On failure the
  // API's error text, or a generic line, is shown under that action and the
  // confirm prompt stays open so the user can retry or cancel.
  async function handleAccept(action, reload) {
    setBusy(action.action_id);
    setAcceptErr(e => ({ ...e, [action.action_id]: null }));
    try {
      // A risk action is accepted on its risk, which snapshots the risk
      // baseline; an action about anything else has no baseline to take.
      if (action.subject_type === 'risk') await acceptAction(action.risk_id, action.action_id);
      else await acceptSubjectAction(action.action_id);
      setConfirmingId(null);
      await reload();
    } catch (err) {
      setAcceptErr(e => ({ ...e, [action.action_id]: err.response?.data?.error || 'Acceptance failed.' }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <ReviewQueue
      title="Acceptance Queue"
      helpKey="acceptance_queue.title"
      countLabel={(n) => `${n} proposed action${n !== 1 ? 's' : ''} awaiting SWG acceptance`}
      emptyBody="No proposed actions are awaiting acceptance."
      intro="Review proposed remediation below and formally accept what the SWG has approved. Accepting freezes the action's items, owners and targets and, for an action on a risk, records the risk's current scores as the baseline to measure progress against — this cannot be undone. Actions raised from an assurance finding are grouped under what they are about."
      // ReviewQueue calls fetcher once on mount and again on reload(); a new
      // function each render is fine because it does not re-run on change.
      fetcher={async () => (await getAcceptanceQueue()).actions}
      metaDates={(a) => [
        Number(a.item_count ?? 0) > 0 && itemBlurb(a),
        a.target_date && `Target: ${fmtDate(a.target_date)}`,
        `Proposed ${fmtDate(a.created_at)}`,
      ].filter(Boolean)}
      // The right-hand column of each action card. curMax is the risk's
      // current highest score (worked out by ReviewQueue); target is the
      // forecast score once the action's items are done (null when the
      // action has no targets, e.g. one not on a risk).
      renderControl={(a, { curMax, reload }) => {
        const target       = targetMax(a);
        const itemCount    = Number(a.item_count ?? 0);
        const isRisk       = a.subject_type === 'risk';
        const isConfirming = confirmingId === a.action_id;
        const isBusy       = busy === a.action_id;
        const err          = acceptErr[a.action_id];

        return (
          <>
            {/* Non-risk action: say which finding raised it. Risk action: its
                item count, or a warning that there is nothing to accept. */}
            {!isRisk ? (
              <span className={styles.noItems}>{ORIGIN_BLURB[a.origin] || 'Raised from an assurance finding'}</span>
            ) : itemCount > 0 ? (
              <div className={styles.itemSummary}>
                <span className={styles.itemCount}>{itemCount}</span>
                <span>item{itemCount !== 1 ? 's' : ''}</span>
              </div>
            ) : (
              <span className={styles.noItems}>
                No remediation items — rebuild this action from the risk&rsquo;s coverage gap
              </span>
            )}

            {target != null && (
              <TargetScore curMax={curMax} target={target} label="Forecast risk:" />
            )}

            {err && <p className={styles.acceptErr}>{err}</p>}

            {isConfirming ? (
              <div className={styles.confirmBox}>
                <span className={styles.confirmText}>
                  {isRisk
                    ? <>Freeze {itemCount} item{itemCount !== 1 ? 's' : ''} and snapshot the baseline?</>
                    : <>Accept this action and its owner?</>}
                </span>
                <div className={styles.confirmButtons}>
                  <button className={styles.btnCancel} onClick={() => setConfirmingId(null)} disabled={isBusy}>
                    Cancel
                  </button>
                  <button className={styles.btnConfirmAccept} onClick={() => handleAccept(a, reload)} disabled={isBusy}>
                    {isBusy ? 'Accepting…' : 'Confirm acceptance'}
                  </button>
                </div>
              </div>
            ) : (
              // A risk action with no items has nothing to freeze, so Accept is
              // disabled; a non-risk action is accepted as it stands.
              <button
                className={styles.btnAccept}
                disabled={isRisk && itemCount === 0}
                title={isRisk && itemCount === 0
                  ? 'This action has no remediation items to accept'
                  : 'Accept this action'}
                onClick={() => { setConfirmingId(a.action_id); setAcceptErr(e => ({ ...e, [a.action_id]: null })); }}
              >
                Accept
              </button>
            )}
          </>
        );
      }}
    />
  );
}
