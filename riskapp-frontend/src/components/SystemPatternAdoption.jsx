// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/SystemPatternAdoption.jsx — the panel on a system's page
// (pages/SystemDetailPage.jsx) for adopting a STANDARD BUILD: a named set of
// components copied onto the system in one step. It opens when a component
// being added belongs to a build, or when someone asks to adopt one.
//
// Exports: PatternAdoptionPanel (the panel) and PatternDiagram (its picture —
// NOT the same thing as components/PatternDiagram.jsx, THE pattern diagram for
// system and solution patterns; nothing imports this one from outside).
// API calls: previewSystemBuild (GET /systems/:id/builds/:buildId/apply — what
// adopting would add, its overlaps and pattern check) and applySystemBuild
// (POST to the same address with the required status, confirm_overlap and
// set_pattern). The API refuses a pattern mismatch (409 pattern_mismatch) and
// a second answer to a once-only question until confirmed (409 build_overlaps).
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { previewSystemBuild, applySystemBuild } from '../api';
import { PatternChip } from './PatternChip';
import { HelpDot } from './HelpDot';
import { componentTypeShort } from '../utils/componentTypes';
import styles from './SystemPatternAdoption.module.css';

// "1 component" / "3 components"; `many` for irregular plurals.
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// (The system profile strip that stood here was retired in v178: a system's
// questions are its pattern's slots, answered in SystemPatternSection.)

// What each component's state is called, in the picture and the list.
// adding = the component the person was adding when this opened;
// on = already recorded; would = adopting would add it.
const STATE_WORD = { adding: 'adding now', on: 'on this system', would: 'would be added' };

// A pattern drawn as what it is: one named set fanning out to its components,
// each marked as on the system, being added, or what adopting would add.
// Props: name — the build's name; components — rows with id, name and state.
// Drawn in SVG: the build's box on the left, one curved line to each component
// on the right, one row per component (`step` px apart).
export function PatternDiagram({ name, components }) {
  const W = 660, top = 26, step = 34;
  const H = top * 2 + step * Math.max(components.length - 1, 0);
  const cy = H / 2;
  // A long name is broken onto two lines at the last space before character 26.
  const label = name.length > 26 ? [name.slice(0, name.lastIndexOf(' ', 26)), name.slice(name.lastIndexOf(' ', 26) + 1)] : [name];
  return (
    <div className={styles.scroll}>
      <svg className={styles.diagram} viewBox={`0 0 ${W} ${Math.max(H, 80)}`} role="img"
        aria-label={`The standard build ${name} and its ${plural(components.length, 'component')}: which are on this system and which adopting it would add`}>
        {components.map((c, i) => {
          const y = top + i * step;
          return <path key={c.id} className={c.state === 'would' ? styles.edgeWould : styles.edge}
            d={`M196 ${cy} C 250 ${cy}, 250 ${y}, 300 ${y}`} />;
        })}
        <text className={styles.eyebrow} x="16" y={cy - 34}>STANDARD BUILD</text>
        <rect className={styles.patternBox} x="16" y={cy - 26} width="180" height="52" rx="8" />
        {label.map((line, i) => (
          <text key={i} className={styles.patternName} x="106" textAnchor="middle"
            y={cy + (label.length === 1 ? 4 : i === 0 ? -3 : 14)}>{line}</text>
        ))}
        {components.map((c, i) => {
          const y = top + i * step;
          return (
            <g key={c.id} className={styles[c.state]}>
              {c.state === 'adding' && <circle className={styles.ring} cx="308" cy={y} r="11.5" />}
              <circle className={styles.node} cx="308" cy={y} r="7" />
              <text className={styles.nodeName} x="326" y={y + 4}>{c.name}</text>
              <text className={styles.nodeState} x={W - 8} y={y + 4} textAnchor="end">{STATE_WORD[c.state]}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// Offered when a component being added belongs to a pattern, or when someone
// asks to adopt one directly. Adopting copies the pattern's components on, in a
// state the person must give — there is no default, because a component that is
// not operational becomes a remediation candidate on the system's risks.
//
// Props: systemId; builds — the standard builds on offer (at least one);
// component — the component being added, or null when adopting directly;
// onAddOnly(component) — add just that component instead; onAdopted(result,
// build) — called with the API's answer after adopting; onClose — Cancel.
// State: the chosen build, the API's preview of it, picture or list view, the
// state to give the new components (no default), whether a second answer to a
// once-only question is confirmed, whether to take the build's pattern for a
// system with none, and busy/error.
export function PatternAdoptionPanel({ systemId, builds, component, onAddOnly, onAdopted, onClose }) {
  const [buildId, setBuildId] = useState(builds[0].id);
  const [preview, setPreview] = useState(null);
  const [view,    setView]    = useState('picture');
  const [status,  setStatus]  = useState('');
  const [statusReason, setStatusReason] = useState('');   // why, when degraded (v199)
  const [confirmed, setConfirmed] = useState(false);
  const [takePattern, setTakePattern] = useState(false);
  const [busy,    setBusy]    = useState(false);
  const [error,   setError]   = useState('');
  const build = builds.find(b => b.id === buildId) || builds[0];

  // Ask the API what this build would do whenever the chosen build changes.
  // Earlier confirmations are cleared: they were about a different build.
  // `live` drops an answer that arrives after the choice has moved on.
  useEffect(() => {
    let live = true;
    setPreview(null); setError(''); setConfirmed(false); setTakePattern(false);
    previewSystemBuild(systemId, build.id)
      .then(p => { if (live) setPreview(p); })
      .catch(err => { if (live) setError(err?.response?.data?.error || 'Could not work out what this standard build would add.'); });
    return () => { live = false; };
  }, [systemId, build.id]);

  // Derived from the preview (field names are the API's):
  //   rows      the build's components, each given its STATE_WORD key
  //   adding    how many it would add
  //   cand      how many components and risks would gain remediation work if
  //             the new components are not operational
  //   overlaps  once-only questions it would answer a second time
  //   pattern   the build's pattern against the system's: state is 'mismatch'
  //             (adopting is refused), 'offer' (system has none; may take the
  //             build's), 'build_none' (build states none), or a match
  const rows = (preview?.components || []).map(c => ({
    ...c, state: c.already ? 'on' : component && c.id === component.id ? 'adding' : 'would',
  }));
  const adding = preview?.adding ?? 0;
  const cand = preview?.candidates_if_not_operational;
  const overlaps = preview?.overlaps || [];
  const needsConfirm = overlaps.length > 0 && !confirmed;
  const pattern = preview?.pattern;
  const mismatch = pattern?.state === 'mismatch';

  // Adopt the build. confirm_overlap is only sent when there are overlaps and
  // the person ticked the box; set_pattern only when the pattern was offered
  // and accepted.
  async function adopt() {
    setBusy(true); setError('');
    try {
      onAdopted(await applySystemBuild(systemId, build.id, status, {
        confirmOverlap: overlaps.length > 0 && confirmed,
        setPattern: pattern?.state === 'offer' && takePattern,
        statusReason: status === 'degraded' ? statusReason.trim() : undefined,
      }), build);
    } catch (err) {
      const d = err?.response?.data;
      // Declining the offered pattern can change which questions count once;
      // the API then names the overlaps, and they are confirmed here like any other.
      if (d?.code === 'build_overlaps') { setPreview(p => ({ ...p, overlaps: d.overlaps })); setConfirmed(false); }
      setError(d?.error || 'The standard build was not adopted.');
    }
    finally { setBusy(false); }
  }

  return (
    <section className={styles.panel} aria-label={`Adopt the standard build ${build.name}`}>
      <div className={styles.panelHead}>
        <div className={styles.row}>
          <PatternChip kind="pattern" />
          {builds.length === 1
            ? <b>{build.name}</b>
            : (
              <select className={styles.select} value={build.id} aria-label="Which standard build"
                onChange={e => setBuildId(e.target.value)}>
                {builds.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
          <HelpDot k="pattern_adoption.title" placement="bottom" />
        </div>
        <div className={styles.seg} role="group" aria-label="View of the standard build">
          <button type="button" aria-pressed={view === 'picture'} onClick={() => setView('picture')}>Picture</button>
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>List</button>
        </div>
      </div>

      <p className={styles.lead}>
        {component
          ? <><b>{component.name}</b> is part of {builds.length === 1 ? 'a standard build' : `${builds.length} standard builds`}. Adopting a standard build records its whole set of components on this system in one step.</>
          : <>Adopting this standard build records its whole set of components on this system in one step.</>}
        {' '}It is a copy: changing the standard build later does not change this system.{' '}
        <Link to="/architecture-patterns">About standard builds</Link>
      </p>

      {error && <p className={styles.error} role="alert">{error}</p>}
      {!preview && !error && <p className={styles.muted}>Working out what it would add…</p>}

      {preview && view === 'picture' && (
        <figure className={styles.figure}>
          <PatternDiagram name={build.name} components={rows} />
          <figcaption className={styles.legend}>
            <span><i className={styles.swOn} />on this system</span>
            {component && <span><i className={styles.swAdding} />adding now</span>}
            <span><i className={styles.swWould} />adopting the standard build would add it</span>
          </figcaption>
        </figure>
      )}
      {preview && view === 'list' && (
        <table className={styles.table}>
          <thead><tr>
            <th>Component <HelpDot k="col.component" placement="bottom" /></th>
            <th>Type <HelpDot k="pattern_adoption.col.type" placement="bottom" /></th>
            <th>On this system <HelpDot k="pattern_adoption.col.on_system" placement="bottom" /></th>
          </tr></thead>
          <tbody>
            {rows.map(c => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td className={styles.muted}>{componentTypeShort(c.component_type)}</td>
                <td><span className={`${styles.state} ${styles[c.state]}`}>{STATE_WORD[c.state]}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {preview && adding === 0 && (
        <p className={styles.muted}>Every component of this standard build is already recorded on this system. There is nothing to adopt.</p>
      )}
      {preview && adding > 0 && (
        <label className={styles.field}>
          <span>State of the {plural(adding, 'component')} being added (required)</span>
          <select className={styles.select} value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">Choose their state…</option>
            <option value="operational">Operational: in place and working</option>
            <option value="degraded">Degraded: in place, not working properly</option>
            <option value="missing">Missing: should be here, not yet in place</option>
            <option value="unknown">Unknown: nobody has checked</option>
          </select>
          {status === 'degraded' && (
            <textarea className={styles.select} rows={2} maxLength={1000} value={statusReason}
                      aria-label="Why they are degraded (required)"
                      placeholder="Why are they degraded? (required) What is wrong, so the people deciding what to do know."
                      onChange={e => setStatusReason(e.target.value)} />
          )}
          {cand && cand.pairs > 0 && (
            <span className={status && status !== 'operational' ? styles.warn : styles.hint}>
              Recorded as anything but operational, {plural(cand.components, 'of them becomes', 'of them become')} remediation
              work on {plural(cand.risks, 'risk')} for this system.
            </span>
          )}
        </label>
      )}

      {mismatch && (
        <div className={styles.mismatch} role="alert">
          <p>
            <b>This standard build follows {pattern.build.code} {pattern.build.name}; this system follows
            {' '}{pattern.system.code} {pattern.system.name}.</b>
            <HelpDot k="pattern_adoption.mismatch" placement="bottom" />
          </p>
          <p className={styles.muted}>
            One of them is wrong. Change the system&apos;s pattern, or choose a build that follows {pattern.system.code}, before adopting it.
          </p>
        </div>
      )}
      {preview && adding > 0 && pattern?.state === 'offer' && (
        <label className={styles.check}>
          <input type="checkbox" checked={takePattern} onChange={e => setTakePattern(e.target.checked)} />
          {' '}This system states no pattern. Set it to {pattern.build.code} {pattern.build.name}, the pattern this standard build follows
          <HelpDot k="pattern_adoption.offer" placement="bottom" />
        </label>
      )}
      {preview && adding > 0 && pattern?.state === 'build_none' && (
        <p className={styles.warn}>
          This standard build states no pattern. It can still be adopted, but nothing checks that it suits this system.
          {' '}<Link to="/architecture-patterns">Say which pattern it follows</Link>
        </p>
      )}

      {preview && adding > 0 && !mismatch && overlaps.length > 0 && (
        <div className={styles.overlap} role="alert">
          <p>
            <b>This system already answers {overlaps.length === 1 ? 'a question' : 'questions'} this standard build answers again.</b>
            <HelpDot k="pattern_adoption.overlap" placement="bottom" />
          </p>
          <ul>
            {overlaps.map(o => (
              <li key={o.slot}>
                <b>{o.label}:</b> {o.recorded.map(c => c.name).join(', ')} is recorded;
                {' '}adopting would add {o.adding.map(c => c.name).join(', ')}.
              </li>
            ))}
          </ul>
          <p className={styles.muted}>
            A system usually has one. A second changes which security solutions it needs, and often means the
            record is really two systems: consider recording the second part as a system of its own.
          </p>
          <label className={styles.check}>
            <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
            {' '}This system really has both
          </label>
        </div>
      )}

      <div className={styles.row}>
        {component && <button type="button" className={styles.secondary} onClick={() => onAddOnly(component)}>Add {component.name} only</button>}
        {adding > 0 && !mismatch && (
          <button type="button" className={styles.primary} disabled={!status || (status === 'degraded' && !statusReason.trim()) || needsConfirm || busy} onClick={adopt}
            title={!status ? 'Choose the state of the components first' : needsConfirm ? 'Confirm the second answer first' : undefined}>
            {busy ? 'Adopting…' : `Adopt the standard build (adds ${plural(adding, 'component')})`}
          </button>
        )}
        <button type="button" className={styles.linkBtn} onClick={onClose}>Cancel</button>
      </div>
    </section>
  );
}
