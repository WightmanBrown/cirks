-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v186: separation of duties is switched ON (H-22; owner, 2026-11-24).
--
-- The five SoD triggers (v65) read sod_rules, and no install ever had a row in
-- it: the rows lived only in the test fixture. So every rule was a no-op, and
-- the admin page had nothing to switch on. This creates the five rules, ON,
-- and records who changed a rule last, when and why (the change is audited by
-- the API from now on, with a reason required).
--
-- A rule a person has already set (changed_at not null) is left as they set
-- it; none can have been, since the column is new, so every install gets all
-- five on.
--
-- Recovery is never locked out by role.grant: it stops only a SELF-grant. An
-- admin can always grant a role to someone else, and db/create-admin.js (run
-- on the host, as the database owner) can always create another admin.

-- A role loaded by db/import.js was not granted by anyone in CIRKS, and the
-- import recorded the importing administrator as its granter, which for that
-- administrator's own row is a self-grant that role.grant refuses. NULL now
-- means "loaded, not granted here" (the trigger already ignores it).
ALTER TABLE user_roles ALTER COLUMN granted_by DROP NOT NULL;
COMMENT ON COLUMN user_roles.granted_by IS 'Who granted the role in CIRKS; NULL when it was loaded by db/import.js (v186).';

ALTER TABLE sod_rules
  ADD COLUMN changed_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN changed_at    TIMESTAMPTZ,
  ADD COLUMN change_reason TEXT;

INSERT INTO sod_rules (key, description, enabled) VALUES
  ('risk.validate',        'A risk may not be validated by the person who identified it', TRUE),
  ('action.complete',      'An action may not be marked complete by the person who created it', TRUE),
  ('exception.accept',     'An exception may not be accepted by the owner of what it is about (the department''s risk owner, or a document''s owner)', TRUE),
  ('impact_table.publish', 'An impact table may not be published by the person who created it (maker-checker)', TRUE),
  ('role.grant',           'A user may not grant a role to themselves', TRUE)
ON CONFLICT (key) DO UPDATE SET enabled = TRUE
  WHERE sod_rules.changed_at IS NULL;

INSERT INTO audit_log (action, entity_type, entity_label, human_narrative)
SELECT 'update', 'sod_rule', key,
       'Separation of duties rule ' || key || ' switched on by the CIRKS upgrade (v186, hardening H-22).'
  FROM sod_rules
 WHERE enabled AND changed_at IS NULL;
