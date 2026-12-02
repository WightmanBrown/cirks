// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/SiroCycleSummaryPage.jsx
//
// One review cycle awaiting the SIRO's sign-off, at /siro/cycles/:id (:id is
// the cycle's id; reached from SiroCyclesPage). Shows the cycle's dates, the
// risks reviewed in it with their decisions and finalised notes, the
// security actions linked to it, and an Approve button.
// Access: App.jsx guards the route with siro.review; the API checks the same.
// API: GET /governance/siro/cycles/:id (getSiroCycleDetail) → { cycle,
//   risks, actions, can_approve, unfinalised_count }. It answers 403 "Cycle
//   is not awaiting SIRO approval." for a cycle not under review, which is
//   shown as the page's error; so the "awaiting approval" badge is always
//   true when the page draws.
//   POST /governance/siro/cycles/:id/approve (approveSiroCycle); a refusal
//   (422 from the database function) is shown under the button.
// Approval is possible only when every risk has finalised notes
//   (can_approve); the button is disabled otherwise.
// Built from: Shell, BackButton, Spinner, Th, StatusPill, HelpDot, and the
//   small components below.

import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate }           from 'react-router-dom';
import { getSiroCycleDetail, approveSiroCycle } from '../api';
import { Shell }                                from '../components/Shell';
import { BackButton }                           from '../components/BackButton';
import { Spinner }                               from '../components/Spinner';
import { Th }                                    from '../components/Th';
import { StatusPill }                            from '../components/StatusPill';
import { scoreLevel }                            from '../utils/riskColors';
import styles                                   from './SiroCycleSummary.module.css';
import { HelpDot } from '../components/HelpDot';

// The page. State: `data` (the API reply), `loading`, `error` (load failure,
// shown in place of everything), `approving` (approve in flight), `approved`
// (switches the footer to a success banner; the data is not reloaded),
// `approveError` (approve failure, shown in the footer).
export function SiroCycleSummaryPage() {
  const { id }    = useParams();
  const navigate  = useNavigate();

  const [data,      setData]      = useState(null);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState('');
  const [approving, setApproving] = useState(false);
  const [approved,  setApproved]  = useState(false);
  const [approveError, setApproveError] = useState('');

  const fetchDetail = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const detail = await getSiroCycleDetail(id);
      setData(detail);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load cycle detail.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { fetchDetail(); }, [fetchDetail]);

  // Ask for confirmation (approval is final), then approve.
  async function handleApprove() {
    if (!window.confirm('Approve this cycle? This action cannot be undone.')) return;
    setApproving(true);
    setApproveError('');
    try {
      await approveSiroCycle(id);
      setApproved(true);
    } catch (err) {
      setApproveError(err.response?.data?.error || 'Approval failed.');
    } finally {
      setApproving(false);
    }
  }

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton fallback="/siro/cycles" />

        {loading && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', color: 'var(--text-muted)' }}>
            <Spinner /> Loading…
          </div>
        )}

        {!loading && error && (
          <div className={styles.errorBanner} role="alert">{error}</div>
        )}

        {!loading && !error && data && (
          <>
            <CycleHeader cycle={data.cycle} />

            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>Risks Reviewed ({data.risks.length}) <HelpDot k="siro_cycle_summary.risks" placement="bottom" /></h2>
              <RisksTable risks={data.risks} />
            </section>

            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>Security Actions ({data.actions.length}) <HelpDot k="siro_cycle_summary.actions" placement="bottom" /></h2>
              <ActionsTable actions={data.actions} />
            </section>

            <ApproveFooter
              canApprove={data.can_approve}
              unfinalisedCount={data.unfinalised_count}
              approved={approved}
              approving={approving}
              approveError={approveError}
              onApprove={handleApprove}
              onDone={() => navigate('/siro/cycles')}
            />
          </>
        )}
      </div>
    </Shell>
  );
}

// The card at the top: the cycle's name and its dates.
function CycleHeader({ cycle }) {
  return (
    <div className={styles.headerCard}>
      <div className={styles.headerTop}>
        <span className={styles.cycleName}>{cycle.name} <HelpDot k="siro_cycle_summary.title" placement="bottom" /></span>
        <span className={styles.statusBadge}>awaiting approval</span>
      </div>
      <div className={styles.metaGrid}>
        <MetaItem label="Period"      value={periodStr(cycle.start_date, cycle.end_date)} />
        <MetaItem label="Meeting Date" value={fmtDate(cycle.meeting_date)} />
        <MetaItem label="Frozen At"   value={fmtDate(cycle.frozen_at)} />
        <MetaItem label="Frozen By"   value={cycle.frozen_by_name ?? '—'} />
      </div>
    </div>
  );
}

// One label/value pair in the header card; a dash for an empty value.
function MetaItem({ label, value }) {
  return (
    <div className={styles.metaItem}>
      <span className={styles.metaLabel}>{label}</span>
      <span className={styles.metaValue}>{value || '—'}</span>
    </div>
  );
}

// The risks reviewed in the cycle. A risk with no finalised notes shows
// "pending" in amber; those are what block approval.
function RisksTable({ risks }) {
  if (!risks.length) {
    return (
      <div className={styles.tableWrap}>
        <div className={styles.emptyState}>No risks are associated with this cycle.</div>
      </div>
    );
  }
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <Th helpKey="siro_cycle_summary.col.asset">Asset</Th>
            <Th helpKey="col.threat">Threat</Th>
            <Th helpKey="col.system">System</Th>
            <Th helpKey="siro_cycle_summary.col.score">Score</Th>
            <Th helpKey="siro_cycle_summary.col.level">Level</Th>
            <Th helpKey="siro_cycle_summary.col.decision">Decision</Th>
            <Th helpKey="siro_cycle_summary.col.finalised_notes">Finalised Notes</Th>
          </tr>
        </thead>
        <tbody>
          {risks.map((r) => (
            <tr key={r.id} className={styles.row}>
              <td className={`${styles.td} ${styles.tdBold}`}>
                {r.asset_name}
                {r.is_new && <span className={styles.newBadge}>new</span>}
              </td>
              <td className={styles.td}>{r.threat_name}</td>
              <td className={`${styles.td}`} style={{ fontSize: 12, color: 'var(--text-muted)' }}>{r.system_name}</td>
              <td className={`${styles.td} ${styles.tdMono}`}>{r.risk_score}</td>
              <td className={styles.td}>
                <LevelBadge level={r.risk_score != null ? scoreLevel(r.risk_score) : null} />
              </td>
              <td className={styles.td}>
                {r.review_decision
                  /* replace() without /g changes only the first underscore. */
                  ? <span className={styles.decisionTag}>{r.review_decision.replace('_', ' ')}</span>
                  : <span style={{ color: 'var(--text-muted)' }}>—</span>}
              </td>
              <td className={`${styles.td} ${styles.tdNotes}`}>
                {r.finalised_notes || <span style={{ color: 'var(--amber)', fontStyle: 'italic' }}>pending</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The security actions linked to the cycle. The SIRO column says whether an
// action needs the SIRO's own sign-off and whether it has had it.
function ActionsTable({ actions }) {
  if (!actions.length) {
    return (
      <div className={styles.tableWrap}>
        <div className={styles.emptyState}>No security actions are linked to this cycle.</div>
      </div>
    );
  }
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <Th helpKey="col.status">Status</Th>
            <Th helpKey="siro_cycle_summary.col.title">Title</Th>
            <Th helpKey="siro_cycle_summary.col.type">Type</Th>
            <Th helpKey="siro_cycle_summary.col.owner">Owner</Th>
            <Th helpKey="siro_cycle_summary.col.target_date">Target Date</Th>
            <Th helpKey="siro_cycle_summary.col.siro">SIRO</Th>
          </tr>
        </thead>
        <tbody>
          {actions.map((a) => (
            <tr key={a.id} className={styles.row}>
              <td className={styles.td}>
                <StatusPill status={a.status} isOverdue={a.is_overdue} />
              </td>
              <td className={`${styles.td} ${styles.tdBold}`}>
                {a.title}
                {a.is_new && <span className={styles.newBadge}>new</span>}
              </td>
              <td className={styles.td}>
                <span className={styles.typeTag}>{a.treatment_type}</span>
              </td>
              <td className={styles.td}>{a.owner_name}</td>
              <td className={`${styles.td} ${styles.tdMono}`}>{fmtDate(a.target_date)}</td>
              <td className={styles.td}>
                {a.requires_siro_signoff
                  ? a.is_signed_off
                    ? <span style={{ color: 'var(--green)', fontSize: 13 }}>✓ signed off</span>
                    : <span style={{ color: 'var(--amber)', fontSize: 12 }}>required</span>
                  : <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>—</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The approval bar. Props: canApprove and unfinalisedCount (from the API),
// approved / approving / approveError (the page's state), onApprove,
// onDone (back to the cycle list, offered after approval).
function ApproveFooter({ canApprove, unfinalisedCount, approved, approving, approveError, onApprove, onDone }) {
  if (approved) {
    return (
      <div className={styles.successBanner} role="status">
        Cycle approved successfully.{' '}
        <button onClick={onDone} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', textDecoration: 'underline', fontSize: 13 }}>
          Back to cycles
        </button>
      </div>
    );
  }

  return (
    <div className={styles.approveFooter}>
      <div className={styles.approveInfo}>
        <span className={styles.approveTitle}>SIRO Approval <HelpDot k="siro_cycle_summary.approval" placement="bottom" /></span>
        {canApprove ? (
          <span className={styles.approveDesc}>All items are finalised. You may approve this cycle.</span>
        ) : (
          <span className={styles.approveWarning}>
            {unfinalisedCount} risk item{unfinalisedCount !== 1 ? 's' : ''} still pending finalised notes — approval is blocked.
          </span>
        )}
        {approveError && (
          <span style={{ fontSize: 12, color: 'var(--red)', marginTop: 4 }}>{approveError}</span>
        )}
      </div>
      <button
        className={styles.approveBtn}
        onClick={onApprove}
        disabled={!canApprove || approving}
      >
        {approving ? 'Approving…' : 'Approve Cycle'}
      </button>
    </div>
  );
}

// A risk level badge (critical/high/medium/low). An unknown or missing level
// is drawn with the "low" colour.
function LevelBadge({ level }) {
  const cls = {
    critical: styles.levelCritical,
    high:     styles.levelHigh,
    medium:   styles.levelMedium,
    low:      styles.levelLow,
  }[level] ?? styles.levelLow;

  return <span className={`${styles.levelBadge} ${cls}`}>{level}</span>;
}

// A date as "05 Nov 2026"; a dash when there is none.
function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

// "start – end", or whichever is set, or a dash.
function periodStr(start, end) {
  return [start, end].filter(Boolean).map(fmtDate).join(' – ') || '—';
}
