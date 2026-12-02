-- 0195 — the SIRO reads everything except administration (owner, 2026-12-01:
--        Systems and Risks, "Yes they should, fix the permissions"; then the
--        rest of the record, "Okay, let's do that for the SIRO").
--
-- The SIRO can accept any risk, sets the risk appetite and stands in as risk
-- owner where a department has none, but held no capability to read a risk or a
-- system: the menu offered neither page, and a link to one was refused.
--
-- READS only, organisation-wide:
--   systems.read        the Systems list and a system's page
--   risks.read          a risk's page and its answer
--   risk_heatmap.read   the risk register (Current and New Risks)
--   services.read       business services
--   assets.read         information assets
--   controls.read       control library, SoA, scopes (which the SIRO could manage
--                       but not open), security solutions, patterns, triggers,
--                       standard builds
--   components.read     people, processes, technology, facilities, documents
--   knowledge.query     knowledge search
--
-- No write is given, and one is taken away: suppliers.write (owner, the same
-- day). The SIRO reads widely and decides, and does not edit the evidence they
-- decide on. suppliers.read stays, and so does scopes.manage, a governance
-- decision. Not administration: accounts, access
-- control, API keys, the audit log, importing standards.
--
-- The role-name lists that row scoping still lives in (H-23) are edited
-- alongside: GLOBAL_ROLES in both heatmap controllers, and the cross-department
-- lists in routes/services.
--
-- No capability is added or retired: they exist, so db/seed/capabilities.sql is unchanged.
-- Guarded like every grant: on a fresh install role_permissions is empty here
-- and db/seed.js seeds it from capabilityDefaults.js, which carries the same.

INSERT INTO role_permissions (role, capability_key, scope)
SELECT 'siro'::user_role, c.key, 'all_depts'
  FROM capabilities c
 WHERE c.key IN ('systems.read', 'risks.read', 'risk_heatmap.read', 'services.read', 'assets.read',
                 'controls.read', 'components.read', 'knowledge.query')
   AND EXISTS (SELECT 1 FROM role_permissions)
ON CONFLICT DO NOTHING;

DELETE FROM role_permissions WHERE role = 'siro' AND capability_key = 'suppliers.write';
