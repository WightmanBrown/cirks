// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/SolutionPartForm.jsx — the "Add a part…" form under a security
// solution: pick a component, say where it must be (on the protected system,
// on a security system, or once for the organisation) and add it.
// Used by DeliveryPatternsSection (on an objective's page) and
// pages/SecuritySolutionDetailPage.jsx. The caller saves the part (`onAdd`);
// this file calls the API only to read where a component is recorded
// (getComponentRecordedOn → GET /controls/solutions/recorded-on?component_id=)
// and to state a component's scope when it has none (updateComponent →
// PATCH /components/:id { instantiation }).
import { useEffect, useMemo, useState } from 'react';
import { getComponentRecordedOn, updateComponent } from '../api';
import { COMPONENT_TYPE_LABEL } from '../utils/componentTypes';
import { partLocationsFor } from '../utils/deliveryPatterns';
import styles from './DeliveryPatternsSection.module.css';

// Adding a part: the component's scope decides where it can be (v137), and a
// part on a security system can only go where the component is recorded — its
// state is read from that record (v145).
//
// Props:
//   pattern (p)    — the security solution: needs name, and objectives for the
//                    "changes it for all N objectives" wording
//   components     — the component library to choose from
//   sharedWarning  — non-empty when the solution delivers other objectives too;
//                    shown on the button so the reader knows the change spreads
//   confirmShared(question) — returns false to cancel the add (a confirm box)
//   onScopeStated  — awaited after the component's scope is saved, to reload
//                    the library so the new scope shows
//   run(fn)        — the caller's wrapper that runs a save with its busy and
//                    error handling; setError — the caller's error line
//   onAdd(body)    — saves { component_id, location, service_system_id }
export function SolutionPartForm({ pattern: p, components, sharedWarning = '', confirmShared = () => true, onScopeStated, run, setError, onAdd }) {
  const [componentId, setComponentId] = useState('');
  const [location, setLocation] = useState('');      // 'on_system' | 'service' | 'organisation' (utils/deliveryPatterns.js)
  const [serviceId, setServiceId] = useState('');    // the security system, when location is 'service'
  const [recordedOn, setRecordedOn] = useState(null); // security systems the component is recorded on; null = not looked up
  const [elsewhere, setElsewhere] = useState([]);    // other systems it is recorded on, which are not security systems
  // The library grouped by type, then by name, for the drop-down.
  const sorted = useMemo(() => [...(components || [])].sort((a, b) =>
    a.component_type.localeCompare(b.component_type) || a.name.localeCompare(b.name)), [components]);
  const comp = sorted.find(c => c.id === componentId) || null;
  // The places this component may be. null means its scope (once for the
  // organisation or once per system) is not stated yet, so the form asks it.
  const allowed = comp ? partLocationsFor(comp) : null;

  // One allowed place (a per-system component): it is chosen, not asked.
  useEffect(() => {
    setServiceId(''); setRecordedOn(null);
    setLocation(allowed?.length === 1 ? allowed[0].value : '');
  }, [componentId, comp?.instantiation]); // eslint-disable-line react-hooks/exhaustive-deps -- reset per component

  // Placing it on a security system: look up which systems it is recorded on.
  // If exactly one is a security system, choose it.
  useEffect(() => {
    if (location !== 'service' || !componentId) return;
    let live = true;
    getComponentRecordedOn(componentId).then(all => {
      if (!live) return;
      // v155: a part can be placed only on a system recorded as a security
      // system. Where it is recorded on other systems, say so rather than list them.
      const list = all.filter(s => s.is_security_system);
      setElsewhere(all.filter(s => !s.is_security_system));
      setRecordedOn(list);
      if (list.length === 1) setServiceId(list[0].id);
    }).catch(() => live && setRecordedOn([]));
    return () => { live = false; };
  }, [location, componentId]);

  // Answer the scope question for the chosen component, then let the caller
  // reload the library; the effect above then offers the places allowed.
  const stateScope = async (instantiation) => {
    setError('');
    try { await updateComponent(componentId, { instantiation }); await onScopeStated(); }
    catch (err) { setError(err?.response?.data?.error || 'The scope was not saved.'); }
  };

  // Can be added once a component and a place are chosen, and, on a security
  // system, which one.
  const ready = componentId && location && (location !== 'service' || serviceId);
  return (
    <form className={styles.partForm} onSubmit={(e) => {
      e.preventDefault();
      if (!confirmShared(`Add "${comp?.name}" to "${p.name}"?`)) return;
      run(async () => {
        const r = await onAdd({ component_id: componentId, location, service_system_id: serviceId || undefined });
        setComponentId('');
        return r;
      });
    }}>
      <select value={componentId} onChange={e => setComponentId(e.target.value)} aria-label={`Part to add to ${p.name}`}>
        <option value="">Add a part…</option>
        {sorted.map(c => <option key={c.id} value={c.id}>{COMPONENT_TYPE_LABEL[c.component_type]}: {c.name}</option>)}
      </select>

      {comp && !allowed && (
        <div className={styles.scopeAsk}>
          <span>Does <b>{comp.name}</b> exist once for the organisation, or once per system? That decides where it can be.</span>
          <button type="button" className={styles.secondary} onClick={() => stateScope('organisational')}>Once for the organisation</button>
          <button type="button" className={styles.secondary} onClick={() => stateScope('per_system')}>Once per system</button>
        </div>
      )}

      {comp && allowed?.length === 1 && (
        <span className={styles.where} title={allowed[0].hint}>
          {allowed[0].label} — {comp.name} exists once per system
        </span>
      )}

      {comp && allowed?.length > 1 && (
        <select value={location} onChange={e => setLocation(e.target.value)} aria-label="Where the part must be">
          <option value="">Where must it be?</option>
          {allowed.map(l => <option key={l.value} value={l.value} title={l.hint}>{l.label}</option>)}
        </select>
      )}

      {location === 'service' && recordedOn && recordedOn.length > 0 && (
        <select value={serviceId} onChange={e => setServiceId(e.target.value)} aria-label="Security system">
          {recordedOn.length > 1 && <option value="">Which security system?</option>}
          {recordedOn.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}
      {location === 'service' && recordedOn && recordedOn.length === 0 && (
        <span className={styles.warn}>
          {elsewhere.length > 0
            ? `${comp?.name} is recorded on ${elsewhere.map(s => s.name).join(', ')}, which ${elsewhere.length === 1 ? 'is' : 'are'} not recorded as a security system. Tick "Security system" on that system's Details tab, then add it here.`
            : `${comp?.name} is not recorded on any system yet. Record it on the security system that runs it, then add it here.`}
        </span>
      )}

      <button className={styles.primary} type="submit" disabled={!ready}
        title={sharedWarning || undefined}>
        {sharedWarning ? `Add part — changes it for all ${(p.objectives || []).length} objectives` : 'Add part'}
      </button>
    </form>
  );
}
