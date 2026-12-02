// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/SupplierAssurance.jsx — the "Assurance" panel for ONE supplier
// relationship, on the supplier's Assurance tab under its picture: the control
// objectives the supplier must meet, whether current evidence meets each, the
// objectives that are ours (met in our own SoA), and the evidence recorded,
// with forms to add, edit and delete evidence.
// Used by: pages/SupplierDetailPage.jsx (coverageOf and evidenceLabel are
// also tested in utils/supplierTypes.test.js).
// API calls:
//   createSupplierEvidence()  POST   /suppliers/relationships/:rid/evidence
//   updateSupplierEvidence()  PATCH  /suppliers/evidence/:eid
//   deleteSupplierEvidence()  DELETE /suppliers/evidence/:eid
// The relationship itself comes from GET /suppliers/:id; after every change
// the page refetches it (onChanged), since "met" is derived on the server.
import { HelpDot } from './HelpDot';
import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { createSupplierEvidence, updateSupplierEvidence, deleteSupplierEvidence } from '../api';
import { SupplierEvidenceForm } from './SupplierEvidenceForm';
import { ControlStatusPill } from './ControlStatusPill';
import { supplierTypeLabel, fmtDay } from '../utils/supplierTypes';
import styles from './SupplierRelationshipCard.module.css';

// "1 control objective" / "3 control objectives".
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// "SOC 2 report 2026 (valid until 31 Mar 2027)"
export function evidenceLabel(e) {
  const until = e.effective_expiry
    ? `${e.is_current ? 'valid until' : 'expired'} ${fmtDay(e.effective_expiry)}`
    : 'valid while the contract runs';
  return `${e.title} (${until})`;
}

// How an objective that is ours stands in the Statement of Applicability (v160).
const OUR_STATUS = {
  implemented:     'Yes',
  partial:         'Not yet: partially implemented',
  planned:         'Not yet: planned',
  not_implemented: 'No: not implemented',
  not_applicable:  'No: not applicable in the SoA',
  not_stated:      'No: no status stated in the SoA',
};

// For one control objective: the current evidence covering it, and any expired.
export function coverageOf(objective, evidence) {
  const covering = evidence.filter(e => e.control_ids.includes(objective.control_id));
  return { current: covering.filter(e => e.is_current), expired: covering.filter(e => !e.is_current) };
}

// One relationship's assurance (v144): the control objectives it must meet, and
// the evidence — assurance reports and contract terms — recorded to show it. Any
// number of pieces of evidence can be recorded; a control objective is covered
// when at least one CURRENT piece covers it. What nothing covers stays open.
//
// v160: an objective delivered once for the organisation is OURS. It is met by
// our own control, when the SoA says it is implemented, never by the supplier's
// evidence, and it does not count towards the supplier's finding. It is shown
// apart, with how it stands and which security solution delivers it.
//
// `focus`: the page was opened for this relationship (from a finding), so the
// details start open and scroll into view.
// `defaultOpen`: start with the details open (the Assurance tab, under its picture).
// Other props: relationship (a relationship row with objectives, evidence and
// assurance_finding), canEdit (suppliers.write on this relationship's
// department), onChanged() (refetch; awaited).
export function SupplierAssurance({ relationship: r, canEdit, onChanged, focus = false, defaultOpen = false }) {
  // false, or the control objectives to start the new evidence with ticked.
  const [adding, setAdding]           = useState(false);
  const [editing, setEditing]         = useState(null);   // the evidence row being edited, or null
  const [showCovered, setShowCovered] = useState(false);  // list the met objectives too
  // Folded by default: the summary line says how it stands; open it for detail.
  const [detailsOpen, setDetailsOpen] = useState(focus || defaultOpen);
  const [error, setError]             = useState('');
  const sectionRef = useRef(null);
  // Opened from a finding: bring this panel into view.
  useEffect(() => {
    if (focus) sectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focus]);
  // Split the expected objectives: ours (v160, met in our SoA) and the
  // supplier's own (`objectives`), which are met or unmet by evidence.
  const all        = r.objectives || [];
  const ours       = all.filter(o => o.ours);
  const oursMet    = ours.filter(o => o.met).length;
  const objectives = all.filter(o => !o.ours);
  const evidence   = r.evidence || [];
  const covered    = objectives.filter(o => o.met);
  const unmet      = objectives.filter(o => !o.met);
  // Where each supplier objective comes from (o.sources): the set for every
  // supplier ('all'), the set for its type, or delivered on the system (v146).
  // typeOnly is whatever is left.
  const everySupplier = objectives.filter(o => o.sources.includes('all')).length;
  // v146: an objective deployed on the system that the supplier is relied on to deliver.
  const deliveredHere = objectives.filter(o => o.sources.length === 1 && o.sources[0] === 'delivered_here').length;
  const typeOnly      = objectives.length - everySupplier - deliveredHere;
  const f    = r.assurance_finding;   // the open supplier-assurance finding, if any
  // Only a live relationship can have a finding.
  const live = ['active', 'exiting'].includes(r.status);
  // Gaps first; covered ones folded away once there is something to fold.
  const rows = unmet.length && covered.length && !showCovered ? unmet : [...unmet, ...covered];

  // Run a change, then refetch; show the server's refusal if it fails.
  const run = async (fn) => {
    setError('');
    try { await fn(); await onChanged(); }
    catch (err) { setError(err?.response?.data?.error || 'That change was not saved.'); }
  };

  // Start the evidence form with these objectives ticked (the person can change them).
  const recordFor = (ids) => { setEditing(null); setAdding(ids); setDetailsOpen(true); };

  if (!all.length) {
    return (
      <section className={styles.body}>
        <h3 className={styles.h3}>Assurance <HelpDot k="supplier_assurance.title" placement="bottom" /></h3>
        <p className={styles.explain}>
          No control objectives are expected of this supplier type yet — see <Link to="/suppliers/control-sets">supplier control sets</Link>.
        </p>
      </section>
    );
  }

  // The details stay open while a form is showing, whatever the toggle says.
  const expanded = detailsOpen || Boolean(adding || editing);
  return (
    <section ref={sectionRef} className={`${styles.body} ${unmet.length ? styles.gap : styles.ok}`}>
      {/* The help dot cannot sit inside the fold button, and after a full-width
          button it fell to the next line; so the title is its own toggle, the
          dot follows it, and "Show details" toggles too. */}
      <div className={styles.foldHead}>
        <button type="button" className={styles.foldToggle} aria-expanded={expanded} onClick={() => setDetailsOpen(v => !v)}>
          <span className={styles.chevron} aria-hidden="true">{expanded ? '▾' : '▸'}</span>
          <span className={styles.h3}>Assurance</span>
        </button>
        <HelpDot k="supplier_assurance.title" placement="bottom" />
        <span className={styles.foldSummary}>
          <b>{covered.length} of {objectives.length}</b> supplier control objectives met
          {unmet.length === 0
            ? <span className={styles.yes}> — all met</span>
            : <span className={styles.no}> — {unmet.length} not met</span>}
          {ours.length > 0 && <span> · ours: {oursMet} of {ours.length} in place</span>}
          {f && !f.accepted_until && !f.action_id && <span className={styles.no}> · open finding</span>}
          {f?.action_id && <span> · action open</span>}
          {f?.accepted_until && <span> · gap accepted until {fmtDay(f.accepted_until)}</span>}
        </span>
        <button type="button" className={styles.foldHint} onClick={() => setDetailsOpen(v => !v)}>
          {expanded ? 'Hide details' : 'Show details'}
        </button>
      </div>

      {expanded && (<>
      <p className={styles.explain}>
        A control objective is met when current evidence covers it. This supplier must meet {plural(objectives.length, 'control objective')}:{' '}
        {[
          everySupplier > 0 && <span key="all">{everySupplier} expected of every supplier</span>,
          typeOnly > 0 && <span key="type">{typeOnly} for its supplier type, {supplierTypeLabel(r.relationship_type)}</span>,
          deliveredHere > 0 && <span key="here">{deliveredHere} it is relied on to deliver on {r.system_name || 'the system'} (its security solutions say the supplier provides {deliveredHere === 1 ? 'it' : 'them'})</span>,
        ].filter(Boolean).flatMap((part, i) => (i ? [', ', part] : [part]))}
        {' '}(<Link to="/suppliers/control-sets">supplier control sets</Link>). Evidence is an assurance report or
        terms in the contract, and one piece of evidence does not have to cover them all: record as many as you
        need. One current piece covering a control objective is enough.
      </p>

      {f ? (
        <p className={styles.finding}>
          <b>Open finding:</b> {plural(f.unmet_count, 'control objective')} not met — no current evidence covers {f.unmet_count === 1 ? 'it' : 'them'}
          {f.reason === 'expired' && ', including some whose evidence has expired'}.{' '}
          {f.accepted_until ? <>The gap has been accepted until {fmtDay(f.accepted_until)}.</>
            : f.action_id ? <>An <Link to={`/actions/${f.action_id}`}>action</Link> is open to close it.</>
            : <>Record the missing evidence, or raise an action or accept the gap on the <Link to="/findings">findings page</Link>.</>}
        </p>
      ) : !live && unmet.length > 0 ? (
        <p className={styles.explain}>
          This is not an open finding yet: the relationship is {r.status}, so no contract is in force.
        </p>
      ) : null}

      <h4 className={styles.h4}>Control objectives <HelpDot k="supplier_assurance.objectives" placement="bottom" /></h4>
      <table className={styles.objTable}>
        <thead><tr><th>Control objective <HelpDot k="col.control" placement="bottom" /></th><th>Met? <HelpDot k="supplier_assurance.col.met" placement="bottom" /></th><th>Met by <HelpDot k="supplier_assurance.col.met_by" placement="bottom" /></th>{canEdit && <th />}</tr></thead>
        <tbody>
          {rows.map(o => {
            const c = coverageOf(o, evidence);
            return (
              <tr key={o.control_id}>
                <td>
                  {o.ref && <span className={styles.ref}>{o.ref}</span>}
                  <Link to={`/controls/${o.control_id}`}>{o.title}</Link>
                  {o.objective_status === 'not_applicable' && <> <ControlStatusPill status="not_applicable" /></>}
                </td>
                <td>{o.met ? <span className={styles.yes}>Yes</span> : <span className={styles.no}>No</span>}</td>
                <td>
                  {c.current.length > 0 ? c.current.map(evidenceLabel).join('; ')
                    : c.expired.length > 0 ? <>Only by expired evidence: {c.expired.map(evidenceLabel).join('; ')}</>
                    : 'No evidence recorded covers this'}
                </td>
                {canEdit && (
                  <td>
                    {!o.met && (
                      <button className={styles.linkBtn} onClick={() => recordFor([o.control_id])}
                        aria-label={`Record evidence for ${o.ref || o.title}`}>Record evidence</button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {unmet.length > 0 && covered.length > 0 && (
        <button className={styles.toggle} onClick={() => setShowCovered(v => !v)}>
          {showCovered ? `Hide the ${covered.length} control objectives that are met` : `Also show the ${covered.length} control objectives that are met`}
        </button>
      )}

      {ours.length > 0 && (<>
        <h4 className={styles.h4}>Ours: met by our own control ({oursMet} of {ours.length} in place) <HelpDot k="supplier_assurance.ours" placement="bottom" /></h4>
        <p className={styles.explain}>
          These control objectives are delivered once for the whole organisation, so no report or contract from this
          supplier can meet them. Each is met when the <Link to="/soa">Statement of Applicability</Link> says our own
          control is implemented. They do not count towards this supplier's finding: where one is not in place, the gap
          is ours to close in the SoA.
        </p>
        <table className={styles.objTable}>
          <thead><tr><th>Control objective <HelpDot k="col.control" placement="bottom" /></th><th>In place? <HelpDot k="supplier_assurance.col.in_place" placement="bottom" /></th><th>Delivered by <HelpDot k="supplier_assurance.col.delivered_by" placement="bottom" /></th></tr></thead>
          <tbody>
            {ours.map(o => (
              <tr key={o.control_id}>
                <td>
                  {o.ref && <span className={styles.ref}>{o.ref}</span>}
                  <Link to={`/controls/${o.control_id}`}>{o.title}</Link>
                </td>
                <td>{o.met ? <span className={styles.yes}>Yes</span> : <span className={styles.no}>{OUR_STATUS[o.our_status] || 'No'}</span>}</td>
                <td>{o.our_solutions?.length ? o.our_solutions.join('; ') : 'No security solution recorded'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>)}

      <h4 className={styles.h4}>Evidence recorded ({evidence.length}) <HelpDot k="supplier_assurance.evidence" placement="bottom" /></h4>
      {error && <div className={styles.error} role="alert">{error}</div>}
      {evidence.length === 0 ? (
        <p className={styles.explain}>No assurance reports or contract terms have been recorded for this relationship.</p>
      ) : (
        <table className={styles.objTable}>
          <thead><tr><th>Evidence <HelpDot k="supplier_assurance.col.evidence" placement="bottom" /></th><th>Evidence type <HelpDot k="supplier_assurance.col.evidence_type" placement="bottom" /></th><th>Valid until <HelpDot k="supplier_assurance.col.valid_until" placement="bottom" /></th><th>Covers <HelpDot k="supplier_assurance.col.covers" placement="bottom" /></th>{canEdit && <th />}</tr></thead>
          <tbody>
            {evidence.map(e => (
              <tr key={e.id}>
                <td>
                  {e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.title}</a> : e.title}
                  {e.reference && <span className={styles.sub}>{e.reference}</span>}
                </td>
                <td>{e.kind === 'report' ? 'Assurance report' : 'Contract terms'}</td>
                <td>
                  {e.effective_expiry ? fmtDay(e.effective_expiry) : 'while the contract runs'}
                  {!e.is_current && <span className={styles.no}> — expired</span>}
                  {e.kind === 'contract_terms' && !e.expires_on && e.effective_expiry && <span className={styles.sub}>when the contract ends</span>}
                </td>
                <td>{plural(e.control_ids.length, 'control objective')}</td>
                {canEdit && (
                  <td>
                    <span className={styles.actions}>
                      <button className={styles.linkBtn} onClick={() => { setAdding(false); setEditing(e); }}>Edit</button>
                      <button className={styles.linkBtn}
                        title="Only for evidence recorded in error. Evidence that has lapsed stays on the record."
                        onClick={() => run(() => deleteSupplierEvidence(e.id))}>Delete</button>
                    </span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {editing && (
        // Edit: the form is keyed by the evidence id so it starts fresh for each.
        // Objectives no longer in this relationship's set are dropped from the
        // ticks; empty optional fields become '' for the inputs.
        <SupplierEvidenceForm key={editing.id} objectives={objectives} evidence={evidence} editingId={editing.id}
          submitLabel="Save changes"
          initial={{ ...editing, control_ids: editing.control_ids.filter(id => objectives.some(o => o.control_id === id)),
                     reference: editing.reference || '', url: editing.url || '',
                     issued_on: editing.issued_on || '', expires_on: editing.expires_on || '' }}
          onCancel={() => setEditing(null)}
          onSubmit={async (body) => { await updateSupplierEvidence(editing.id, body); setEditing(null); await onChanged(); }} />
      )}
      {canEdit && !editing && (adding ? (
        <SupplierEvidenceForm key={adding.join()} objectives={objectives} evidence={evidence}
          initial={adding.length ? { control_ids: adding } : null} onCancel={() => setAdding(false)}
          onSubmit={async (body) => { await createSupplierEvidence(r.id, body); setAdding(false); await onChanged(); }} />
      ) : (
        <button className={styles.secondary} onClick={() => setAdding([])}>Record an assurance report or contract terms</button>
      ))}
      </>)}
    </section>
  );
}
