#!/usr/bin/env node
'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The Misty Isles security architecture (v148, docs/system-security-view.md
// step 2): the MIG Security Architecture Standard, the roles its components can
// answer (v178; the six membership groups until then), the rules that follow
// from what a system is built on, a few builds, each system's pattern and its
// answers. Applied through the real API as the CISO, so
// it is audited like any other change, and idempotent: run it again and it adds
// only what is missing.
//
//   node db/dataset/misty-isles/architecture.js --base http://localhost:3000/api/v1 [--dry-run]
//
// Run after build/import (a fresh instance) or on an existing one — it is the
// one source for both. Answers come from the hosting class each system already
// has in build.js, or from what it already records. Where neither says, the
// answer is LEFT BLANK on purpose: the finding then shows "Nothing recorded for
// Operating system" on that system, which is the honest state and part of what
// the training data should teach (docs/system-security-view.md §8, dragon 3).
//
// Who runs it: install.js step 3, with CIRKS_PASSWORD set to the administrator's
// chosen password (every Misty Isles account has it during the build). Reads and
// writes only through the API at --base (default http://localhost:3000/api/v1);
// no database connection. Flags: --base, --as <email> (default ciso@mig.local),
// --dry-run (prints the writes, sends only GETs).
//
// Order inside main(): components → their roles → rules and builds → each
// system's answers and solution choices → each system's pattern and slots →
// recording the objectives the architecture now implies, with derived status.
// It stops (exit 1) at the first API error; what it did before is kept, and a
// re-run continues from there.

const args = process.argv.slice(2);
// The value after a flag (undefined if the flag is the last argument).
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const BASE = opt('--base', process.env.CIRKS_API_URL || 'http://localhost:3000/api/v1');
const DRY = args.includes('--dry-run');
const AS = opt('--as', 'ciso@mig.local');
// No default: install.js passes the administrator's chosen password. A published
// default would be a known password on every training instance.
// CIRKS_PASSWORD: the password of the --as account (default ciso@mig.local).
const PASSWORD = process.env.CIRKS_PASSWORD;
if (!PASSWORD) { console.error('Set CIRKS_PASSWORD to the password of the account this signs in as (--as).'); process.exit(1); }

// ── The story ───────────────────────────────────────────────────────────────────
const STANDARD = {
  name: 'MIG Security Architecture Standard',
  description: 'What every MIG system must record about itself, and the security solutions that follow from how it is built. Source of the Systems architecture template and the Security pattern triggers.',
};

// New library components: [name, type, description]. All exist once for the
// organisation — a system RECORDS that it is on MIGNet, it does not hold a copy.
const NEW_COMPONENTS = [
  ['MIGNet (internal)', 'technology', 'Connected to the internal MIG network.'],
  ['MIGNet (DMZ)', 'technology', 'Connected to the MIG demilitarised zone, reachable from outside.'],
  ['Azure cloud network', 'technology', 'Connected to MIG’s Azure virtual network.'],
  ['External internet', 'technology', 'Reached over the public internet (SaaS, remote users).'],
  ['Power station OT network', 'technology', 'The isolated operational network at the power station.'],
  ['Water works OT network', 'technology', 'The isolated operational network at Wellhead Road water treatment works.'],
  ['Airport and harbour OT network', 'technology', 'The operational network shared by the airport and the harbour.'],
  ['Microsoft Azure UK South', 'facility', 'MIG’s Azure subscription, UK South region.'],
  ['Joined to MIG Active Directory', 'technology', 'Users and administrators sign in with their MIG Active Directory account.'],
  ['Entra ID sign-in', 'technology', 'Users sign in with their MIG Entra ID (Microsoft 365) account.'],
  ['Local accounts only', 'technology', 'Accounts exist only on the system itself; no central sign-in.'],
  ['Supplier-managed sign-in', 'technology', 'Accounts are held and managed in the supplier’s service.'],
  ['Supplier support team', 'people', 'The supplier’s own support staff operate the service.'],
  ['PAN-OS', 'technology', 'The PaloAlto firewall operating system, on the 850-22 and its gateways.'],
  ['Members of the public', 'people', 'Citizens using a public-facing service.'],
];

// The six questions (owner, 2026-10-01), each with the components that can
// answer it. Since v178 that is a ROLE on each component (its slot); the groups
// themselves are gone. "Supplier-hosted (SaaS)" and "Supplier-managed (SaaS)"
// were answers made up to clear questions that did not apply: a supplier-run
// service is not asked them, and Provided by the supplier is triggered by its
// pattern (v178).
const GROUPS = [
  { name: 'Connectivity', slot: 'network', members: ['MIGNet (internal)', 'MIGNet (DMZ)', 'Azure cloud network', 'External internet',
      'Power station OT network', 'Water works OT network', 'Airport and harbour OT network',
      'MIG CCTV Network', '3G remote access solution'] },   // the owner's (CIRKS-dev 2026-10-09), as the next three
  { name: 'Hosting', slot: 'hosting', members: ['Bank Street server room', 'The Castle server room', 'Shark Point Server Room', 'Castle Vaults DR room',
      "Crow's Nest Disaster Management Centre", 'MIG Official Premises', 'Mobile locations', 'MS O365 UK South', 'Super Bill SaaS cloud',
      'Dr Max Windshear Airport ATC tower', 'Dr Max Windshear Airport Fuel Bunker', 'Wellhead Road, Water Treatment Works',
      'Microsoft Azure UK South', 'Raspberry Pi 5',   // the Pi is the hardware the Risk Management System runs on
      'Kirksville Tourist Information Office', 'Spok Village Bus Station'] },   // the kiosks' sites (owner, CIRKS-dev 2026-11-17)
  { name: 'Operating system', slot: 'operating_system', members: ['Windows Server 2016', 'Windows Server 2025', 'Windows 11', 'Windows 10', 'Windows 7',
      'Ubuntu Server 24.04 LTS', 'Debian 12', 'AlmaLinux 9', 'Cisco IOS XE V26 26.1.1', 'PAN-OS',
      'HIKVision Embedded Linux / Firmware'] },
  { name: 'Authentication service', slot: 'sign_in', members: ['Joined to MIG Active Directory', 'Entra ID sign-in', 'Local accounts only', 'Supplier-managed sign-in',
      'HIK Vision Control Desk'] },
  { name: 'Support team', slot: 'support_team', members: ['IT Administrators', 'Agency IT contractors', 'Power station operations team',
      'Water plant operations team', 'InfoSec Team', 'Supplier support team'] },
  { name: 'User group', slot: 'users', members: ['All desktop users', 'HR Team', 'Treasury Team', 'Healthcare Medical Team', 'Education Team',
      'Science Team', 'AG Chambers', 'Clerk of Court', 'Prison Service Team', 'Internal revenue team', 'Coast Guard', 'Police Force',
      'Fire and Rescue', 'Ambulance Service', 'Port Authority Team', 'ATC team', 'AirOperations Team', 'AirOperations Fuelling Team',
      'AirOperations Engineering', 'Pharmacists', 'MIG Utilities billing team', 'Power station operations team',
      'Water plant operations team', 'Expert People Group', 'InfoSec Team', 'IT Administrators', 'Utilities Team',
      'Members of the public'] },
];

// Rules: solution → triggers (any one).
const OS_HOSTS = ['Windows Server 2016', 'Windows Server 2025', 'Windows 11', 'Windows 10', 'Ubuntu Server 24.04 LTS', 'AlmaLinux 9'];
const OT_NETS = ['Power station OT network', 'Water works OT network', 'Airport and harbour OT network'];
// [solution name, trigger component names, document the rule cites (default
// the standard), system patterns that also trigger it (v178)].
const RULES = [
  // Windows 7 is deliberately absent: CrowdStrike does not support it (story §6.2).
  ['CrowdStrike EDR', OS_HOSTS],
  // Containment is not on the OS rule: on an Azure server it would ask for a
  // Falcon agent that Defender replaces. A threat that calls for it gets a choice.
  ['Wazuh agent (OT)', OT_NETS],
  // Network isolation delivers Zoning and segregation (CS-04), not Containment and
  // recovery: its effect on an incident is secondary (owner, 2026-10-28/29).
  ['Network isolation', OT_NETS],
  ['Syslog to Wazuh (network appliances)', ['Cisco IOS XE V26 26.1.1', 'PAN-OS']],
  ['Configuration backup (network appliances)', ['Cisco IOS XE V26 26.1.1']],
  // Backup belongs to the host's operating system, not the room: a network
  // appliance in Bank Street has its configuration backed up, not Veeam.
  ['Veeam backup', OS_HOSTS],
  ['Microsoft Defender for Servers (Azure)', ['Microsoft Azure UK South']],
  ['Azure Backup', ['Microsoft Azure UK South']],
  ['TLS', ['MIGNet (internal)', 'MIGNet (DMZ)', 'Azure cloud network']],
  ['NIDS (Palo Alto ATP)', ['MIGNet (internal)', 'MIGNet (DMZ)']],
  ['Perimeter firewall and segmentation', ['MIGNet (internal)', 'MIGNet (DMZ)']],
  ['Active Directory (on-premises)', ['Joined to MIG Active Directory']],
  ['Entra ID (cloud)', ['Entra ID sign-in']],
  ['Remote-access VPN', ['Mobile locations']],
  // v178: triggered by the system pattern, not a stand-in component.
  ['Provided by the supplier', [], null, ['S2']],
  // CIRKS-test, 2026-10-23: cites the Acceptable Use Policy, not the standard.
  ['AI agent monitoring', ['Crowdstrike Falcon Agent'], 'Acceptable Use Policy'],
];

// Standard builds: [build name, components a system built from it records].
const BUILDS = [
  ['MIG Windows server (on premises)', ['Windows Server 2025', 'MIGNet (internal)', 'Joined to MIG Active Directory', 'IT Administrators',
    'Crowdstrike Falcon Agent', 'Veeam Backup', 'TLS 1.2+ configuration']],
  ['MIG Linux server (on premises)', ['Ubuntu Server 24.04 LTS', 'MIGNet (internal)', 'Joined to MIG Active Directory', 'IT Administrators',
    'Crowdstrike Falcon Agent', 'Veeam Backup', 'TLS 1.2+ configuration']],
  ['MIG Azure server', ['Azure cloud network', 'Microsoft Azure UK South', 'Entra ID sign-in', 'Microsoft Defender for Servers',
    'Azure Backup', 'TLS 1.2+ configuration']],
  // No operating system: a supplier-run service is not asked one (v177).
  ['Supplier SaaS', ['External internet', 'Supplier-managed sign-in', 'Supplier support team']],
  // The owner's (CIRKS-dev 2026-10-09).
  ['MIG CCTV Pattern', ['MIG CCTV system', 'MIG CCTV Network', 'HIKVision Embedded Linux / Firmware', 'HIK Vision Control Desk',
    'MIG Security Control Room', 'The Castle server room', 'IT Administrators', 'Police Force']],
  ['Information Point', ['AlmaLinux 9', 'MIGNet (internal)']],
];

// The hosting class of every system (build.js §2), which most answers follow.
const CLASS = require('./hostingClasses');
const { systemPatternFor, PLAYBOOKS_DOCUMENT } = require('./system-patterns');
const MICROSOFT_SAAS = new Set(['MIG Document Management', 'MIG Telephony and Messaging', 'MIG Video Conferencing',
  'Information Security Management System', 'Microsoft Defender for Cloud']);
const OT_NET = { 'Power Distribution': 'Power station OT network', 'Power Generation': 'Power station OT network',
  'Water Distribution': 'Water works OT network' };

// Answers the hosting class does not give (owner, 2026-10-02: "fill in most of
// them, and deliberately leave two or three blank as teaching examples").
// Each applies only to a group the system has not answered.
const FILL = {
  'Aircraft fuelling': ['Debian 12'],
  'Approach radar': ['Debian 12'],
  'Power Distribution': ['Debian 12'],
  'Criminal Records and Firearms Licensing System': ['Windows Server 2016'],
  'Electoral Roll': ['Windows Server 2025', 'IT Administrators', 'Members of the public'],
  'GIS Land Register': ['Ubuntu Server 24.04 LTS', 'IT Administrators', 'Utilities Team'],
  'Network Intrusion Detection System': ['PAN-OS'],
  'MIG Remote Access VPN': ['PAN-OS'],
  'Information Security Playbooks': ['InfoSec Team'],                       // printed: a document record (v177)
  'Student Desktop': ['Windows 11', 'MIG Official Premises', 'IT Administrators', 'Education Team'],
  'Pupil/student records system': ['Bank Street server room'],
  'Tax Records System': ['Bank Street server room'],
  'Maritime and Aviation Radio Communications System': ['Dr Max Windshear Airport ATC tower', 'IT Administrators',
    'ATC team', 'Coast Guard', 'Port Authority Team'],
  'Information Security Management System': ['Supplier support team', 'InfoSec Team'],
  'MIG Telephony and Messaging': ['Supplier support team'],
  'MIG Corporate Email': ['IT Administrators'],
  'MIG Desktop (remote)': ['IT Administrators'],
  'MIG File storage': ['IT Administrators'],
  'Flight operations system': ['AirOperations Team'],
  'HR System': ['HR Team'],
  'IT Support Ticketing System': ['All desktop users'],
  'Support Knowledge base': ['All desktop users'],
  'Schools facilities management': ['Education Team'],
  'Tourist Information Points – kiosks': ['Local accounts only'],   // the owner's record, CIRKS-dev 2026-11-17
};
// Left blank on purpose — what an unfinished record looks like:
//   Driver and Vehicle Licensing System — operating system, hosting, support team, user group;
//   Maritime and Aviation Radio Communications System — operating system.

// An Azure server records a Windows or Linux OS, so the CrowdStrike and Veeam
// rules apply to it as well as Defender and Azure Backup. The architecture's
// answer is a choice, recorded once per solution (it settles every objective
// the solution delivers).
const CHOICES = {
  'Electoral Roll': ['Microsoft Defender for Servers (Azure)', 'Azure Backup'],
  'GIS Land Register': ['Microsoft Defender for Servers (Azure)', 'Azure Backup'],
};
const CHOICE_NOTE = 'Azure-hosted servers use Defender for Servers and Azure Backup, not CrowdStrike and Veeam (MIG Security Architecture Standard).';

// A system's answers: [group, component]. Only what the story says.
// Inputs: the system's name, its hosting class, and records.contracted (true
// when a contracted-out supplier relationship is live on it). Output: the
// component names that answer its questions according to its class. FILL adds
// the answers the class cannot give.
function answersFor(sys, cls, records) {
  const out = [];
  const add = (c) => out.push(c);
  // The playbooks are printed (v177, a document record): no network, no sign-in.
  if (systemPatternFor(sys)?.system_pattern === 'S6') return out;
  // Connectivity
  if (cls === 'IT' || cls === 'INF') add(sys === 'MIG Remote Access VPN' ? 'MIGNet (DMZ)' : sys === 'MIG Desktop (remote)' ? 'External internet' : 'MIGNet (internal)');
  if (cls === 'AZ' || sys === 'Microsoft Defender for Cloud') add('Azure cloud network');
  if (cls === 'SAAS' && sys !== 'Microsoft Defender for Cloud') add('External internet');
  if (cls === 'OT') add(OT_NET[sys] || 'Airport and harbour OT network');
  // Hosting — from the class. A supplier-run service is not asked where it runs
  // or its operating system (v177/v178).
  if (cls === 'AZ') add('Microsoft Azure UK South');
  // Authentication service
  if (cls === 'IT' || cls === 'INF') add('Joined to MIG Active Directory');
  if (cls === 'AZ' || (cls === 'SAAS' && MICROSOFT_SAAS.has(sys))) add('Entra ID sign-in');
  if (cls === 'SAAS' && !MICROSOFT_SAAS.has(sys)) add('Supplier-managed sign-in');
  if (cls === 'OT') add('Local accounts only');
  // Support team — the supplier runs a SaaS, or contracted-out OT.
  if ((cls === 'SAAS' && !MICROSOFT_SAAS.has(sys)) || records.contracted) add('Supplier support team');
  return out;
}

// ── Plumbing ────────────────────────────────────────────────────────────────────
// Headers for every API call (content type and the bearer token), set by signIn().
let H;
// Sign in, and sign in again when the 15-minute access token runs out: on a slow
// machine (the CI runner) a step can outlast it (2026-11-17, step 3 failed with
// "401 Access token expired" partway through).
// Fills H, the headers every api() call sends. Throws "could not sign in as …"
// when the password is wrong, the account is locked or held, or two-factor
// sign-in is required (the response then has no access_token).
async function signIn() {
  const login = await (await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: AS, password: PASSWORD }) })).json();
  if (!login.access_token) throw new Error(`could not sign in as ${AS}`);
  H = { 'content-type': 'application/json', authorization: `Bearer ${login.access_token}` };
}
// One API call as the signed-in account: returns the parsed JSON body ({} when
// empty). In --dry-run only GETs are sent; a write is printed and returns {}.
// A 401 signs in again and retries once. A 409 (conflict, "already exists") is
// treated as success so a re-run is harmless; NOTE that this also hides a 409
// that is a real refusal (e.g. status_follows_solution), whose body is then
// returned as if the call had worked. Any other non-2xx throws
// "<METHOD> <path> → <status> <error>", which stops the script (exit 1) and so
// the install step. A non-JSON body (an HTML error page from a proxy) throws a
// JSON SyntaxError instead.
async function api(method, path, body, retried = false) {
  if (DRY && method !== 'GET') { console.log(`  [dry] ${method} ${path} ${body ? JSON.stringify(body) : ''}`); return {}; }
  const r = await fetch(`${BASE}${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && !retried) { await signIn(); return api(method, path, body, true); }
  const t = await r.text();
  const data = t ? JSON.parse(t) : {};
  if (!r.ok && r.status !== 409) throw new Error(`${method} ${path} → ${r.status} ${data.error || t}`);
  return data;
}

async function main() {
  await signIn();

  // Components. index: name → component, re-read after creating, since the
  // new ones' ids are needed below. id(name) throws for an unknown name (except
  // in --dry-run, where nothing was created).
  const all = async () => (await api('GET', '/components?all=1')).components;
  let comps = await all();
  const byName = () => new Map(comps.map((c) => [c.name, c]));
  let index = byName();
  let created = 0;
  if (!index.has(STANDARD.name)) {
    await api('POST', '/components', { component_type: 'information', name: STANDARD.name, description: STANDARD.description,
      status: 'operational', document_kind: 'standard', document_version: '1.0',
      document_approved_on: new Date().toISOString().slice(0, 10),
      document_next_review: new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10) });
    created++;
  }
  for (const [name, type, description] of NEW_COMPONENTS) {
    if (index.has(name)) continue;
    await api('POST', '/components', { component_type: type, name, description, status: 'operational' });
    created++;
  }
  comps = DRY ? comps : await all();
  index = byName();
  for (const name of [STANDARD.name, ...NEW_COMPONENTS.map(([n]) => n)]) {
    const c = index.get(name);
    if (c && !c.instantiation) await api('PATCH', `/components/${c.id}`, { instantiation: 'organisational' });
  }
  const id = (name) => {
    const c = index.get(name);
    if (!c && !DRY) throw new Error(`component "${name}" is not in the library`);
    return c?.id;
  };
  console.log(`components: ${created} created`);

  // Library
  const lib = await api('GET', '/architecture');
  const std = id(STANDARD.name);
  // Each component's roles (v178): every question it answers.
  // component name → the slots it can answer, from GROUPS. confirm_gaps: true
  // accepts a role change even if it would leave a system with a gap: this
  // script is about to answer those questions itself.
  const rolesOf = new Map();
  for (const g of GROUPS) for (const m of g.members) rolesOf.set(m, [...(rolesOf.get(m) || []), g.slot]);
  for (const [name, roles] of rolesOf) {
    const c = index.get(name);
    if (!c) throw new Error(`"${name}" is not in the library`);
    const want = [...new Set(roles)].sort();
    if (JSON.stringify([...(c.roles || [])].sort()) === JSON.stringify(want)) continue;
    await api('PUT', `/architecture/components/${c.id}/roles`, { roles: want, confirm_gaps: true });
  }
  const solutions = await api('GET', '/controls/solutions');
  const solutionId = (name) => {
    const s = solutions.solutions.find((x) => x.name === name);
    if (!s) throw new Error(`security solution "${name}" is not in the library`);
    return s.id;
  };
  for (const [name, triggers, document, patterns = []] of RULES) {
    const cites = document ? id(document) : std;   // a rule cites the standard unless it names its own document
    let rule = lib.rules?.find((r) => r.pattern_name === name && r.standard_id === cites);
    if (!rule) rule = (await api('POST', '/architecture/rules', { pattern_id: solutionId(name), standard_id: cites })).rule || { triggers: [] };
    const have = new Set((rule.triggers || []).map((t) => t.name));
    for (const t of triggers) if (!have.has(t)) await api('POST', `/architecture/rules/${rule.id}/triggers`, { component_id: id(t) });
    // A system pattern as the trigger (v178).
    for (const code of patterns) {
      if (!(rule.pattern_triggers || []).includes(code)) await api('POST', `/architecture/rules/${rule.id}/patterns`, { system_pattern: code });
    }
  }
  for (const [name, members] of BUILDS) {
    let build = lib.builds?.find((b) => b.name === name);
    if (!build) build = (await api('POST', '/architecture/builds', { name })).build || { components: [] };
    const have = new Set((build.components || []).map((c) => c.name));
    for (const m of members) if (!have.has(m)) await api('POST', `/architecture/builds/${build.id}/components`, { component_id: id(m) });
  }
  console.log(`library: ${rolesOf.size} components with roles, ${RULES.length} rules, ${BUILDS.length} builds`);

  // Each system's answers — only to questions it has not answered. Read what the
  // system RECORDS (the system page also lists components its controls imply,
  // which it does not record) and the roles those components play.
  const systems = await api('GET', '/systems');
  const list = Array.isArray(systems) ? systems : systems.systems;
  let answered = 0; let chosen = 0;
  const unclassed = [];
  for (const s of list.filter((x) => x.is_active !== false)) {
    const cls = Object.entries(CLASS).find(([, names]) => names.includes(s.name))?.[0];
    if (!cls) { unclassed.push(s.name); continue; }
    const sec = await api('GET', `/systems/${s.id}/security`);
    const detail = DRY ? { components: [] } : await api('GET', `/systems/${s.id}`);
    // The roles this system already answers, from the components it RECORDS.
    const hasRole = new Set((detail.components || []).filter((c) => c.recorded).flatMap((c) => rolesOf.get(c.name) || []));
    const rel = await api('GET', `/suppliers/relationships?system_id=${s.id}`);
    const records = {
      contracted: (rel.relationships || []).some((r) => r.relationship_type === 'contracted_service' && r.status !== 'ended'),
    };
    const want = [...answersFor(s.name, cls, records), ...(FILL[s.name] || [])];
    // A component can play several roles (IT Administrators: support team and
    // who uses it); it is added if ANY role it plays is still unanswered.
    const adding = new Set();
    for (const c of want) {
      const roles = rolesOf.get(c);
      if (!roles) throw new Error(`"${c}" has no role`);
      if (roles.every((r) => hasRole.has(r)) || adding.has(c)) continue;
      adding.add(c);
    }
    for (const c of adding) { await api('POST', `/systems/${s.id}/components`, { component_id: id(c) }); answered++; }
    // Record the Azure choice once per solution, on its first objective; one
    // choice settles every objective the solution delivers.
    for (const name of CHOICES[s.name] || []) {
      const sol = solutions.solutions.find((x) => x.name === name);
      const already = (sec.objectives || []).some((o) => o.chosen_pattern_id === sol.id);
      if (already) continue;
      const objective = sol.objectives[0];
      await api('PUT', `/systems/${s.id}/solution-choices/${objective.id}`, { pattern_id: sol.id, notes: CHOICE_NOTE });
      chosen++;
    }
  }
  console.log(`answers recorded: ${answered}; solutions chosen: ${chosen}`);

  // Each business system's pattern (v177, system-patterns.js), and the component
  // that fills each slot no membership group answers. The printed playbooks are
  // recorded as the document they are.
  if (!index.has(PLAYBOOKS_DOCUMENT.name)) {
    await api('POST', '/components', { component_type: 'information', name: PLAYBOOKS_DOCUMENT.name,
      description: PLAYBOOKS_DOCUMENT.description, status: 'operational', document_kind: 'procedure', document_version: '1.0',
      document_approved_on: new Date().toISOString().slice(0, 10),
      document_next_review: new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10) });
    comps = await all(); index = byName();
  }
  let patterned = 0; let slotted = 0;
  for (const s of list.filter((x) => x.is_active !== false)) {
    const sp = systemPatternFor(s.name);
    if (!sp) continue;
    const detail = DRY ? { components: [] } : await api('GET', `/systems/${s.id}`);
    if (detail.system_pattern !== sp.system_pattern) {
      await api('PATCH', `/systems/${s.id}/pattern`, { system_pattern: sp.system_pattern });
      patterned++;
    }
    const recorded = new Map((detail.components || []).filter((c) => c.recorded).map((c) => [c.name, c]));
    for (const [slot, names] of Object.entries(sp.slots)) {
      for (const name of names) {
        let c = recorded.get(name);
        if (!c && name === PLAYBOOKS_DOCUMENT.name) {
          await api('POST', `/systems/${s.id}/components`, { component_id: id(name) });
          c = { id: id(name), slot_key: null };
        }
        if (!c) throw new Error(`${s.name}: "${name}" is not recorded, so it cannot fill ${slot}`);
        if (c.slot_key === slot) continue;
        await api('PATCH', `/systems/${s.id}/components/${c.id}/slot`, { slot_key: slot });
        slotted++;
      }
    }
  }
  console.log(`system patterns set: ${patterned}; slots filled by hand: ${slotted}`);

  // Record what the architecture wants (owner, 2026-10-02): every objective a
  // wanted solution delivers that the system has no control row for. Each row's
  // status is DERIVED from how the system is actually delivered — the same rule
  // build.js uses: complete → operational, degraded → degraded, otherwise
  // missing. Never a default: a row left `unknown` would read as a decision.
  // delivery state (GET /systems/:id control_delivery) → status to set. The
  // PATCH of a per-system objective is refused with 409 status_follows_solution
  // (its status is derived anyway), which api() swallows; the totals printed
  // count the statuses REQUESTED, not necessarily the ones set.
  const STATUS = { complete: 'operational', degraded: 'degraded', incomplete: 'missing', no_pattern_in_place: 'missing' };
  let recordedObjectives = 0;
  const statuses = {};
  for (const s of list.filter((x) => x.is_active !== false)) {
    const sec = await api('GET', `/systems/${s.id}/security`);
    const todo = (sec.objectives || []).filter((o) => o.state !== 'needs_solution' && !o.recorded);
    if (!todo.length) continue;
    for (const o of todo) await api('POST', `/systems/${s.id}/controls`, { control_id: o.control_id });
    const detail = DRY ? { control_delivery: [] } : await api('GET', `/systems/${s.id}`);
    const delivery = new Map((detail.control_delivery || []).map((d) => [d.control_id, d.delivery]));
    for (const o of todo) {
      const status = STATUS[delivery.get(o.control_id)] || 'missing';
      await api('PATCH', `/systems/${s.id}/controls/${o.control_id}`, { status });
      statuses[status] = (statuses[status] || 0) + 1;
      recordedObjectives++;
    }
  }
  console.log(`objectives the architecture wants, now recorded: ${recordedObjectives}`, statuses);
  if (unclassed.length) console.log(`no hosting class in the story, left alone: ${unclassed.join(', ')}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
