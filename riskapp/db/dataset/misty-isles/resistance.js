'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Misty Isles: how capable an attacker would have to be to get past each control
// objective, as Misty Isles has it (owner, 2026-12-07; docs/attacker-capability.md).
// Replaces the COBIT maturity ratings the baseline carries (controls.csv), which
// build.js overwrites with these.
//
//   [level, reason]  level 1–5: resists attacks up to 1 Minimal, 2 Intermediate,
//                    3 Advanced, 4 Expert, 5 State-level. An attacker AT that
//                    level is stopped; one above it may succeed.
//   ['S', reason]    Supporting: does not stand in an attacker's way itself
//                    (a policy, a register, the risk process, assurance, or a
//                    protection against fire, flood and failure rather than
//                    an attacker). It makes other controls possible.
//   [null]           Not rated: not in place, so there is nothing to rate.
//
// Rated as the control works WHERE IT IS IN PLACE. Where it is missing or
// degraded on a system, that system's status says so, and that is what the
// risks there read. The reasons draw on the notes Misty Isles gave in its 2026
// review (the baseline's effectiveness_notes).
//
// Who reads it: build.js (section 7), which fails on an objective with no entry
// here or an entry for an objective that does not exist; and the CIRKS-dev /
// CIRKS-test data fix generated from it (db/datafixes/2026-12-07_misty-isles-resistance.sql).

const S = 'S';

module.exports = {
  // ── Information risk management: the process itself ─────────────────────────
  'CIRKS1.IRM-01': [S, 'The method for rating risk. It decides where effort goes; it stops no attack itself.'],
  'CIRKS1.IRM-02': [S, 'The risk management process (ISMS). Governance that directs the controls that do resist attacks.'],
  'CIRKS1.IRM-03': [S, 'Roles and responsibilities for information risk. Makes other controls owned; stops nothing itself.'],
  'CIRKS1.IRM-04': [S, 'The risk register (CIRKS). A record, not a barrier.'],
  'CIRKS1.IRM-05': [S, 'The security action plan. Plans the work that raises the bar; is not a bar itself.'],
  'CIRKS1.IRM-06': [S, 'Threat feeds, reviewed occasionally. Informs the risk assessment; no attacker meets it.'],
  'CIRKS1.IRM-07': [S, 'The library of control objectives. Defines what must resist attack.'],
  'CIRKS1.IRM-08': [S, 'Risk acceptance. A decision process.'],
  'CIRKS1.IRM-09': [S, 'Risk reporting to the SWG and ISMS. Governance.'],
  'CIRKS1.IRM-10': [S, 'Document management lifecycle. Keeps policies current; stops no attack.'],
  'CIRKS1.IRM-11': [S, 'Scope and context, impact measured in CIRKS. Governance.'],
  'CIRKS1.IRM-12': [S, 'Leadership commitment. Governance; limited budgets noted.'],
  'CIRKS1.IRM-16': [S, 'Resources from leadership. Governance.'],
  'CIRKS1.IRM-13': [S, 'Security objectives and measurement. Governance.'],
  'CIRKS1.IRM-14': [S, 'Corrective action and improvement, partly through CIRKS gap reports. Governance.'],
  'CIRKS1.IRM-15': [S, 'Risk strategy and appetite. Governance.'],

  // ── Estate: knowing what there is ───────────────────────────────────────────
  'CIRKS1.EST-01': [S, 'Information asset register. Tells the other controls what to protect.'],
  'CIRKS1.EST-02': [S, 'Systems register, mostly kept by ME365. A record.'],
  'CIRKS1.EST-03': [S, 'Devices register, mostly kept by ME365. A record.'],
  'CIRKS1.EST-04': [S, 'Software register, partly kept. A record.'],
  'CIRKS1.EST-05': [S, 'Keeping the registers current. Supports the controls that rely on them.'],
  'CIRKS1.EST-06': [2, 'Documented return and disposal, never checked. Stops the casual finder of a returned device; an attacker with forensic tools could recover data from one that leaves unwiped.'],

  // ── AI ───────────────────────────────────────────────────────────────────────
  'CIRKS1.AI-01': [S, 'The AI Usage Policy, published. A policy directs controls; it is not one.'],
  'CIRKS1.AI-02': [S, 'Recording where AI is used. A register.'],
  'CIRKS1.AI-03': [S, 'Approving AI use. A decision process.'],
  'CIRKS1.AI-04': [null],
  'CIRKS1.AI-05': [null],
  'CIRKS1.AI-06': [null],
  'CIRKS1.AI-07': [null],
  'CIRKS1.AI-08': [S, 'Assessing AI services before use, planned. An assessment, like supplier assessment.'],

  // ── Data classification and handling ────────────────────────────────────────
  'CIRKS1.DCH-01': [S, 'Information classification and handling policy. A policy.'],
  'CIRKS1.DCH-02': [S, 'Information classification and handling policy. A policy.'],
  'CIRKS1.DCH-03': [S, 'Encryption policy and standard. Directs the encryption that does resist attack (DCH-04, DCH-05).'],
  'CIRKS1.DCH-04': [3, 'Where data at rest is encrypted, a stolen disk or backup is unreadable without the key. Only an attacker able to reach the key or the running system gets past it. In place on few systems.'],
  'CIRKS1.DCH-05': [4, 'TLS 1.3 everywhere, from an internal CA whose key is held in an HSM. Reading traffic means compromising an endpoint or the CA itself.'],
  'CIRKS1.DCH-06': [null],
  'CIRKS1.DCH-07': [S, 'Retention and deletion. Reduces what there is to steal; stops no attack itself.'],
  'CIRKS1.DCH-08': [S, 'Personal data protection: a documented process for meeting data protection law.'],
  'CIRKS1.DCH-09': [null],
  'CIRKS1.DCH-10': [S, 'Legal, regulatory and licensing obligations, reviewed annually by legal. Governance.'],
  'CIRKS1.DCH-11': [S, 'Data flows documented, partly. A record.'],
  'CIRKS1.DCH-12': [1, 'Use of personal devices is governed by a documented rule with no technical enforcement recorded. Stops only the careless.'],
  'CIRKS1.DCH-13': [null],

  // ── Configuration and vulnerability management ───────────────────────────────
  'CIRKS1.CVM-01': [S, 'The hardening policy and standard. Directs hardening; Wazuh checks it (CVM-02).'],
  'CIRKS1.CVM-02': [2, 'Wazuh watches configuration where it is deployed. A change made with ordinary tools is noticed; an attacker who knows to work around the agent is not. On few systems.'],
  'CIRKS1.CVM-03': [S, 'Change control, good where IT is involved. A process that keeps other controls intact.'],
  'CIRKS1.CVM-04': [3, 'CrowdStrike on most systems stops commodity and adapted malware. An attacker who builds tools to evade EDR can get through, all the more outside SOC hours.'],
  'CIRKS1.CVM-05': [1, 'Removable media rules documented, enforcement not measured. Assumed to stop only the opportunist.'],
  'CIRKS1.CVM-06': [2, 'Mobile devices managed through ME365. A lost or stolen device is locked and wiped; a capable attacker with the device in hand before the wipe may still reach its data.'],
  'CIRKS1.CVM-07': [1, 'Physical protection of devices documented, not measured. Stops the opportunist thief only.'],
  'CIRKS1.CVM-09': [S, 'Network vulnerability scanning, partly. Finds weaknesses for others to fix; stops no attack itself.'],
  'CIRKS1.SVM-01': [S, 'Vulnerability management policy and process. A policy.'],
  'CIRKS1.SVM-02': [S, 'Software vulnerability scanning. Finds what patching must fix.'],
  'CIRKS1.SVM-03': [2, 'Patching within target timescales, where it keeps to them, closes the weaknesses public exploit kits use. An attacker who weaponises a new vulnerability inside the patch window is not stopped. Degraded on most systems.'],
  'CIRKS1.SVM-04': [1, 'Unsupported software is replaced when the budget allows. Where it stays in use, public exploits for it work.'],
  'CIRKS1.SVM-05': [S, 'Exceptions are risk managed. A decision process.'],
  'CIRKS1.SVM-06': [2, 'CrowdStrike controls software installation where it is deployed. Stops a user or attacker installing ordinary tools; a capable attacker runs code without installing it.'],

  // ── Identity and authentication ─────────────────────────────────────────────
  'CIRKS1.IDA-01': [S, 'Identity management policy (MFA through AD or Azure). A policy; the authentication itself is IDA-04.'],
  'CIRKS1.IDA-02': [S, 'Unique identities. Makes actions traceable; stops no attack itself.'],
  'CIRKS1.IDA-03': [2, 'Joiners, movers and leavers through HR. Former staff lose access; an attacker who takes over an account in use is not affected.'],
  'CIRKS1.IDA-04': [2, 'MFA on most systems. Stops password guessing and replayed passwords; an attacker who steals a session or wears a user down with prompts can get past it.'],
  'CIRKS1.IDA-05': [3, 'Authentication information protected (hashed, held in the directory). Taking it needs a foothold on a domain controller or identity service.'],
  'CIRKS1.IDA-06': [1, 'Service and system accounts managed in some areas only. Unmanaged ones with static passwords are open to anyone who finds the password.'],
  'CIRKS1.IDA-07': [S, 'A central log of accounts, partly kept. A record.'],

  // ── Access ──────────────────────────────────────────────────────────────────
  'CIRKS1.AA-01': [S, 'Access control and account management policy. A policy.'],
  'CIRKS1.AA-02': [S, 'Access is authorised before it is given. A process behind least privilege.'],
  'CIRKS1.AA-03': [2, 'Least privilege, established on many systems. A compromised ordinary account reaches little; an attacker able to escalate privilege goes further.'],
  'CIRKS1.AA-04': [1, 'Privileged access managed in some areas only. Where it is not, an admin password is all it takes.'],
  'CIRKS1.AA-05': [S, 'Access reviews, partly. A check that keeps least privilege honest.'],
  'CIRKS1.AA-06': [2, 'Segregation of duties documented. Stops one person acting alone; two colluding, or one who has taken over another account, are not stopped.'],
  'CIRKS1.AA-07': [2, 'Remote access through brokered supplier access. A stolen password is not enough; a stolen session or a compromised supplier endpoint is.'],
  'CIRKS1.AA-08': [2, 'Privileged utility programs restricted. Stops ordinary use of admin tools; a capable attacker brings their own.'],
  'CIRKS1.AA-10': [S, 'Traceable user identities. Accountability, not a barrier.'],
  'CIRKS1.AA-11': [1, 'Role based access control in some areas only. Elsewhere access builds up and anyone with an account may reach too much.'],

  // ── Detection and monitoring ────────────────────────────────────────────────
  'CIRKS1.DM-01': [S, 'Detective monitoring policy. A policy.'],
  'CIRKS1.DM-02': [S, 'Logging standard. A policy.'],
  'CIRKS1.DM-09': [S, 'Central log storage with capacity to spare. Makes detection possible; detection itself is DM-07.'],
  'CIRKS1.DM-10': [S, 'Applications log to Wazuh and syslog, reviewed. Feeds detection.'],
  'CIRKS1.DM-03': [S, 'Clock synchronisation. Makes logs comparable.'],
  'CIRKS1.DM-05': [1, 'Basic monitoring on the VPN and some log analysis. Only noisy attacks are seen.'],
  'CIRKS1.DM-07': [2, 'Good detection tools, but no extended SOC hours. An attacker using known techniques in working hours is caught; one who adapts, or acts at night, is likely missed.'],
  'CIRKS1.DM-08': [1, 'Threat intelligence comes with the products, not applied to who targets Misty Isles. Only known, widespread attacks are recognised.'],

  // ── Backup, resilience and recovery ─────────────────────────────────────────
  'CIRKS1.BRR-01': [S, 'Backup and recovery policy. A policy.'],
  'CIRKS1.BRR-02': [2, 'Veeam everywhere, tested by real restores. Recovers from ordinary ransomware; nothing says the backups are immutable or offline, and capable ransomware groups find and destroy Veeam repositories first.'],
  'CIRKS1.BRR-03': [S, 'Restores are tested. Assurance that BRR-02 works.'],
  'CIRKS1.BRR-04': [S, 'Recovery objectives, partly set. Planning.'],
  'CIRKS1.BRR-05': [2, 'Redundancy, well managed for Communications systems. Survives a single failure or a simple attack on one component; an attacker who takes out both sides is not stopped.'],
  'CIRKS1.BRR-06': [S, 'Continuity and recovery plans, checked routinely. Planning.'],
  'CIRKS1.BRR-07': [S, 'Capacity management. Protects against running out, not against an attacker (volumetric attack is CS-11).'],

  // ── Awareness and training ──────────────────────────────────────────────────
  'CIRKS1.SAT-01': [1, 'Regular awareness training. Staff spot the obvious scam; a convincing targeted approach still works, and some senior managers set a poor example.'],
  'CIRKS1.SAT-02': [S, 'Role-based training. Prepares people to run other controls.'],
  'CIRKS1.SAT-03': [1, 'Phishing awareness documented, never measured. Assumed to stop bulk phishing only.'],
  'CIRKS1.SAT-04': [S, 'Training is tracked. A record.'],

  // ── People ──────────────────────────────────────────────────────────────────
  'CIRKS1.PER-01': [2, 'Pre-employment screening. Stops a careless bad actor joining; a determined infiltrator with a clean record passes.'],
  'CIRKS1.PER-02': [S, 'Security responsibilities agreed through mandatory training. Governance.'],
  'CIRKS1.PER-03': [S, 'Disciplinary process. Deters; stops no attack.'],
  'CIRKS1.PER-04': [2, 'Leavers and role changes handled. Former staff lose access; it does nothing against an account taken over while in use.'],
  'CIRKS1.PER-05': [S, 'Acceptable Use Policy. A policy.'],

  // ── Supply chain ────────────────────────────────────────────────────────────
  'CIRKS1.SCM-01': [S, 'Supply Chain Security Policy. A policy.'],
  'CIRKS1.SCM-02': [S, 'Suppliers recorded, partly. A register.'],
  'CIRKS1.SCM-03': [S, 'Supplier assessment, for new suppliers. An assessment.'],
  'CIRKS1.SCM-04': [S, 'Security requirements in contracts, for new suppliers. A contract term, not a barrier.'],
  'CIRKS1.SCM-05': [S, 'Supplier audit, planned. Assurance.'],
  'CIRKS1.SCM-06': [S, 'Cloud service assessment policy. An assessment.'],
  'CIRKS1.SCM-10': [1, 'Supplier access contained in some areas only. Elsewhere a compromised supplier reaches what its people reach.'],
  'CIRKS1.SCM-07': [S, 'Supplier exit terms, in new contracts. A contract term.'],
  'CIRKS1.SCM-08': [2, 'Products bought from trusted sources on most systems. Stops counterfeit or tampered goods from ordinary channels; a compromise inside the vendor is not stopped.'],
  'CIRKS1.SCM-09': [1, 'Supplier activity monitored in some areas only. Misuse by a supplier is seen only when it is obvious.'],

  // ── Secure development ──────────────────────────────────────────────────────
  'CIRKS1.SD-01': [S, 'Secure development policy. A policy.'],
  'CIRKS1.SD-02': [S, 'Security requirements set for development, partly. Directs design.'],
  'CIRKS1.SD-03': [1, 'Secure design and coding in some areas only. Common web flaws are likely to remain for public tools to find.'],
  'CIRKS1.SD-04': [S, 'Security testing, not yet in place. Assurance that finds weaknesses; stops no attack itself.'],
  'CIRKS1.SD-05': [2, 'Separate development, test and live environments. A slip in test does not reach live; an attacker who gets into the build pipeline crosses over.'],
  'CIRKS1.SD-06': [2, 'Source code protected by access control. Stops casual access; a developer account taken over reaches it.'],
  'CIRKS1.SD-07': [1, 'Third-party components checked in some areas only. Known-vulnerable libraries are likely to remain.'],
  'CIRKS1.SD-08': [S, 'Change and release control. A process that keeps other controls intact.'],
  'CIRKS1.SD-09': [S, 'Outsourced development, partly governed. A contract and oversight process.'],
  'CIRKS1.SD-10': [S, 'Vulnerability reports are handled. A process feeding patching and fixing.'],

  // ── Incident response ───────────────────────────────────────────────────────
  'CIRKS1.IR-01': [S, 'Incident response playbooks, partly tested. Planning.'],
  'CIRKS1.IR-02': [S, 'Incident reporting. A process.'],
  'CIRKS1.IR-03': [S, 'Assessment and triage, adapted from the natural disaster process. A process.'],
  'CIRKS1.IR-04': [2, 'Network isolation is fully built, but detection and action have not been properly tested. An ordinary intrusion is contained; a fast, capable attacker spreads before anyone acts.'],
  'CIRKS1.IR-10': [2, 'CrowdStrike host containment on most systems. Cuts off a compromised device once someone acts; a capable attacker moves on first, all the more outside SOC hours.'],
  'CIRKS1.IR-05': [S, 'Evidence preservation. Supports investigation, not resistance.'],
  'CIRKS1.IR-06': [S, 'External notification. A duty, not a barrier.'],
  'CIRKS1.IR-07': [S, 'Lessons learned. Improvement.'],
  'CIRKS1.IR-08': [S, 'Plans are exercised, partly. Assurance.'],
  'CIRKS1.IR-09': [S, 'Recovery managed through the playbooks. Planning.'],

  // ── Assurance ───────────────────────────────────────────────────────────────
  'CIRKS1.RAST-01': [S, 'Information risk assessments in CIRKS. Assurance.'],
  'CIRKS1.RAST-02': [S, 'Security testing programme, partly. Assurance.'],
  'CIRKS1.RAST-03': [S, 'Findings tracked. Assurance.'],
  'CIRKS1.RAST-04': [S, 'Testing is controlled. Assurance.'],
  'CIRKS1.RAST-05': [S, 'Independent review, planned. Assurance.'],
  'CIRKS1.RAST-06': [S, 'Compliance checks, partly. Assurance.'],

  // ── Communications security ─────────────────────────────────────────────────
  'CIRKS1.CS-01': [S, 'Network security policy. A policy.'],
  'CIRKS1.CS-02': [2, 'Firewalls under the zero trust network pattern. Blocks scanning and opportunistic access; an attacker who comes in through an allowed path is not stopped.'],
  'CIRKS1.CS-03': [1, 'Device identification on the network (802.1X) not yet in place. Anyone who plugs in is on the network.'],
  'CIRKS1.CS-04': [3, 'Zoning and segregation, in place on all seven systems and monitored. Moving between zones needs an attacker able to find and use an allowed route or compromise the boundary.'],
  'CIRKS1.CS-05': [2, 'Network services secured as documented. Defaults and open services removed; a capable attacker finds what remains.'],
  'CIRKS1.CS-06': [2, 'Wireless networks secured as documented. Stops a casual attacker joining; one who captures credentials or sets up a rogue access point may get on.'],
  'CIRKS1.CS-07': [1, 'Web and email filtering. Blocks known-bad sites and mail; a fresh domain or new lure gets through.'],
  'CIRKS1.CS-11': [3, 'DDoS protection from the Azure network and the internet provider. Absorbs rented booter services and most botnets; a very large, sustained attack may not be absorbed.'],
  'CIRKS1.CS-12': [2, 'Network intrusion detection (Palo Alto). Known attack patterns are blocked; an attacker using new or disguised traffic is not.'],
  'CIRKS1.CS-08': [1, 'Secure administration in some areas only. Elsewhere administration crosses ordinary networks from ordinary devices.'],
  'CIRKS1.CS-13': [2, 'Admin accounts have no email and little internet access. Closes the simplest route to an admin account; a capable attacker reaches an admin by another way.'],
  'CIRKS1.CS-09': [3, 'Certificates for external services from a publicly trusted CA. Impersonating them needs a mis-issued certificate or the private key.'],
  'CIRKS1.CS-10': [4, 'Every MIG zone signed with DNSSEC, managed by the registrar. Forging answers means compromising the registrar or the signing keys.'],
  'CIRKS1.CS-14': [1, 'Email sender authentication (SPF, DKIM, DMARC) in some areas only. Spoofing MIG mail is possible for anyone.'],

  // ── Physical ────────────────────────────────────────────────────────────────
  'CIRKS1.PHY-01': [2, 'Physical perimeters as documented. Stops the opportunist; a determined intruder gets in.'],
  'CIRKS1.PHY-02': [1, 'Entry by physical keys at several sites, with no record of who holds them. Anyone with a key, or a copy, gets in.'],
  'CIRKS1.PHY-03': [2, 'Secure areas as documented. Stops casual entry; a planned intrusion is not stopped.'],
  'CIRKS1.PHY-04': [2, 'CCTV and alarms on most sites. A casual intruder is seen; one who plans around the cameras may not be.'],
  'CIRKS1.PHY-05': [S, 'Protection against fire, flood and the environment, not against an attacker.'],
  'CIRKS1.PHY-06': [S, 'Equipment siting and supporting utilities. Protects against failure, not against an attacker.'],
  'CIRKS1.PHY-07': [1, 'Cabling security documented, not measured. Assumed to stop accidental damage and nothing deliberate.'],
  'CIRKS1.PHY-08': [S, 'Equipment maintenance. Reliability, not resistance.'],
  'CIRKS1.PHY-09': [1, 'Clear desk and clear screen in some areas only. Anyone walking past may read what is left out.'],
  'CIRKS1.PHY-10': [1, 'Assets off the premises protected as documented. Stops only careless loss.'],

  // ── Misty Isles' own objective ──────────────────────────────────────────────
  'CIRKS.OT.T-01': [1, 'Minimal attack surfaces on operational technology: not yet in place, and anything done today is ad hoc.'],
};
