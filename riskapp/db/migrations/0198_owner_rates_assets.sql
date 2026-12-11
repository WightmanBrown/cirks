-- 0198 — an Information Asset Owner rates their own department's information
--        (owner, 2026-12-09; found while writing the manual)
--
-- CIRKS's own introduction says owners rate their information, but rating
-- needed assets.write, which the Information Asset Owner did not hold: their
-- manager, the CISO or the administrator had to record the ratings for them.
--
-- `assets.rate` lets a person rate an information asset against its impact
-- tables and choose which tables it is rated against, and nothing else (not
-- create, edit, move or link it). Granted to the Information Asset Owner for
-- their own department; assets.write still covers rating for its holders.
-- routes/assets checks the department on every rating route, and since this
-- change on linking and unlinking impact tables too (before, those two had no
-- department wall for anyone).
--
-- Four-file rule: also db/seed/capabilities.sql, src/auth/capabilityDefaults.js
-- and test/e2e/db/seed.sql. The grant is conditional on role_permissions being
-- populated, because db/seed.js seeds that table only when it is empty.

INSERT INTO capabilities (key, resource, action, dept_scopable, description) VALUES
  ('assets.rate', 'assets', 'rate', TRUE,
   'Rate information assets against the impact tables, and choose which tables (own department)')
ON CONFLICT (key) DO UPDATE SET description = EXCLUDED.description;

INSERT INTO role_permissions (role, capability_key, scope)
SELECT 'information_asset_owner', 'assets.rate', 'own_dept'
 WHERE EXISTS (SELECT 1 FROM role_permissions)
ON CONFLICT DO NOTHING;
