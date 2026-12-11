-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
-- ncsc_caf_reference.sql — the NCSC Cyber Assessment Framework 4.0 as a
-- REPORTING SET: its 41 contributing outcomes as the ncsc_caf standard's
-- requirements, grouped by principle, in the CAF's own order.
--
-- The outcome titles and statements are the NCSC's own words, from
-- "Cyber Assessment Framework 4.0" (NCSC, August 2025):
--   (c) Crown copyright 2025. Text content is licensed for re-use under the
--   Open Government Licence v3.0:
--   https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/
-- Source: https://www.ncsc.gov.uk/collection/cyber-assessment-framework
-- A3.a and C2.a have no outcome statement of their own (each is its
-- principle's only outcome); they carry the principle's statement. The CAF's
-- indicators of good practice (Achieved / Partially achieved / Not achieved)
-- are not shipped: read them in the CAF itself.
--
-- Loaded on every boot by db/seed.js: idempotent, and it refreshes the wording.
-- The mappings from the CIRKS objectives are db/seed/cirks_caf_mapping_v1.csv.
BEGIN;
INSERT INTO standard_controls (standard_id, ref_code, title, description, grouping, sort_index)
SELECT (SELECT id FROM standards WHERE code='ncsc_caf'), v.ref, v.title, v.descr, v.grouping, v.sort
FROM (VALUES
  ('A1.a', 'Board Direction', 'You have effective organisational security management led at board level and articulated clearly in corresponding policies.', 'A1 Governance', '001.001.001'),
  ('A1.b', 'Roles and Responsibilities', 'Your organisation has established roles and responsibilities for the security of network and information systems at all levels, with clear and well-understood channels for communicating and escalating risks.', 'A1 Governance', '001.001.002'),
  ('A1.c', 'Decision-making', 'You have senior-level accountability for the security of network and information systems, and delegate decision-making authority appropriately and effectively. Risks to network and information systems related to the operation of your essential function(s) are considered in the context of other organisational risks.', 'A1 Governance', '001.001.003'),
  ('A2.a', 'Risk Management Process', 'Your organisation has effective internal processes for managing risks to the security and resilience of network and information systems related to the operation of your essential function(s) and communicating associated activities.', 'A2 Risk Management', '001.002.001'),
  ('A2.b', 'Understanding Threat', 'You understand the capabilities, methods and techniques of threat actors and what network and information systems they may compromise to adversely impact your essential function(s).', 'A2 Risk Management', '001.002.002'),
  ('A2.c', 'Assurance', 'You have gained confidence in the effectiveness of the security of your technology, people, and processes relevant to the operation of network and information systems supporting your essential function(s).', 'A2 Risk Management', '001.002.003'),
  ('A3.a', 'Asset Management', 'Everything required to deliver, maintain or support network and information systems necessary for the operation of essential functions is determined and understood. This includes data, people and systems, as well as any supporting infrastructure (such as power or cooling).', 'A3 Asset Management', '001.003.001'),
  ('A4.a', 'Supply Chain', 'You understand and effectively manage the risks associated with suppliers to the security of network and information systems supporting the operation of your essential function(s).', 'A4 Supply Chain', '001.004.001'),
  ('A4.b', 'Secure Software Development and Support', 'You actively maximise the use of secure and supported software, whether developed internally or sourced externally, within network and information systems supporting the operation of your essential function(s).', 'A4 Supply Chain', '001.004.002'),
  ('B1.a', 'Policy, Process and Procedure Development', 'You have developed and continue to improve a set of cyber security and resilience policies, processes and procedures that manage and mitigate the risk of adverse impact to network and information systems supporting your essential function(s).', 'B1 Service Protection Policies, Processes and Procedures', '002.001.001'),
  ('B1.b', 'Policy, Process and Procedure Implementation', 'You have successfully implemented your security policies, processes and procedures and can demonstrate the security benefits achieved.', 'B1 Service Protection Policies, Processes and Procedures', '002.001.002'),
  ('B2.a', 'Identity Verification, Authentication and Authorisation', 'You robustly verify, authenticate and authorise access to network and information systems supporting your essential function(s).', 'B2 Identity and Access Control', '002.002.001'),
  ('B2.b', 'Device Management', 'You fully know and have trust in the devices that are used to access your networks, information systems and data that support your essential function(s).', 'B2 Identity and Access Control', '002.002.002'),
  ('B2.c', 'Privileged User Management', 'You closely manage privileged user access to network and information systems supporting your essential function(s).', 'B2 Identity and Access Control', '002.002.003'),
  ('B2.d', 'Identity and Access Management (IdAM)', 'You closely manage and maintain identity and access control for users, devices and systems accessing network and information systems supporting your essential function(s).', 'B2 Identity and Access Control', '002.002.004'),
  ('B3.a', 'Understanding Data', 'You have a good understanding of data important to the operation of network and information systems supporting your essential function(s), where it is stored, where it travels and how unavailability or unauthorised access, uncontrolled release, modification or deletion would adversely impact the essential function(s). This also applies to third parties storing or accessing data important to the operation of your essential function(s).', 'B3 Data Security', '002.003.001'),
  ('B3.b', 'Data in Transit', 'You have protected the transit of data important to the operation of network and information systems supporting your essential function(s). This includes the transfer of data to third parties.', 'B3 Data Security', '002.003.002'),
  ('B3.c', 'Stored Data', 'You have protected stored soft and hard copy data important to the operation of network and information systems supporting your essential function(s).', 'B3 Data Security', '002.003.003'),
  ('B3.d', 'Mobile Data', 'You have protected data important to the operation of network and information systems supporting your essential function(s) on mobile devices (e.g. smartphones, tablets and laptops).', 'B3 Data Security', '002.003.004'),
  ('B3.e', 'Media / Equipment Sanitisation', 'Before reuse and / or disposal you appropriately sanitise devices, equipment and removable media holding data important to the operation of network and information systems supporting your essential function(s).', 'B3 Data Security', '002.003.005'),
  ('B4.a', 'Secure by Design', 'You design security into network and information systems that support the operation of your essential function(s). You minimise their attack surface and ensure that the operation of your essential function(s) should not be impacted by the exploitation of any single vulnerability.', 'B4 System Security', '002.004.001'),
  ('B4.b', 'Secure Configuration', 'You securely configure network and information systems that support the operation of your essential function(s).', 'B4 System Security', '002.004.002'),
  ('B4.c', 'Secure Management', 'You manage your organisation''s network and information systems that support the operation of your essential function(s) to enable and maintain security.', 'B4 System Security', '002.004.003'),
  ('B4.d', 'Vulnerability Management', 'You manage known vulnerabilities in network and information systems to prevent adverse impact on your essential function(s).', 'B4 System Security', '002.004.004'),
  ('B5.a', 'Resilience Preparation', 'You are prepared to restore the operation of your essential function(s) following adverse impact to network and information systems.', 'B5 Resilient Networks and Systems', '002.005.001'),
  ('B5.b', 'Design for Resilience', 'You design network and information systems supporting your essential function(s) to be resilient to cyber security incidents. Systems are appropriately segregated and resource limitations are mitigated.', 'B5 Resilient Networks and Systems', '002.005.002'),
  ('B5.c', 'Backups', 'You hold accessible and secured current backups of data and information needed to recover operation of your essential function(s) following an adverse impact to network and information systems.', 'B5 Resilient Networks and Systems', '002.005.003'),
  ('B6.a', 'Cyber Security Culture', 'You develop and maintain a positive cyber security culture and a shared sense of responsibility.', 'B6 Staff Awareness and Training', '002.006.001'),
  ('B6.b', 'Cyber Security Training', 'The people who support the operation of network and information systems supporting your essential function(s) are appropriately trained in cyber security.', 'B6 Staff Awareness and Training', '002.006.002'),
  ('C1.a', 'Sources and Tools for Logging and Monitoring', 'The data sources and tools that you include in your logging and monitoring allow for timely identification of events which might adversely affect the security or resiliency of network and information system(s) supporting the operation of your essential function(s).', 'C1 Security Monitoring', '003.001.001'),
  ('C1.b', 'Securing Logs', 'You hold log data securely and grant appropriate user and system access only to accounts with a business need. Log data is held for a suitable retention period, after which it is deleted.', 'C1 Security Monitoring', '003.001.002'),
  ('C1.c', 'Generating Alerts', 'Evidence of potential security incidents contained in your monitoring data is reliably identified and where appropriate triggers alerts.', 'C1 Security Monitoring', '003.001.003'),
  ('C1.d', 'Triage of Security Alerts', 'You contextualise alerts with knowledge of the threat and your systems, to identify security incidents as well as responding to all alerts appropriately.', 'C1 Security Monitoring', '003.001.004'),
  ('C1.e', 'Personnel Skills for Monitoring and Detection', 'Monitoring and detection personnel skills and roles, including those outsourced, reflect governance and reporting requirements, expected threats and the complexities of the network or system data they need to use. Monitoring and detection personnel have sufficient knowledge of network and information systems and the essential function(s) they need to protect.', 'C1 Security Monitoring', '003.001.005'),
  ('C1.f', 'Understanding User''s and System''s Behaviour, and Threat Intelligence', 'Threats to the operation of network and information systems, and corresponding user and system behaviour, are sufficiently understood. These are used to detect cyber security incidents.', 'C1 Security Monitoring', '003.001.006'),
  ('C2.a', 'Threat Hunting', 'The organisation proactively seeks to detect, within networks and information systems, adverse activity affecting, or with the potential to affect, the operation of essential functions even when the activity evades standard security prevent / detect solutions (or when standard solutions are not deployable).', 'C2 Threat Hunting', '003.002.001'),
  ('D1.a', 'Response Plan', 'You have an up-to-date incident response plan that is grounded in a thorough risk assessment that takes account of network and information systems supporting the operation of your essential function(s) and covers a range of incident scenarios.', 'D1 Response and Recovery Planning', '004.001.001'),
  ('D1.b', 'Response and Recovery Capability', 'You have the capability to enact your incident response plan, including effective limitation of impact on the operation of your essential function(s). During an incident, you have access to timely information on which to base your response decisions.', 'D1 Response and Recovery Planning', '004.001.002'),
  ('D1.c', 'Testing and Exercising', 'Your organisation carries out exercises to test response plans, using past incidents that affected your (and other) organisation, and scenarios that draw on threat intelligence and your risk assessment.', 'D1 Response and Recovery Planning', '004.001.003'),
  ('D2.a', 'Post Incident Analysis', 'When an incident occurs, your organisation takes steps to understand its causes, informing appropriate remediating action.', 'D2 Lessons Learned', '004.002.001'),
  ('D2.b', 'Using Incidents to Drive Improvements', 'Your organisation uses lessons learned from incidents to improve your security measures.', 'D2 Lessons Learned', '004.002.002')
) AS v(ref, title, descr, grouping, sort)
ON CONFLICT (standard_id, ref_code) DO UPDATE SET
  title = EXCLUDED.title, description = EXCLUDED.description,
  grouping = EXCLUDED.grouping, sort_index = EXCLUDED.sort_index, updated_at = now();
COMMIT;
