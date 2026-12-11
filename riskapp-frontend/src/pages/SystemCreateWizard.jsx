// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * pages/SystemCreateWizard.jsx
 *
 * The guided way to create a system (owner, 2026-10-09), in five steps:
 *   1. What it is — name, description, owning department (only asked of roles
 *      that work across departments), owner, shared?, and "does it protect
 *      other systems?" (a security system).
 *   2. What it is built like — start from a standard build (a saved set of
 *      the usual components, made on /architecture-patterns), or build a
 *      one-off by hand.
 *   3. Its answers — which system pattern (S1–S8) it follows and that
 *      pattern's questions (operating system, hosting, sign-in…), each
 *      answered by a component able to play that role (v178).
 *   4. Anything special — extra components, and the state of everything being
 *      recorded (required; there is deliberately no default).
 *   5. Review — what the record will hold and which security solutions it
 *      will imply, before anything is created; optionally save a hand-built
 *      system as a new standard build.
 * Nothing is written until "Create system" on the last step.
 *
 * URL: /systems/new (from the Systems list).
 *
 * Who: the route is open to any signed-in user; the page needs systems.write
 * (admin, ciso, risk_analyst, security_consultant, and IAM for their own
 * department) and shows CapabilityGate otherwise. Saving a standard build and
 * the "make a standard build first" link need architecture.write (admin, ciso,
 * risk_analyst, security_architect).
 *
 * API: getArchitecture (GET /architecture — roles, rules, builds),
 *      getSystemPatterns (GET /architecture/system-patterns),
 *      getDepartments, getUsers, searchComponents (GET /components?q=),
 *      createSystem (POST /systems),
 *      applySystemBuild (POST /systems/:id/builds/:buildId/apply),
 *      linkSystemComponent (POST /systems/:id/components),
 *      setSystemComponentStatus (PATCH /systems/:id/components/:cid),
 *      createArchitectureItem (POST /architecture/builds) and
 *      addArchitectureComponent (POST /architecture/builds/:id/components)
 *      for "save as a standard build".
 *
 * Built from: Shell, BackButton, CapabilityGate, PersonSelect, PatternChip,
 * HelpDot, ComponentModal (the one form for creating a component) and
 * TypeBadge.
 *
 * The three exported helpers are pure functions, tested in
 * SystemCreateWizard.test.jsx.
 */
import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  getArchitecture, getSystemPatterns, getDepartments, getUsers, searchComponents,
  createSystem, applySystemBuild, linkSystemComponent, setSystemComponentStatus,
  createArchitectureItem, addArchitectureComponent,
} from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { CapabilityGate } from '../components/CapabilityGate';
import { PersonSelect } from '../components/PersonSelect';
import { PatternChip } from '../components/PatternChip';
import { HelpDot } from '../components/HelpDot';
import { ComponentModal } from '../components/ComponentModal';
import { CROSS_DEPT_ROLES } from '../utils/departmentScope';
import styles from './SystemCreateWizard.module.css';
import { TypeBadge } from '../components/ComponentPill';


// The step names, in order; `step` (below) is an index into this list.
const STEPS = ['What it is', 'What it is built like', 'Its answers', 'Anything special', 'Review'];
// The ⓘ beside each step's label, in the same order as STEPS.
const STEP_HELP = [
  { helpKey: 'system_wizard.step.what' },
  { helpKey: 'system_wizard.step.built_like' },
  { helpKey: 'system_wizard.step.answers' },
  { helpKey: 'system_wizard.step.special' },
  { helpKey: 'system_wizard.step.review' },
];
// The value of `mode` meaning "built by hand" (otherwise mode holds a build's id).
const HAND = 'hand';
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Everything the new system will record: the standard build's components, the
// answers picked by hand (slot key → component, from the roles list), and
// anything added specially — each once. Each component comes back with `from`
// = 'pattern' (from the standard build), 'answer' or 'added'; where it was
// chosen twice the first source wins, in that order.
export function chosenComponents({ build, picks, roles, custom }) {
  const out = new Map();
  for (const c of build?.components || []) out.set(c.id, { ...c, from: 'pattern' });
  for (const [key, cid] of Object.entries(picks || {})) {
    const member = (roles || []).find(r => r.key === key)?.members.find(x => x.id === cid);
    if (member && !out.has(member.id)) out.set(member.id, { ...member, from: 'answer' });
  }
  for (const c of custom || []) if (!out.has(c.id)) out.set(c.id, { ...c, from: 'added' });
  return [...out.values()];
}

// The questions the chosen system pattern asks that a role answers (v178), each
// with what answers it among the chosen components.
// `can` says whether a component can play a role: it uses the component's own
// roles list when it carries one, and otherwise looks the component up among
// that role's members in the architecture library.
export function slotsToAnswer(pattern, roles, chosen) {
  const can = (c, key) => (c.roles || (roles || []).find(r => r.key === key)?.members.find(m => m.id === c.id)?.roles || []).includes(key);
  return (pattern?.slots || []).filter(s => s.fill === 'role')
    .map(s => ({ ...s, answers: chosen.filter(c => can(c, s.key)) }));
}

// The security solutions the record will imply: a rule whose trigger is among
// the components, or (v178) names the system pattern. Returns one entry per
// solution name with `by` = the reasons (trigger component names, or "its
// pattern, S1"), duplicates removed. A preview only: the server works out the
// real set once the system exists.
export function impliedSolutions(rules, chosen, systemPattern = null) {
  const ids = new Set(chosen.map(c => c.id));
  const out = new Map();
  for (const r of rules || []) {
    const by = r.triggers.filter(t => ids.has(t.id)).map(t => t.name);
    if (systemPattern && (r.pattern_triggers || []).includes(systemPattern)) by.push(`its pattern, ${systemPattern}`);
    if (by.length) out.set(r.pattern_name, [...(out.get(r.pattern_name) || []), ...by]);
  }
  return [...out.entries()].map(([name, by]) => ({ name, by: [...new Set(by)] }));
}

// The wizard. Its state, grouped by the step that fills it:
//   loaded   — lib (the architecture library: roles, rules, builds), depts,
//              users, patterns (the system patterns)
//   step 1   — name, desc, deptId (only used by cross-department roles),
//              ownerId + ownerTouched (whether the person changed the
//              suggested owner), isShared, security (null until answered)
//   step 2   — mode: a build's id, HAND, or undefined (not chosen yet)
//   step 3   — sysPattern: a pattern code, '' (not sure yet) or undefined
//              (not chosen); picks: slot key → component id chosen by hand
//   step 4   — custom (components added by hand), search + results (the
//              component search), showNew (the create-component dialog),
//              status (the state given to everything recorded)
//   step 5   — savePattern, busy, error, createdId (set once the system
//              exists, so a retry after a later failure does not create a
//              second system)
export function SystemCreateWizard() {
  const navigate = useNavigate();
  const { user, hasCapability } = useAuth();
  const canArchitect = hasCapability('architecture.write');
  const isCrossDept = CROSS_DEPT_ROLES.has(user?.role);

  const [lib, setLib]       = useState(null);
  const [depts, setDepts]   = useState([]);
  const [users, setUsers]   = useState([]);
  const [step, setStep]     = useState(0);
  // step 1
  const [name, setName]     = useState('');
  const [desc, setDesc]     = useState('');
  const [deptId, setDeptId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [ownerTouched, setOwnerTouched] = useState(false);
  const [isShared, setIsShared] = useState(false);
  const [security, setSecurity] = useState(null);     // null = not answered
  // step 2
  const [mode, setMode]     = useState(undefined);    // a pattern's id | HAND
  // step 3 / 4
  const [picks, setPicks]   = useState({});           // slot key → component id
  const [patterns, setPatterns] = useState([]);       // the system patterns
  const [sysPattern, setSysPattern] = useState(undefined);   // its code | '' (not sure yet)
  const [custom, setCustom] = useState([]);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [showNew, setShowNew] = useState(false);
  const [status, setStatus] = useState('');
  const [statusReason, setStatusReason] = useState('');   // why, when degraded (v199)
  // step 5
  const [savePattern, setSavePattern] = useState(false);
  const [busy, setBusy]     = useState(false);
  const [error, setError]   = useState('');
  const [createdId, setCreatedId] = useState(null);

  // Load everything the steps choose from. The library is reloaded after a new
  // component is made or a standard build is made in another tab. A failed
  // load leaves an empty list rather than an error (the step just offers less).
  const loadLib = useCallback(() => getArchitecture().then(setLib).catch(() => setLib({ roles: [], rules: [], builds: [] })), []);
  useEffect(() => {
    loadLib();
    getSystemPatterns().then(d => setPatterns(d.patterns || [])).catch(() => setPatterns([]));
    getDepartments().then(d => setDepts(d || [])).catch(() => {});
    getUsers().then(u => setUsers(u || [])).catch(() => {});
  }, [loadLib]);

  // The department the system will belong to: the one chosen, for a
  // cross-department role; otherwise the person's own. Its Information Asset
  // Owner is suggested as the owner, until the person picks someone else.
  const effectiveDeptId = (isCrossDept ? deptId : user?.department_id) || '';
  const deptIao = users.find(u => u.role === 'information_asset_owner' && u.department_id === effectiveDeptId) || null;
  useEffect(() => { if (!ownerTouched) setOwnerId(deptIao?.id || ''); }, [deptIao?.id, ownerTouched]);

  // Derived on every render: the chosen build and pattern objects, every
  // component the system will record, the pattern's questions with their
  // answers, the required ones still blank, and the implied solutions.
  const build = lib?.builds.find(b => b.id === mode) || null;
  const pattern = patterns.find(p => p.code === sysPattern) || null;
  const chosen = useMemo(() => chosenComponents({ build, picks, roles: lib?.roles, custom }), [build, picks, lib, custom]);
  const slots = useMemo(() => slotsToAnswer(pattern, lib?.roles, chosen), [pattern, lib, chosen]);
  const blanks = slots.filter(s => s.required && s.answers.length === 0);
  const implied = useMemo(() => impliedSolutions(lib?.rules, chosen, sysPattern || null), [lib, chosen, sysPattern]);

  // Component search, 300 ms after typing stops, at least 2 characters. Leaves
  // out policies and documents (component type 'information' — they are not
  // parts of a system) and anything already chosen; at most 8 shown.
  useEffect(() => {
    if (search.trim().length < 2) { setResults([]); return; }
    const timer = setTimeout(async () => {
      try {
        const { components } = await searchComponents(search.trim());
        const have = new Set(chosen.map(c => c.id));
        setResults((components || []).filter(c => c.component_type !== 'information' && !have.has(c.id)).slice(0, 8));
      } catch { setResults([]); }
    }, 300);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-search on the text only
  }, [search]);

  // Checked after the hooks (hooks must always run in the same order).
  if (!hasCapability('systems.write')) return <CapabilityGate capability="systems.write" feature="create a system" />;

  // Whether "Next" is allowed on each step: 1 needs a name, a department (if
  // asked) and the security question answered; 2 a build or "by hand"; 3 a
  // pattern or "not sure yet"; 4 a state, when anything is being recorded.
  const stepOk = [
    name.trim() && (!isCrossDept || deptId) && security !== null,
    mode !== undefined,
    sysPattern !== undefined,
    chosen.length === 0 || (status !== '' && (status !== 'degraded' || statusReason.trim() !== '')),
    true,
  ];

  // Create the system and record its components, in this order:
  //   1. POST /systems (skipped on a retry once createdId is set)
  //   2. apply the standard build, with the chosen state
  //   3. link each component not from the build, and set its state
  //   4. optionally save a hand-built system as a new standard build
  // then open the new system's page. These are separate calls, not one
  // transaction: if a later one fails the system exists half-recorded, and the
  // error says so with a link to it.
  async function create() {
    setBusy(true); setError('');
    let id = createdId;
    try {
      if (!id) {
        const made = await createSystem({
          name: name.trim(), description: desc.trim() || undefined, department_id: deptId || undefined,
          owner_user_id: ownerId || undefined, is_shared: isShared, is_security_system: security === true,
          system_pattern: sysPattern || undefined,
        });
        id = made.id; setCreatedId(id);
      }
      // A new system has nothing recorded, so a build cannot overlap it; its pattern
      // came with the build (or was chosen by hand for a build that states none).
      const reason = status === 'degraded' ? statusReason.trim() : undefined;
      if (build) await applySystemBuild(id, build.id, status, { statusReason: reason });
      for (const c of chosen.filter(x => x.from !== 'pattern')) {
        await linkSystemComponent(id, c.id);
        // A component that exists once for the organisation keeps its own state:
        // the API refuses a per-system one (409), which is the right outcome here.
        try { await setSystemComponentStatus(id, c.id, status, reason); }
        catch (err) { if (err.response?.status !== 409) throw err; }
      }
      if (savePattern && !build && chosen.length) {
        const made = await createArchitectureItem('builds', { name: `${name.trim()} standard build` });
        // Accepts the new build either wrapped ({ build }) or bare.
        const buildId = (made.build || made).id;
        for (const c of chosen) await addArchitectureComponent('builds', buildId, 'components', c.id);
      }
      navigate(`/systems/${id}`);
    } catch (err) {
      setError((err.response?.data?.error || 'Something was not saved.')
        + (id ? ' The system itself was created; you can finish it on its own page.' : ''));
      setBusy(false);
    }
  }

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton fallback="/systems" />
        <h1 className={styles.title}>New system <HelpDot k="system_wizard.title" placement="bottom" /></h1>
        <ol className={styles.steps}>
          {STEPS.map((label, i) => (
            <li key={label} className={i === step ? styles.stepOn : i < step ? styles.stepDone : styles.step}
              aria-current={i === step ? 'step' : undefined}>{i + 1}. {label} <HelpDot k={STEP_HELP[i].helpKey} placement="bottom" /></li>
          ))}
        </ol>

        <div className={styles.body}>
          {step === 0 && (<>
            <label className={styles.field}>Name
              <input className={styles.input} value={name} onChange={e => setName(e.target.value)} autoFocus />
            </label>
            <label className={styles.field}>Description
              <textarea className={styles.input} rows={2} value={desc} onChange={e => setDesc(e.target.value)} />
            </label>
            {isCrossDept && (
              <label className={styles.field}>Department that owns it
                <select className={styles.input} value={deptId} onChange={e => setDeptId(e.target.value)}>
                  <option value="">Choose a department…</option>
                  {depts.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
            )}
            <label className={styles.field}>Owner
              <PersonSelect users={users} value={ownerId} suggestedId={deptIao?.id || null}
                onChange={v => { setOwnerTouched(true); setOwnerId(v || ''); }} placeholder="— unassigned —"
                warning={effectiveDeptId && !deptIao ? 'This department has no Information Asset Owner. Assign one in user administration, or pick an owner here.' : null} />
            </label>
            <label className={styles.tick}>
              <input type="checkbox" checked={isShared} onChange={e => setIsShared(e.target.checked)} />
              <span>Shared system<small>Other departments can see it and link their own information assets to it.</small></span>
            </label>
            <div className={styles.field}>Does this system protect other systems?
              <div className={styles.options}>
                <button type="button" className={styles.option} aria-pressed={security === false} onClick={() => setSecurity(false)}>
                  No, it does a job for the business
                  <small>A booking server, a case management system, a billing service.</small>
                </button>
                <button type="button" className={styles.option} aria-pressed={security === true} onClick={() => setSecurity(true)}>
                  Yes, it is a security system
                  <small>CCTV, an anti-virus console, a backup server, a monitoring platform. Other systems will rely on it.</small>
                </button>
              </div>
            </div>
            {security === true && (
              <p className={styles.say}>Recorded as a <b>security system</b>. It is built like any other system, and assessed like
                any other. Security solutions can then rely on its components.</p>
            )}
          </>)}

          {step === 1 && (<>
            <p className={styles.lead}>Start from a standard build if one fits. It records the usual components in one
              step and keeps systems of the same kind alike.</p>
            {lib && lib.builds.length === 0 && <p className={styles.muted}>No standard builds have been made yet.</p>}
            <div className={styles.options}>
              {(lib?.builds || []).map(b => (
                <button type="button" key={b.id} className={styles.option} aria-pressed={mode === b.id}
                  onClick={() => { setMode(b.id); setPicks({}); setSysPattern(b.system_pattern || undefined); }}>
                  <span><PatternChip kind="pattern" iconOnly /> {b.name}</span>
                  <small>{plural(b.components.length, 'component')}{b.notes ? ` · ${b.notes}` : ''}</small>
                </button>
              ))}
            </div>
            <h2 className={styles.sub}>Nothing fits? <HelpDot k="system_wizard.nothing_fits" placement="bottom" /></h2>
            <div className={styles.options}>
              <div className={styles.note}>
                <b>There will be more like this: make a standard build first.</b>{' '}
                {canArchitect
                  ? <>Build it on <Link to="/architecture-patterns" target="_blank" rel="noreferrer">Standard builds</Link> (opens in a new tab), then{' '}
                      <button type="button" className={styles.linkBtn} onClick={loadLib}>reload the standard builds</button> and choose it here.</>
                  : <>Making a standard build needs the architecture permission. Ask an architect, or build this one by hand.</>}
              </div>
              <button type="button" className={styles.option} aria-pressed={mode === HAND} onClick={() => { setMode(HAND); setPicks({}); }}>
                It is a one-off: build it by hand
                <small>Pick each component yourself. You can save it as a standard build at the end.</small>
              </button>
            </div>
          </>)}

          {step === 2 && (<>
            <p className={styles.lead}>Which shape of system is it? Its pattern decides the questions its record must answer.
              {build ? ' The standard build answers most of them.' : ' Building by hand, you answer each one.'}</p>
            {build?.system_pattern && (
              <p className={styles.say}>The standard build <b>{build.name}</b> follows {build.system_pattern}, so this system does
                too. To use another pattern, go back and choose a build that follows it, or build it by hand.</p>
            )}
            <div className={styles.options}>
              {patterns.map(p => (
                <button type="button" key={p.code} className={styles.option} aria-pressed={sysPattern === p.code}
                  disabled={!!build?.system_pattern && p.code !== build.system_pattern}
                  onClick={() => { setSysPattern(p.code); setPicks({}); }}>
                  {p.code} · {p.name}
                  <small>{p.summary}</small>
                </button>
              ))}
              <button type="button" className={styles.option} aria-pressed={sysPattern === ''} disabled={!!build?.system_pattern}
                onClick={() => { setSysPattern(''); setPicks({}); }}>
                Not sure yet
                <small>{security ? 'Fine for a security system: its security solutions describe it.' : 'Nothing is asked, and the system is named in the findings until a pattern is chosen.'}</small>
              </button>
            </div>
            {pattern && (<>
              <div className={styles.slots}>
                {slots.map(sl => {
                  const members = (lib?.roles || []).find(r => r.key === sl.key)?.members || [];
                  return (
                    <div key={sl.key} className={sl.answers.length ? styles.slot : styles.slotEmpty}>
                      <span className={styles.slotGroup}>{sl.label}{sl.required ? '' : ' (optional)'}</span>
                      {sl.answers.length > 0
                        ? <span className={styles.slotValue}>{sl.answers.map(c => c.name).join(', ')}</span>
                        : (
                          <select className={styles.input} value={picks[sl.key] || ''} aria-label={`Answer for ${sl.label}`}
                            onChange={e => setPicks(p => ({ ...p, [sl.key]: e.target.value }))}>
                            <option value="">Nothing recorded — choose one…</option>
                            {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                          </select>
                        )}
                      {picks[sl.key] && sl.answers.length > 0 && (
                        <button type="button" className={styles.linkBtn} onClick={() => setPicks(p => { const n = { ...p }; delete n[sl.key]; return n; })}>Change</button>
                      )}
                    </div>
                  );
                })}
              </div>
              {blanks.length > 0
                ? <p className={styles.warn}>{plural(blanks.length, 'required question')} not answered: {blanks.map(s => s.label).join(', ')}. You can create the
                    system with blanks; it will show as an incomplete record until they are answered.</p>
                : <p className={styles.say}>Every required question is answered.</p>}
              <p className={styles.muted}>The right answer is not listed? Create it in the next step and say what it can answer.</p>
            </>)}
          </>)}

          {step === 3 && (<>
            <p className={styles.lead}>Anything this system has that {build ? 'the standard build does not' : 'is not an answer above'}: special software, a
              device, a team.</p>
            <ul className={styles.list}>
              {chosen.map(c => (
                <li key={c.id}>
                  <span className={styles.type}><TypeBadge type={c.component_type} variant="text" /></span> {c.name}
                  <span className={styles.from}>{c.from === 'pattern' ? 'from the standard build' : c.from === 'answer' ? 'answers a question' : 'added by hand'}</span>
                  {c.from === 'added' && (
                    <button type="button" className={styles.linkBtn} aria-label={`Remove ${c.name}`}
                      onClick={() => setCustom(list => list.filter(x => x.id !== c.id))}>Remove</button>
                  )}
                </li>
              ))}
              {chosen.length === 0 && <li className={styles.muted}>Nothing chosen yet.</li>}
            </ul>
            <div className={styles.searchRow}>
              <input className={styles.input} placeholder="Search components to add (min 2 chars)…" aria-label="Search components to add"
                value={search} onChange={e => setSearch(e.target.value)} />
              <button type="button" className={styles.secondary} onClick={() => setShowNew(true)}>Create a new component…</button>
            </div>
            {results.length > 0 && (
              <ul className={styles.list}>
                {results.map(c => (
                  <li key={c.id}>
                    <span className={styles.type}><TypeBadge type={c.component_type} variant="text" /></span> {c.name}
                    <button type="button" className={styles.linkBtn} aria-label={`Add ${c.name}`}
                      onClick={() => { setCustom(list => [...list, c]); setSearch(''); setResults([]); }}>Add</button>
                  </li>
                ))}
              </ul>
            )}
            {chosen.length > 0 && (
              <label className={styles.field}>State of the {plural(chosen.length, 'component')} being recorded (required)
                <select className={styles.input} value={status} onChange={e => setStatus(e.target.value)}>
                  <option value="">Choose their state…</option>
                  <option value="operational">Operational: in place and working</option>
                  <option value="degraded">Degraded: in place, not working properly</option>
                  <option value="missing">Missing: should be here, not yet in place</option>
                  <option value="unknown">Unknown: nobody has checked</option>
                </select>
                <small>There is no default. A component that exists once for the organisation keeps its own state whatever is chosen here.</small>
              </label>
            )}
            {chosen.length > 0 && status === 'degraded' && (
              <label className={styles.field}>Why are they degraded? (required)
                <textarea className={styles.input} rows={2} maxLength={1000} value={statusReason}
                          onChange={e => setStatusReason(e.target.value)}
                          placeholder="What is wrong, so the people deciding what to do know." />
                <small>Kept with each component on this system and shown wherever it appears degraded.</small>
              </label>
            )}
          </>)}

          {step === 4 && (<>
            <div className={styles.review}>
              <div><b>{name.trim()}</b> {security && <span className={styles.tag}>security system</span>} {isShared && <span className={styles.tag}>shared</span>}</div>
              <div className={styles.muted}>
                {build ? <>Built from <PatternChip kind="pattern" iconOnly /> {build.name}</> : 'Built by hand'}
                {chosen.some(c => c.from !== 'pattern') && `, plus ${plural(chosen.filter(c => c.from !== 'pattern').length, 'component')} added here`}.
                {' '}{plural(chosen.length, 'component')}{status ? `, recorded as ${status}` : ''}.
              </div>
              <div className={styles.muted}>{pattern ? `Follows ${pattern.code} · ${pattern.name}.` : 'No system pattern stated.'}</div>
              <div className={styles.slots}>
                {slots.map(sl => (
                  <div key={sl.key} className={sl.answers.length || !sl.required ? styles.slot : styles.slotEmpty}>
                    <span className={styles.slotGroup}>{sl.label}</span>
                    <span className={styles.slotValue}>{sl.answers.length ? sl.answers.map(c => c.name).join(', ') : 'Nothing recorded'}</span>
                  </div>
                ))}
              </div>
              <h2 className={styles.sub}>What this record implies <HelpDot k="system_wizard.implies" placement="bottom" /></h2>
              {implied.length === 0
                ? <p className={styles.muted}>No security solution is implied: none of these components triggers one.</p>
                : (
                  <ul className={styles.list}>
                    {implied.map(s => <li key={s.name}><PatternChip kind="solution" iconOnly /> {s.name}<span className={styles.from}>implied by {s.by.join(', ')}</span></li>)}
                  </ul>
                )}
              <p className={styles.muted}>Each implied solution brings its control objectives onto the system, in the state its parts are in.</p>
            </div>
            {!build && chosen.length > 0 && canArchitect && (
              <label className={styles.tick}>
                <input type="checkbox" checked={savePattern} onChange={e => setSavePattern(e.target.checked)} />
                <span>Save this as a standard build<small>Named &ldquo;{name.trim()} standard build&rdquo;, for the next system like it. You can rename it afterwards.</small></span>
              </label>
            )}
            {error && <p className={styles.error} role="alert">{error}{createdId && <> <Link to={`/systems/${createdId}`}>Open the system</Link></>}</p>}
          </>)}
        </div>

        <div className={styles.foot}>
          <button type="button" className={styles.secondary} disabled={step === 0 || busy} onClick={() => setStep(s => s - 1)}>Back</button>
          {step < STEPS.length - 1
            ? <button type="button" className={styles.primary} disabled={!stepOk[step]} onClick={() => setStep(s => s + 1)}>Next</button>
            : <button type="button" className={styles.primary} disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create system'}</button>}
        </div>

        {showNew && (
          <ComponentModal componentType="technology" defaultName={search}
            onClose={() => setShowNew(false)}
            onSaved={(c) => { setShowNew(false); setSearch(''); setResults([]); setCustom(list => [...list, c]); loadLib(); }} />
        )}
      </div>
    </Shell>
  );
}
