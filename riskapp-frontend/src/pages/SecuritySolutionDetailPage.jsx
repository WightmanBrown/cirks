// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * pages/SecuritySolutionDetailPage.jsx
 *
 * One security solution (v147): the control objectives it delivers, its
 * pattern (v176), its estimated cost and effort, its parts (the components it
 * is made of), and the systems it is in place on. A solution is defined once
 * and shared, so everything changed here changes it for every objective it
 * delivers — the page warns before a change that reaches more than one.
 * "Where it is in place" and how it measures up to its pattern are derived by
 * the server from what systems record; nothing here sets them.
 *
 * URL: /security-solutions/:id (from the Security solutions list, an
 * objective's page, or a system).
 *
 * Who: the route is open to any signed-in user; reading needs controls.read on
 * the server. Every change needs controls.write (admin, ciso, risk_analyst);
 * without it the page is read only with a ReadOnlyBadge.
 *
 * API: getSecuritySolution (GET /controls/solutions/:id),
 *      updateSecuritySolution (PATCH /controls/solutions/:id — name, notes,
 *        pattern, cost, effort), deleteSecuritySolution (DELETE …/:id),
 *      add/removeSecuritySolutionObjective (…/:id/objectives[/:controlId]),
 *      add/removeSecuritySolutionPart (…/:id/parts[/:partId]),
 *      setSecuritySolutionPartSlot (PATCH …/:id/parts/:partId),
 *      getControls, listComponents, getSolutionPatterns
 *        (GET /controls/solution-patterns).
 *
 * Built from: Shell, BackButton, ReadOnlyBadge, HelpDot, DeliveryChip,
 * SecuritySolutionSummaryCard (the heading card), SolutionPatternSection,
 * SolutionPartForm (adding a part), TypeBadge, and the local PartSlot,
 * CostSection and EffortSection below.
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  getSecuritySolution, updateSecuritySolution, deleteSecuritySolution, addSecuritySolutionObjective,
  removeSecuritySolutionObjective, addSecuritySolutionPart, removeSecuritySolutionPart, getControls, listComponents,
  getSolutionPatterns, setSecuritySolutionPartSlot,
} from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { ReadOnlyBadge } from '../components/ReadOnlyBadge';
import { DeliveryChip } from '../components/DeliveryChip';
import { SecuritySolutionSummaryCard } from '../components/SecuritySolutionSummaryCard';
import { SolutionPartForm } from '../components/SolutionPartForm';
import { TypeBadge } from '../components/ComponentPill';
import { partWhere, deliveryLabel } from '../utils/deliveryPatterns';
import shared from './ScopesPage.module.css';
import parts from '../components/DeliveryPatternsSection.module.css';
import { HelpDot } from '../components/HelpDot';
import { SolutionPatternSection, slotOfPart } from '../components/SolutionPatternSection';

// The page. State:
//   s          — the solution as the API returns it (objectives, parts,
//                systems, pattern_fit, cost and effort fields); null while
//                loading. Every successful change replaces it with the
//                server's new copy.
//   error      — the last refusal or load failure, shown at the top
//   notFound   — the API said 404 (removed, or a bad address)
//   controls   — every control objective, for the "It also delivers…" list
//   components — every component, for the part form (null until loaded)
//   pick       — the objective chosen in that list
//   editing, draft — the rename/notes form
//   patterns   — the eight security solution patterns
// controls and components are only fetched for editors.
export function SecuritySolutionDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { hasCapability } = useAuth();
  const canEdit = hasCapability('controls.write');
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [controls, setControls] = useState([]);
  const [components, setComponents] = useState(null);
  const [pick, setPick] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ name: '', notes: '' });
  const [patterns, setPatterns] = useState([]);
  useEffect(() => { getSolutionPatterns().then(setPatterns).catch(() => setPatterns([])); }, []);

  // Load the solution; a 404 shows the "does not exist" page instead.
  const load = useCallback(() => {
    getSecuritySolution(id).then(setS).catch(err => {
      if (err?.response?.status === 404) setNotFound(true);
      else setError('Could not load the security solution.');
    });
  }, [id]);
  useEffect(() => { load(); }, [load]);

  // The component list is reloaded after the part form states a component's
  // scope (once for the organisation / per system), which changes where it may go.
  const loadComponents = () => listComponents().then(setComponents).catch(() => setComponents([]));
  useEffect(() => {
    if (!canEdit) return;
    getControls().then(d => setControls(d.controls || [])).catch(() => setControls([]));
    loadComponents();
  }, [canEdit]);

  // Run one change. fn returns the updated solution (or nothing). On success the
  // page shows the new copy and run returns true; on a refusal the API's
  // message is shown and run returns false (so a form can stay open).
  const run = async (fn) => {
    setError('');
    try { const next = await fn(); if (next) setS(next); return true; }
    catch (err) { setError(err?.response?.data?.error || 'That change was not saved.'); return false; }
  };

  // The objectives not yet delivered, ordered by reference (numbers compared
  // as numbers, so 2 comes before 10; no reference sorts last via '~'), then title.
  const delivered = useMemo(() => new Set((s?.objectives || []).map(o => o.id)), [s]);
  const addable = useMemo(() => [...controls].filter(c => !delivered.has(c.id)).sort((a, b) =>
    (a.framework_ref || '~').localeCompare(b.framework_ref || '~', undefined, { numeric: true }) || a.title.localeCompare(b.title)),
  [controls, delivered]);

  if (notFound) {
    return <Shell><div className={shared.page}><BackButton fallback="/security-solutions" />
      <p className={shared.muted}>That security solution does not exist — it may have been removed.</p></div></Shell>;
  }

  const objectiveCount = s?.objectives.length || 0;
  // The warning added to confirmations when the change reaches several objectives.
  const reach = objectiveCount > 1 ? ` It delivers ${objectiveCount} objectives, so a change here changes it for all of them.` : '';

  return (
    <Shell>
      <div className={shared.page}>
        <BackButton fallback="/security-solutions" />
        {error && <div className={shared.error} role="alert">{error}</div>}
        {s && (<>
          <div className={shared.header}>
            <div style={{ flex: 1 }}><SecuritySolutionSummaryCard solution={s} /></div>
            {!canEdit && <ReadOnlyBadge reason="Changing a security solution needs the controls.write capability (CISO, risk analyst, admin)." />}
          </div>

          {canEdit && (editing ? (
            <form className={shared.create} onSubmit={async (e) => {
              e.preventDefault();
              if (await run(() => updateSecuritySolution(id, draft))) setEditing(false);
            }}>
              <input className={shared.input} value={draft.name} aria-label="Name" onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} />
              <input className={shared.input} value={draft.notes} aria-label="Notes" placeholder="Notes (optional)"
                onChange={e => setDraft(d => ({ ...d, notes: e.target.value }))} />
              <button className={shared.primary} type="submit">Save</button>
              <button className={shared.secondary} type="button" onClick={() => setEditing(false)}>Cancel</button>
            </form>
          ) : (
            <div className={shared.actions}>
              {s.kind === 'parts' && (
                <button className={shared.secondary} onClick={() => { setDraft({ name: s.name, notes: s.notes || '' }); setEditing(true); }}>
                  Rename or edit notes
                </button>
              )}
              <button className={shared.danger} onClick={() => window.confirm(
                `Remove "${s.name}" from the library?${objectiveCount ? ` It stops delivering its ${objectiveCount} objective${objectiveCount === 1 ? '' : 's'}.` : ''}`)
                && run(async () => { await deleteSecuritySolution(id); navigate('/security-solutions'); })}>
                Remove from the library
              </button>
            </div>
          ))}

          <SolutionPatternSection s={s} patterns={patterns} canEdit={canEdit}
            onSave={(body) => run(() => updateSecuritySolution(id, body))} />

          <section className={shared.section}>
            <h2 className={shared.sectionTitle}>Control objectives it delivers <span className={shared.count}>{objectiveCount}</span> <HelpDot k="security_solution.objectives" placement="bottom" /></h2>
            {objectiveCount === 0 ? <p className={shared.muted}>None yet — it delivers nothing until an objective is added.</p> : (
              <table className={shared.table}>
                <tbody>
                  {s.objectives.map(o => (
                    <tr key={o.id}>
                      <td>{o.reference_code && <span className={shared.ref}>{o.reference_code}</span>}<Link to={`/controls/${o.id}`}>{o.title}</Link></td>
                      {canEdit && (
                        <td className={shared.right}>
                          <button className={shared.linkBtn} aria-label={`Stop delivering ${o.reference_code || o.title}`}
                            onClick={() => run(() => removeSecuritySolutionObjective(id, o.id))}>Stop delivering this</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {canEdit && (
              <div className={shared.create}>
                <select className={shared.input} value={pick} onChange={e => setPick(e.target.value)} aria-label="Objective it also delivers">
                  <option value="">It also delivers…</option>
                  {addable.map(c => <option key={c.id} value={c.id}>{c.framework_ref ? `${c.framework_ref} — ` : ''}{c.title}</option>)}
                </select>
                <button className={shared.primary} disabled={!pick}
                  onClick={async () => { if (await run(() => addSecuritySolutionObjective(id, pick))) setPick(''); }}>Add objective</button>
              </div>
            )}
          </section>

          <CostSection s={s} canEdit={canEdit} onSave={(body) => run(() => updateSecuritySolution(id, body))} />
          <EffortSection s={s} canEdit={canEdit} onSave={(body) => run(() => updateSecuritySolution(id, body))} />

          {s.kind === 'parts' && (
            <section className={shared.section}>
              <h2 className={shared.sectionTitle}>Component parts <span className={shared.count}>{s.parts.length}</span> <HelpDot k="security_solution.parts" placement="bottom" /></h2>
              <p className={shared.note}>
                A system has this solution when every part is in place: parts on the system are recorded on each system,
                parts on a security system are read from that system, and parts once for the organisation are in their own
                state.{reach}
              </p>
              {s.parts.length === 0 ? <p className={shared.muted}>No parts yet — a solution with no parts delivers nothing.</p> : (
                <ul className={parts.parts}>
                  {s.parts.map(part => (
                    <li key={part.id}>
                      <span className={parts.type}><TypeBadge type={part.component_type} small label="long" /></span>
                      <Link to={`/components/${part.component_id}`}>{part.component_name}</Link>
                      <span className={parts.where}>{partWhere(part)}</span>
                      {s.solution_pattern && <PartSlot s={s} part={part} patterns={patterns} canEdit={canEdit}
                        onSet={(slot) => run(() => setSecuritySolutionPartSlot(id, part.id, slot))} />}
                      {canEdit && (
                        <button className={parts.linkBtn} aria-label={`Remove ${part.component_name}`}
                          onClick={() => (!reach || window.confirm(`Remove "${part.component_name}" from "${s.name}"?${reach}`))
                            && run(() => removeSecuritySolutionPart(id, part.id))}>Remove</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {canEdit && (
                <SolutionPartForm pattern={s} components={components} onScopeStated={loadComponents} setError={setError}
                  sharedWarning={reach.trim()} confirmShared={(what) => !reach || window.confirm(`${what}${reach}`)}
                  run={(fn) => run(fn)} onAdd={(body) => addSecuritySolutionPart(id, body)} />
              )}
            </section>
          )}

          <section className={shared.section}>
            <h2 className={shared.sectionTitle}>Where it is in place {s.per_system !== false && <span className={shared.count}>{s.systems.length}</span>} <HelpDot k="security_solution.in_place" placement="bottom" /></h2>
            <p className={shared.note}>
              Systems that record its parts on the system itself. A solution with no part on the system leaves no
              trace there, so it counts only where a component recorded on the system implies it (a security pattern
              trigger) or it was chosen for the system. Where it is the solution in use, the status of each objective it
              delivers there follows the state of its parts, and the system&rsquo;s risk scores follow that status.
            </p>
            {/* An organisation-wide solution is not counted system by system (owner, 2026-12-08). */}
            {s.per_system === false && s.systems.length === 0
              ? <p className={shared.muted}>Organisation-wide: every objective it delivers is delivered once for the organisation, so it is not recorded system by system.</p>
              : s.systems.length === 0 ? <p className={shared.muted}>{s.systems_needing
                ? `Not in place on any of the ${s.systems_needing} system${s.systems_needing === 1 ? '' : 's'} that need it.`
                : 'Not in place on any system, and no system needs it yet.'}</p> : (
              <table className={shared.table}>
                <thead><tr><th>System <HelpDot k="col.system" placement="bottom" /></th><th>Department <HelpDot k="col.department" placement="bottom" /></th><th>State <HelpDot k="security_solution.col.state" placement="bottom" /></th><th>What is wrong <HelpDot k="security_solution.col.what_is_wrong" placement="bottom" /></th></tr></thead>
                <tbody>
                  {s.systems.map(x => (
                    <tr key={x.system_id}>
                      <td><Link to={`/systems/${x.system_id}`}>{x.system_name}</Link></td>
                      <td>{x.department_name || '—'}</td>
                      <td><DeliveryChip delivery={x.state} title={deliveryLabel(x.state)} /></td>
                      <td>
                        {x.missing_parts?.length > 0 && <div>Missing: {x.missing_parts.join(', ')}</div>}
                        {x.degraded_parts?.length > 0 && <div>Degraded: {x.degraded_parts.join(', ')}</div>}
                        {!x.missing_parts?.length && !x.degraded_parts?.length && <span className={shared.muted}>—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>)}
      </div>
    </Shell>
  );
}

// The pattern slot a part fills: matched by its type and place, or chosen by a
// person (a record looks like any other document, so it is never guessed).
// Props: s (the solution), part, patterns, canEdit, onSet(slotKey | null).
// currentSlot is the slot the server's pattern_fit puts the part in (`stated`
// = chosen by a person, otherwise matched). Editors get a select whose blank
// option means "let it be matched"; readers get a sentence.
function PartSlot({ s, part, patterns, canEdit, onSet }) {
  const pattern = patterns.find(p => p.code === s.solution_pattern);
  if (!pattern) return null;
  const currentSlot = slotOfPart(s.pattern_fit, part.id);
  if (!canEdit) {
    return <span className={parts.where}>{currentSlot ? `fills ${currentSlot.label.toLowerCase()}` : 'outside the pattern\'s slots'}</span>;
  }
  return (
    <select className={shared.input} aria-label={`The slot ${part.component_name} fills`} value={part.slot_key || ''}
      onChange={e => onSet(e.target.value || null)}>
      <option value="">{currentSlot && !currentSlot.stated ? `Fills ${currentSlot.label.toLowerCase()} (matched)` : 'Matched by type and place'}</option>
      {pattern.slots.map(x => <option key={x.key} value={x.key}>Fills {x.label.toLowerCase()}</option>)}
    </select>
  );
}

// Words for cost_basis; amount() adds thousands separators.
const BASIS_LABEL = { organisation: 'for the organisation, bought once', per_system: 'for each system it is put on' };
const amount = (v) => (v == null ? null : Number(v).toLocaleString());

// The estimated effort to operate (v173, docs/reporting-iam.md decision 3):
// hours a month, optional and never defaulted, like the cost (shown above it on
// the page; CostSection is further down this file). The IAM's
// system report sums it for the people needed to run a system.
// Props: s, canEdit, onSave(body) → true when saved. State: editing, draft
// (the form's values as typed; the server parses and checks them). "Clear the
// estimate" sends hours and basis as null; the server then clears the note too.
function EffortSection({ s, canEdit, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  const known = s.effort_basis != null;
  const start = () => {
    setDraft({ effort_hours_month: s.effort_hours_month ?? '', effort_basis: s.effort_basis || '', effort_note: s.effort_note || '' });
    setEditing(true);
  };
  const set = (k) => (e) => setDraft(d => ({ ...d, [k]: e.target.value }));
  return (
    <section className={shared.section}>
      <h2 className={shared.sectionTitle}>Estimated effort to operate <HelpDot k="security_solution.effort" placement="bottom" /></h2>
      {editing ? (
        <form className={shared.create} onSubmit={async (e) => {
          e.preventDefault();
          if (await onSave(draft)) setEditing(false);
        }}>
          <input className={shared.input} inputMode="decimal" aria-label="Hours a month" placeholder="Hours a month"
            value={draft.effort_hours_month} onChange={set('effort_hours_month')} />
          <select className={shared.input} aria-label="What the effort is for" value={draft.effort_basis} onChange={set('effort_basis')}>
            <option value="">What is the effort for?</option>
            <option value="organisation">For the organisation, once for everyone</option>
            <option value="per_system">For each system it is on</option>
          </select>
          <input className={shared.input} aria-label="Where the estimate comes from" placeholder="Where the estimate comes from (optional)"
            value={draft.effort_note} onChange={set('effort_note')} />
          <button className={shared.primary} type="submit">Save</button>
          {known && (
            <button className={shared.secondary} type="button" onClick={async () => {
              if (await onSave({ effort_hours_month: null, effort_basis: null })) setEditing(false);
            }}>Clear the estimate</button>
          )}
          <button className={shared.secondary} type="button" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      ) : (<>
        {known ? (
          <p>
            {s.effort_hours_month} hour{Number(s.effort_hours_month) === 1 ? '' : 's'} a month — {s.effort_basis === 'per_system' ? 'for each system it is on' : 'for the organisation, once for everyone'}.
            {s.effort_note && <> {s.effort_note}.</>}
            {s.effort_set_by_name && <span className={shared.muted}> Estimated by {s.effort_set_by_name}{s.effort_set_at ? `, ${new Date(s.effort_set_at).toLocaleDateString('en-GB')}` : ''}.</span>}
          </p>
        ) : (
          <p className={shared.muted}>Not known. A system&apos;s report says the people needed to run this solution are not known until an estimate is given.</p>
        )}
        {canEdit && <div className={shared.actions}><button className={shared.secondary} onClick={start}>{known ? 'Change the estimate' : 'Give an estimate'}</button></div>}
      </>)}
    </section>
  );
}

// The estimated cost (v170, docs/reporting-ciso.md): optional, never defaulted.
// The CISO's investment report divides the risk a solution removes by it; left
// blank, the report says the cost is not known rather than treating it as free.
// Same shape as EffortSection: an estimate is "known" once it has a basis.
function CostSection({ s, canEdit, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  const known = s.cost_basis != null;
  const start = () => {
    setDraft({ cost_one_off: s.cost_one_off ?? '', cost_annual: s.cost_annual ?? '',
               cost_basis: s.cost_basis || '', cost_note: s.cost_note || '' });
    setEditing(true);
  };
  const set = (k) => (e) => setDraft(d => ({ ...d, [k]: e.target.value }));
  return (
    <section className={shared.section}>
      <h2 className={shared.sectionTitle}>Estimated cost <HelpDot k="security_solution.cost" placement="bottom" /></h2>
      {editing ? (
        <form className={shared.create} onSubmit={async (e) => {
          e.preventDefault();
          if (await onSave(draft)) setEditing(false);
        }}>
          <input className={shared.input} inputMode="numeric" aria-label="One-off cost" placeholder="One-off"
            value={draft.cost_one_off} onChange={set('cost_one_off')} />
          <input className={shared.input} inputMode="numeric" aria-label="Annual cost" placeholder="Each year"
            value={draft.cost_annual} onChange={set('cost_annual')} />
          <select className={shared.input} aria-label="What the cost is for" value={draft.cost_basis} onChange={set('cost_basis')}>
            <option value="">What is the cost for?</option>
            <option value="organisation">For the organisation, bought once</option>
            <option value="per_system">For each system it is put on</option>
          </select>
          <input className={shared.input} aria-label="Where the estimate comes from" placeholder="Where the estimate comes from (optional)"
            value={draft.cost_note} onChange={set('cost_note')} />
          <button className={shared.primary} type="submit">Save</button>
          {known && (
            <button className={shared.secondary} type="button" onClick={async () => {
              if (await onSave({ cost_one_off: null, cost_annual: null, cost_basis: null })) setEditing(false);
            }}>Clear the estimate</button>
          )}
          <button className={shared.secondary} type="button" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      ) : (<>
        {known ? (
          <p>
            {[s.cost_one_off != null && `${amount(s.cost_one_off)} one-off`, s.cost_annual != null && `${amount(s.cost_annual)} each year`]
              .filter(Boolean).join(' and ')} — {BASIS_LABEL[s.cost_basis]}.
            {s.cost_note && <> {s.cost_note}.</>}
            {s.cost_set_by_name && <span className={shared.muted}> Estimated by {s.cost_set_by_name}{s.cost_set_at ? `, ${new Date(s.cost_set_at).toLocaleDateString('en-GB')}` : ''}.</span>}
          </p>
        ) : (
          <p className={shared.muted}>Not known. The CISO&apos;s investment report ranks this solution by risk removed per system until a cost is given.</p>
        )}
        {canEdit && <div className={shared.actions}><button className={shared.secondary} onClick={start}>{known ? 'Change the estimate' : 'Give an estimate'}</button></div>}
      </>)}
    </section>
  );
}
