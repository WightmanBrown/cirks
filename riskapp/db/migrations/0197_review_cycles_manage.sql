-- 0197 — review cycles can be created and opened from the screens
--        (owner, 2026-12-09; found while writing the manual's chapter 8)
--
-- Nothing in CIRKS created a review cycle: only the Misty Isles builder wrote
-- them with SQL. A real organisation could not open its first quarterly
-- review, link a meeting to it, or have the SIRO approve one, and the admin's
-- setup checklist could never be complete.
--
-- `cycles.manage` lets a person create a cycle (as a draft), change its name,
-- description and dates while it is a draft or active, and open it (draft →
-- active, which creates its security action plan through the existing
-- trg_cycle_create_sap). Held by the CISO, the meeting secretary (who plans
-- the meetings that review a cycle) and the admin. Routes in
-- src/routes/cycles; page /review-cycles.
--
-- Four-file rule: also db/seed/capabilities.sql, src/auth/capabilityDefaults.js
-- and test/e2e/db/seed.sql. The grant is conditional on role_permissions being
-- populated, because db/seed.js seeds that table only when it is empty.
-- grant-app-role.sql gives the app back INSERT on review_cycles (withheld
-- since H-16 step 4 because nothing used it).

INSERT INTO capabilities (key, resource, action, dept_scopable, description) VALUES
  ('cycles.manage', 'cycles', 'manage', FALSE,
   'Create review cycles, change their dates and open them')
ON CONFLICT (key) DO UPDATE SET description = EXCLUDED.description;

INSERT INTO role_permissions (role, capability_key, scope)
SELECT r.role, 'cycles.manage', 'all_depts'
  FROM (VALUES ('admin'::user_role), ('ciso'), ('meeting_secretary')) AS r(role)
 WHERE EXISTS (SELECT 1 FROM role_permissions)
ON CONFLICT DO NOTHING;
