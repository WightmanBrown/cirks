// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * pages/SecuritySolutionWizard.jsx
 *
 * The one way to create a security solution (owner, 2026-10-09). Most of the
 * library's solutions are really SYSTEMS — a console, a service, a monitoring
 * team's tooling — so the first question is whether anything is run. If it
 * is, the solution is LIFTED from that security system:
 *   step 2  which security system runs it
 *   step 3  which of that system's components provide the protection (parts
 *           "on a security system": their state is read from that system;
 *           only components that exist once for the organisation qualify)
 *   step 4  what must be installed on each protected system (the per-system
 *           part, e.g. an agent), or nothing
 *   step 5  its name, the objectives it delivers, and optionally what implies
 *           it (trigger components, which need a document to cite)
 * A solution that is only documents, processes and people is just named here
 * and built by hand on its own page.
 *
 * URL: /security-solutions/new, or /security-solutions/new?system=<id> from a
 * security system's Components tab — that starts at step 3 with the system
 * already chosen (and Back cannot go before it).
 *
 * Who: the route is open to any signed-in user; the page needs controls.write
 * (admin, ciso, risk_analyst) and shows CapabilityGate otherwise. The "It
 * exists once" button that states a component's scope needs components.write.
 *
 * API: getSystems (filtered here to security systems), getSystem,
 *      getArchitecture (the documents a rule may cite), getControls and
 *      searchComponents (the searches), updateComponent (PATCH /components/:id,
 *      to state a component's scope), createSecuritySolution
 *      (POST /controls/solutions), addSecuritySolutionObjective,
 *      addSecuritySolutionPart, and createArchitectureItem +
 *      addArchitectureComponent (POST /architecture/rules, then its triggers).
 *
 * Built from: Shell, BackButton, CapabilityGate, PatternChip, ComponentModal,
 * HelpDot, TypeBadge. Shares SystemCreateWizard's stylesheet.
 */
import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  getSystems, getSystem, getArchitecture, getControls, searchComponents, updateComponent,
  createSecuritySolution, addSecuritySolutionObjective, addSecuritySolutionPart,
  createArchitectureItem, addArchitectureComponent,
} from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { CapabilityGate } from '../components/CapabilityGate';
import { PatternChip } from '../components/PatternChip';
import { ComponentModal } from '../components/ComponentModal';
import styles from './SystemCreateWizard.module.css';
import { HelpDot } from '../components/HelpDot';
import { TypeBadge } from '../components/ComponentPill';

// Step names; `step` is an index into this. With "documents, processes and
// people" only the first step is shown.
const STEPS = ['What delivers it', 'Which security system runs it', 'What provides it', 'On each protected system', 'What it delivers'];

// A component of the security system can be a part "on" it only if it exists
// once (v137/v145). One that exists on each system is what the security system
// is built on — its operating system — not part of the protection it gives.
// Returns { ok } plus, when not ok, `why` (shown beside the tick box) and
// `ask` = true when the scope was simply never stated, so the page can offer to
// state it. Exported for SecuritySolutionWizard.test.jsx.
export function liftable(component) {
  if (component.instantiation === 'organisational') return { ok: true };
  if (component.instantiation === 'per_system') {
    return { ok: false, why: 'Exists on each system: it is what this system is built on, not part of the protection it provides.' };
  }
  return { ok: false, why: 'Its scope has not been stated.', ask: true };
}

// Search as the person types; `fetcher` returns the rows to offer. Waits
// 300 ms after the last keystroke and needs 2+ characters; a failed search
// just offers nothing. Only `text` re-runs it, so `fetcher` may read
// whatever state is current when it fires.
function useSearch(text, setResults, fetcher) {
  useEffect(() => {
    if (text.trim().length < 2) { setResults([]); return undefined; }
    const timer = setTimeout(async () => {
      try { setResults(await fetcher(text.trim())); } catch { setResults([]); }
    }, 300);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-search on the text only
  }, [text]);
}

// The wizard. State:
//   step              — index into STEPS
//   isRunSystem       — answer to step 1: true (something is run), false
//                       (documents, processes, people) or null (not answered)
//   systems           — the security systems to choose from
//   systemId, system  — the chosen one, and its full record (components)
//   ticks             — component id → ticked, in step 3
//   agent             — step 4: the per-system component, null for "Nothing",
//                       undefined while unanswered
//   name, objectives, triggers, docId — step 5
//   …Search / …Results — the three searches (agent, objectives, triggers)
//   docs              — documents a rule can cite
//   showNew           — the create-component dialog is open
//   busy, error, createdId — saving; createdId stops a retry from creating
//                       a second solution
export function SecuritySolutionWizard() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromSystem = params.get('system');
  const { hasCapability } = useAuth();

  const [step, setStep]       = useState(fromSystem ? 2 : 0);
  const [isRunSystem, setIsRunSystem] = useState(fromSystem ? true : null);
  const [systems, setSystems] = useState([]);
  const [systemId, setSystemId] = useState(fromSystem || '');
  const [system, setSystem]   = useState(null);
  const [ticks, setTicks]     = useState({});            // component id → true
  const [agent, setAgent]     = useState(undefined);     // a component | null (nothing) | undefined (not answered)
  const [agentSearch, setAgentSearch] = useState('');
  const [agentResults, setAgentResults] = useState([]);
  const [showNew, setShowNew] = useState(false);
  const [name, setName]       = useState('');
  const [objectives, setObjectives] = useState([]);
  const [objSearch, setObjSearch] = useState('');
  const [objResults, setObjResults] = useState([]);
  const [triggers, setTriggers] = useState([]);
  const [trigSearch, setTrigSearch] = useState('');
  const [trigResults, setTrigResults] = useState([]);
  const [docs, setDocs]       = useState([]);
  const [docId, setDocId]     = useState('');
  const [busy, setBusy]       = useState(false);
  const [error, setError]     = useState('');
  const [createdId, setCreatedId] = useState(null);

  useEffect(() => {
    getSystems().then(list => setSystems((list || []).filter(s => s.is_security_system))).catch(() => setSystems([]));
    getArchitecture().then(a => setDocs(a.documents || [])).catch(() => setDocs([]));
  }, []);

  // Load the chosen system (the API may wrap it as { system }). Choosing
  // another system clears the ticks.
  const loadSystem = (id) => getSystem(id).then(s => setSystem(s.system || s)).catch(() => setSystem(null));
  useEffect(() => { if (systemId) { setTicks({}); loadSystem(systemId); } else setSystem(null); }, [systemId]);

  // The components this system records as its own (not ones merely implied on
  // it), leaving out policies and documents. `picked` = the ticked ones that
  // may be lifted.
  const own = useMemo(() => (system?.components || []).filter(c => c.recorded !== false && c.component_type !== 'information'), [system]);
  const picked = own.filter(c => ticks[c.id] && liftable(c).ok);

  // The three searches: the agent must exist once per system; triggers and
  // objectives leave out what is already chosen; each offers at most 8.
  useSearch(agentSearch, setAgentResults, async (q) =>
    ((await searchComponents(q)).components || []).filter(c => c.instantiation === 'per_system').slice(0, 8));
  useSearch(trigSearch, setTrigResults, async (q) =>
    ((await searchComponents(q)).components || []).filter(c => c.component_type !== 'information' && !triggers.some(t => t.id === c.id)).slice(0, 8));
  useSearch(objSearch, setObjResults, async (q) =>
    ((await getControls({ q })).controls || []).filter(c => !objectives.some(o => o.id === c.id)).slice(0, 8));

  // Checked after every hook has run (hooks must run in the same order each time).
  if (!hasCapability('controls.write')) return <CapabilityGate capability="controls.write" feature="create a security solution" />;

  // "It exists once, as part of this system": record the component as
  // once-for-the-organisation, reload the system so it becomes liftable, and
  // tick it.
  const stateScope = async (c) => {
    setError('');
    try { await updateComponent(c.id, { instantiation: 'organisational' }); await loadSystem(systemId); setTicks(t => ({ ...t, [c.id]: true })); }
    catch (err) { setError(err.response?.data?.error || 'The scope was not saved.'); }
  };

  // Whether Next (or Create) is allowed on each step. Step 5 needs a name and,
  // if triggers were chosen, the document that requires the solution.
  const stepOk = [
    isRunSystem !== null,
    !!systemId,
    picked.length > 0,
    agent !== undefined,
    name.trim() && (triggers.length === 0 || docId),
  ];

  // "Documents, processes and people": create an empty solution and open its
  // page, where the parts are added.
  async function byHand() {
    setBusy(true); setError('');
    try { navigate(`/security-solutions/${(await createSecuritySolution({ name: name.trim(), kind: 'parts' })).id}`); }
    catch (err) { setError(err.response?.data?.error || 'The security solution was not created.'); setBusy(false); }
  }

  // Create the solution, then add its objectives, the per-system part, the
  // parts on the security system, and (with triggers) a security pattern
  // trigger rule citing the chosen document. Separate calls, not one
  // transaction: if a later call fails the solution exists half-built, and the
  // error says so with a link to it.
  async function create() {
    setBusy(true); setError('');
    let id = createdId;
    try {
      if (!id) { id = (await createSecuritySolution({ name: name.trim(), kind: 'parts' })).id; setCreatedId(id); }
      for (const o of objectives) await addSecuritySolutionObjective(id, o.id);
      if (agent) await addSecuritySolutionPart(id, { component_id: agent.id, location: 'on_system' });
      for (const c of picked) await addSecuritySolutionPart(id, { component_id: c.id, location: 'service', service_system_id: systemId });
      if (triggers.length) {
        const made = await createArchitectureItem('rules', { pattern_id: id, standard_id: docId });
        // Accepts the new rule either wrapped ({ rule }) or bare.
        const ruleId = (made.rule || made).id;
        for (const t of triggers) await addArchitectureComponent('rules', ruleId, 'triggers', t.id);
      }
      navigate(`/security-solutions/${id}`);
    } catch (err) {
      setError((err.response?.data?.error || 'Something was not saved.')
        + (id ? ' The security solution itself was created; you can finish it on its own page.' : ''));
      setBusy(false);
    }
  }

  // Small list renderers: chosen items with Remove, search results with Add.
  // `label` turns an item into its text.
  const chips = (items, onRemove, label) => (
    <ul className={styles.list}>
      {items.map(x => (
        <li key={x.id}>{label(x)}
          <button type="button" className={styles.linkBtn} aria-label={`Remove ${label(x)}`} onClick={() => onRemove(x)}>Remove</button></li>
      ))}
    </ul>
  );
  const results = (items, onAdd, label) => items.length > 0 && (
    <ul className={styles.list}>
      {items.map(x => (
        <li key={x.id}>{label(x)}
          <button type="button" className={styles.linkBtn} aria-label={`Add ${label(x)}`} onClick={() => onAdd(x)}>Add</button></li>
      ))}
    </ul>
  );
  const compLabel = (c) => `${c.name}`;
  const objLabel = (o) => (o.framework_ref ? `${o.framework_ref} ${o.title}` : o.title);
  const steps = isRunSystem === false ? STEPS.slice(0, 1) : STEPS;

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton fallback="/security-solutions" />
        <h1 className={styles.title}>New security solution <HelpDot k="solution_wizard.title" placement="bottom" /></h1>
        <ol className={styles.steps}>
          {steps.map((label, i) => (
            <li key={label} className={i === step ? styles.stepOn : i < step ? styles.stepDone : styles.step}
              aria-current={i === step ? 'step' : undefined}>{i + 1}. {label}</li>
          ))}
        </ol>

        <div className={styles.body}>
          {step === 0 && (<>
            <p className={styles.lead}>A security solution says which components must be working for a control objective to be met.
              Start with what kind of thing delivers it.</p>
            <div className={styles.options}>
              <button type="button" className={styles.option} aria-pressed={isRunSystem === true} onClick={() => setIsRunSystem(true)}>
                Something is run to deliver it
                <small>A console, a service, a monitoring team&rsquo;s tooling, cameras and a recorder. Anti-virus, backup, CCTV.</small>
              </button>
              <button type="button" className={styles.option} aria-pressed={isRunSystem === false} onClick={() => setIsRunSystem(false)}>
                It is documents, processes and people
                <small>An acceptable use policy and the awareness training that goes with it.</small>
              </button>
            </div>
            {isRunSystem === true && <p className={styles.say}>Then it is a <b>security system</b>, and the solution is lifted from that system. Someone
              owns it, it can fail, and its state is recorded in one place.</p>}
            {isRunSystem === false && (<>
              <p className={styles.say}>That is built by hand: name it here, then add the policy, process and people as its parts on
                the solution&rsquo;s own page, each <b>once for the organisation</b>.</p>
              <label className={styles.field}>Name
                <input className={styles.input} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Acceptable use" />
              </label>
              {error && <p className={styles.error} role="alert">{error}</p>}
            </>)}
          </>)}

          {step === 1 && (<>
            <p className={styles.lead}>The security system that runs this protection: the console, service or tooling you
              chose &ldquo;something is run&rdquo; for. Not the system it protects; those come in step 4.</p>
            <label className={styles.field}>Which security system runs it?
              <select className={styles.input} value={systemId} onChange={e => setSystemId(e.target.value)}>
                <option value="">Choose a security system…</option>
                {systems.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <small>Only systems recorded as security systems are listed.</small>
            </label>
            <p className={styles.muted}>It does not exist yet? <Link to="/systems/new">Create the system first</Link>, answering
              &ldquo;Yes, it is a security system&rdquo;, then come back here.</p>
          </>)}

          {step === 2 && (<>
            <p className={styles.lead}><b>Which of {system?.name || 'this system'}&rsquo;s components provide the protection?</b> They become
              parts of the solution, and their state is read from this system. Leave out what merely hosts it.</p>
            {system && own.length === 0 && <p className={styles.warn}>This system records no components yet. Record what it is made of on
              its <Link to={`/systems/${systemId}`}>Components tab</Link> first.</p>}
            {own.map(c => {
              const lift = liftable(c);
              return (
                <label key={c.id} className={styles.tick}>
                  <input type="checkbox" checked={!!ticks[c.id] && lift.ok} disabled={!lift.ok}
                    onChange={e => setTicks(t => ({ ...t, [c.id]: e.target.checked }))} aria-label={c.name} />
                  <span>{c.name}
                    <small><TypeBadge type={c.component_type} variant="text" />{!lift.ok && ` · ${lift.why}`}
                      {lift.ask && hasCapability('components.write') && (<>{' '}
                        <button type="button" className={styles.linkBtn} onClick={() => stateScope(c)}>It exists once, as part of this system</button></>)}
                    </small>
                  </span>
                </label>
              );
            })}
            {picked.length > 0 && <p className={styles.say}>Their state is set once, on {system?.name}. If one fails, every protected system shows it.</p>}
            {error && <p className={styles.error} role="alert">{error}</p>}
          </>)}

          {step === 3 && (<>
            <p className={styles.lead}><b>Which component has to be installed on each protected system?</b> An agent, a client, a setting.
              It is usually not a component of the security system itself.</p>
            {agent
              ? <p className={styles.say}>Each protected system must record its own <b>{agent.name}</b>. A system without it shows a gap.{' '}
                  <button type="button" className={styles.linkBtn} onClick={() => setAgent(undefined)}>Change</button></p>
              : (<>
                <div className={styles.searchRow}>
                  <input className={styles.input} placeholder="Search components that exist once per system (min 2 chars)…"
                    aria-label="Search for the component installed on each protected system" value={agentSearch} onChange={e => setAgentSearch(e.target.value)} />
                  <button type="button" className={styles.secondary} onClick={() => setShowNew(true)}>Create a new component…</button>
                </div>
                {results(agentResults, (c) => { setAgent(c); setAgentSearch(''); setAgentResults([]); }, compLabel)}
                <div className={styles.options}>
                  <button type="button" className={styles.option} aria-pressed={agent === null} onClick={() => setAgent(null)}>
                    Nothing
                    <small>It protects systems without anything installed on them, like a firewall or CCTV.</small>
                  </button>
                </div>
                {agent === null && <p className={styles.say}>With nothing on the protected system, the solution applies only where
                  something implies it or it is chosen. Say what implies it in the next step.</p>}
              </>)}
          </>)}

          {step === 4 && (<>
            <label className={styles.field}>Name
              <input className={styles.input} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. CrowdStrike EDR" />
            </label>
            <div className={styles.field}>Control objectives it delivers
              {chips(objectives, (o) => setObjectives(list => list.filter(x => x.id !== o.id)), objLabel)}
              <input className={styles.input} placeholder="Search control objectives (min 2 chars)…" aria-label="Search control objectives"
                value={objSearch} onChange={e => setObjSearch(e.target.value)} />
              {results(objResults, (o) => { setObjectives(list => [...list, o]); setObjSearch(''); setObjResults([]); }, objLabel)}
              {objectives.length === 0 && <small>It delivers nothing until an objective is added. You can add them later on the solution&rsquo;s page.</small>}
            </div>
            <div className={styles.field}>What implies it (optional)
              {chips(triggers, (t) => setTriggers(list => list.filter(x => x.id !== t.id)), compLabel)}
              <input className={styles.input} placeholder="Search components, e.g. an operating system or a network…" aria-label="Search components that imply it"
                value={trigSearch} onChange={e => setTrigSearch(e.target.value)} />
              {results(trigResults, (c) => { setTriggers(list => [...list, c]); setTrigSearch(''); setTrigResults([]); }, compLabel)}
              <small>A system recording any one of these is expected to have this solution.</small>
            </div>
            {triggers.length > 0 && (
              <label className={styles.field}>Which policy, standard or procedure requires it?
                <select className={styles.input} value={docId} onChange={e => setDocId(e.target.value)}>
                  <option value="">Choose a document…</option>
                  {docs.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                <small>A rule that requires a solution has to cite the document it comes from.</small>
              </label>
            )}
            <div className={styles.review}>
              <div><PatternChip kind="solution" /> <b>{name.trim() || 'Unnamed'}</b></div>
              <h2 className={styles.sub}>On each protected system <HelpDot k="solution_wizard.on_each_protected" placement="bottom" /></h2>
              <ul className={styles.list}><li>{agent ? agent.name : <span className={styles.muted}>nothing</span>}</li></ul>
              <h2 className={styles.sub}>On {system?.name} <HelpDot k="solution_wizard.on_security_system" placement="bottom" /></h2>
              <ul className={styles.list}>{picked.map(c => <li key={c.id}>{c.name}</li>)}</ul>
            </div>
            {error && <p className={styles.error} role="alert">{error}{createdId && <> <Link to={`/security-solutions/${createdId}`}>Open the security solution</Link></>}</p>}
          </>)}
        </div>

        <div className={styles.foot}>
          <button type="button" className={styles.secondary} disabled={step === 0 || busy || (fromSystem && step === 2)} onClick={() => setStep(s => s - 1)}>Back</button>
          {isRunSystem === false
            ? <button type="button" className={styles.primary} disabled={!name.trim() || busy} onClick={byHand}>Create and add its parts</button>
            : step < STEPS.length - 1
              ? <button type="button" className={styles.primary} disabled={!stepOk[step]} onClick={() => setStep(s => s + 1)}>Next</button>
              : <button type="button" className={styles.primary} disabled={busy || !stepOk[4]} onClick={create}>{busy ? 'Creating…' : 'Create security solution'}</button>}
        </div>

        {showNew && (
          <ComponentModal componentType="technology" defaultName={agentSearch}
            onClose={() => setShowNew(false)}
            onSaved={(c) => { setShowNew(false); setAgentSearch(''); if (c.instantiation === 'per_system') setAgent(c); }} />
        )}
      </div>
    </Shell>
  );
}
