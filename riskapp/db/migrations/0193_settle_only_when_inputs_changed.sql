-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v193: the security record is recalculated only when something it reads has
-- changed since it was last recalculated, or the date has changed.
--
-- settle_system_security() (v152) brings every system's security record up to
-- date, and settleAfterWrite runs it after every save to seven route groups. In a
-- full Misty Isles build, 1,867 of 1,994 of those runs changed nothing and took
-- 511 of 559 seconds: most saves (a risk control's probability, a new risk)
-- touch nothing the recalculation reads.
--
-- So each table it reads (found from the views' dependencies and the functions'
-- bodies) gets a statement trigger that notes a change in security_record_changes.
-- A whole-register settle runs only when there are notes, or when the date has
-- moved on since the last one (v_component_state and v_supplier_evidence_state
-- read CURRENT_DATE: a review or expiry date can pass with no write). It then
-- deletes exactly the notes it saw at its start, so a change committed while it
-- ran stays noted for the next one. Its own writes are not noted (cirks.settling).
-- A settle for one system (p_system_id) always runs, as before.
--
-- For whoever changes the recalculation next: replace settle_system_security_now,
-- never settle_system_security (that is only the check in front of it). A table
-- the recalculation starts to read needs the same four triggers; the test
-- securityRecordChanges.integration.test.js finds every table it reads from the
-- catalogue and fails if one has none.

CREATE TABLE security_record_changes (
  id         BIGSERIAL PRIMARY KEY,
  table_name TEXT NOT NULL,
  noted_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE security_record_changes IS
  'Writes to a table the security record is calculated from, not yet settled (v193). Empty = nothing to recalculate.';

CREATE TABLE security_record_settled (
  only_row   BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (only_row),
  settled_on DATE
);
INSERT INTO security_record_settled (only_row, settled_on) VALUES (TRUE, NULL);
INSERT INTO security_record_changes (table_name) VALUES ('migration 0193');

-- Only a statement that affected rows counts: an INSERT ... ON CONFLICT DO
-- NOTHING that inserted nothing, or an UPDATE that matched no row, is no change.
CREATE FUNCTION fn_security_record_input_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('cirks.settling', true) IS DISTINCT FROM 'on' AND EXISTS (SELECT 1 FROM changed) THEN
    INSERT INTO security_record_changes (table_name) VALUES (TG_TABLE_NAME);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION fn_security_record_input_truncated() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('cirks.settling', true) IS DISTINCT FROM 'on' THEN
    INSERT INTO security_record_changes (table_name) VALUES (TG_TABLE_NAME);
  END IF;
  RETURN NULL;
END;
$$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'architecture_rule_pattern_triggers', 'architecture_rule_triggers', 'architecture_rules',
    'control_components', 'control_threats', 'controls',
    'delivery_pattern_objectives', 'delivery_pattern_parts', 'delivery_patterns',
    'soa_entries', 'supplier_evidence', 'supplier_evidence_objectives',
    'supplier_relationships', 'supplier_type_objectives',
    'system_components', 'system_controls', 'system_solution_choices', 'system_threats', 'systems'
  ] LOOP
    EXECUTE format('CREATE TRIGGER trg_%s_sec_ins AFTER INSERT ON %I REFERENCING NEW TABLE AS changed '
                   'FOR EACH STATEMENT EXECUTE FUNCTION fn_security_record_input_changed()', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_sec_upd AFTER UPDATE ON %I REFERENCING NEW TABLE AS changed '
                   'FOR EACH STATEMENT EXECUTE FUNCTION fn_security_record_input_changed()', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_sec_del AFTER DELETE ON %I REFERENCING OLD TABLE AS changed '
                   'FOR EACH STATEMENT EXECUTE FUNCTION fn_security_record_input_changed()', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_sec_trunc AFTER TRUNCATE ON %I '
                   'FOR EACH STATEMENT EXECUTE FUNCTION fn_security_record_input_truncated()', t, t);
  END LOOP;
END;
$$;

ALTER FUNCTION settle_system_security(UUID) RENAME TO settle_system_security_now;

CREATE FUNCTION settle_system_security(p_system_id UUID DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
  seen BIGINT[];
  n    INTEGER;
BEGIN
  IF p_system_id IS NULL THEN
    SELECT array_agg(id) INTO seen FROM security_record_changes;
    IF seen IS NULL AND (SELECT settled_on FROM security_record_settled) = CURRENT_DATE THEN
      RETURN 0;   -- nothing it reads has changed, and it is still the same day
    END IF;
  END IF;
  PERFORM set_config('cirks.settling', 'on', true);
  n := settle_system_security_now(p_system_id);
  PERFORM set_config('cirks.settling', 'off', true);
  IF p_system_id IS NULL THEN
    DELETE FROM security_record_changes WHERE id = ANY (seen);
    UPDATE security_record_settled SET settled_on = CURRENT_DATE
     WHERE settled_on IS DISTINCT FROM CURRENT_DATE;
  END IF;
  RETURN n;
END;
$$;

COMMENT ON FUNCTION settle_system_security(UUID) IS
  'Brings the security record up to date (v152), but for the whole register only when a table it reads has changed or the date has (v193). Returns how many changes it made.';
