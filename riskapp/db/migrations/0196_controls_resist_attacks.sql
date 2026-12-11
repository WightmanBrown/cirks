-- 0196 — a control objective is rated by how capable an attacker must be to get
--        past it, not by its COBIT maturity (owner, 2026-12-07;
--        docs/attacker-capability.md).
--
-- controls.effectiveness keeps its column and its 1–5, and a new meaning:
--   resists attacks up to  1 Minimal · 2 Intermediate · 3 Advanced · 4 Expert ·
--                          5 State-level
-- (the STIX threat actor sophistication levels, with None dropped, because a
-- control that resists nothing is not a control, and Innovator and Strategic
-- joined). An attacker AT the level is stopped; one above it may succeed.
--
-- controls.effectiveness_supporting: the objective does not stand in an
-- attacker's way itself (a policy, a register, the risk process, assurance, or
-- protection against fire and failure) and makes other controls possible. Not
-- "not applicable", which the SoA already uses for something else. It is an
-- answer, so it carries a reason as a rating does, and it counts as rated.
--
-- EXISTING RATINGS ARE CLEARED. A COBIT level ("3 Defined") says nothing about
-- attacker capability; keeping the number under the new words would show a
-- judgement nobody made. Each cleared rating, with its reason, is written to the
-- audit log by the trigger below, so it can be read back. The Misty Isles
-- training dataset carries new ratings (db/dataset/misty-isles/resistance.js);
-- CIRKS-dev and CIRKS-test get them from a data fix.
--
-- Nothing calculates from the rating: no score, status or target moves.

ALTER TABLE controls ADD COLUMN effectiveness_supporting BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN controls.effectiveness IS
  'v196: resists attacks up to 1 Minimal, 2 Intermediate, 3 Advanced, 4 Expert, 5 State-level (STIX sophistication). NULL = not rated, or supporting.';
COMMENT ON COLUMN controls.effectiveness_supporting IS
  'v196: TRUE = does not resist attacks itself; supports other controls. Rated with a reason, never with a level.';

-- Supporting is an answer instead of a level, never both, and never without a reason.
ALTER TABLE controls ADD CONSTRAINT chk_effectiveness_supporting
  CHECK (NOT effectiveness_supporting
         OR (effectiveness IS NULL AND effectiveness_notes IS NOT NULL AND btrim(effectiveness_notes) <> ''));

-- An adopted objective rated supporting is assessed, as one with a level is.
CREATE OR REPLACE VIEW v_control_status AS
  SELECT c.id AS control_id,
         CASE
           WHEN se.control_id IS NULL THEN 'not_decided'::text
           WHEN NOT se.applicable THEN 'not_applicable'::text
           WHEN c.effectiveness IS NULL AND NOT c.effectiveness_supporting THEN 'not_assessed'::text
           ELSE 'adopted'::text
         END AS status
    FROM controls c
    LEFT JOIN soa_entries se ON se.control_id = c.id;

-- ── Audit, in the new words ──────────────────────────────────────────────────
-- Replaces the controls branch of fn_audit_judgement (v192), which said "rated 3
-- of 5". That branch is left in place, unused.
CREATE FUNCTION cirks_resistance_words(level SMALLINT, supporting BOOLEAN) RETURNS TEXT
  LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN supporting THEN 'supporting (does not resist attacks itself)'
              WHEN level IS NULL THEN 'not rated'
              ELSE format('resists attacks up to %s (%s)',
                          (ARRAY['Minimal', 'Intermediate', 'Advanced', 'Expert', 'State-level'])[level], level) END
$$;

CREATE FUNCTION fn_audit_control_resistance() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  diff  JSONB := cirks_audit_diff(to_jsonb(OLD), to_jsonb(NEW),
                                  ARRAY['effectiveness', 'effectiveness_supporting', 'effectiveness_notes']);
  parts TEXT[] := '{}';
BEGIN
  IF diff = '{}'::jsonb THEN RETURN NULL; END IF;
  IF diff ? 'effectiveness' OR diff ? 'effectiveness_supporting' THEN
    parts := parts || format('%s → %s',
      cirks_resistance_words(OLD.effectiveness, OLD.effectiveness_supporting),
      cirks_resistance_words(NEW.effectiveness, NEW.effectiveness_supporting));
  END IF;
  IF diff ? 'effectiveness_notes' THEN
    parts := parts || format('reason: %s', COALESCE(nullif(rtrim(btrim(NEW.effectiveness_notes), '.'), ''), 'none'));
  END IF;
  PERFORM cirks_audit_write('controls', NEW.id, cirks_audit_control_label(NEW.id), 'rate_control', diff,
    format('Control objective %s: %s.', cirks_audit_control_label(NEW.id), array_to_string(parts, '; ')));
  RETURN NULL;
END $$;

DROP TRIGGER z_audit_judgement ON controls;
CREATE TRIGGER z_audit_resistance AFTER UPDATE OF effectiveness, effectiveness_supporting, effectiveness_notes ON controls
  FOR EACH ROW EXECUTE FUNCTION fn_audit_control_resistance();

-- ── Clear the maturity ratings, leaving the record of each ──────────────────
-- The trigger cannot word the old value in the new scale, so the narrative is
-- written here instead, before the clear, with the COBIT word it meant.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT id, effectiveness, effectiveness_notes FROM controls
            WHERE effectiveness IS NOT NULL OR effectiveness_notes IS NOT NULL LOOP
    PERFORM cirks_audit_write('controls', c.id, cirks_audit_control_label(c.id), 'rate_control',
      jsonb_build_object('effectiveness', jsonb_build_object('from', c.effectiveness, 'to', NULL),
                         'effectiveness_notes', jsonb_build_object('from', c.effectiveness_notes, 'to', NULL)),
      format('Control objective %s: maturity rating %s cleared when ratings changed to how capable an attacker must be (v196); reason it carried: %s.',
             cirks_audit_control_label(c.id),
             COALESCE(format('%s (%s)', c.effectiveness,
                             (ARRAY['Initial', 'Repeatable', 'Defined', 'Managed', 'Optimising'])[c.effectiveness]), 'none'),
             COALESCE(nullif(rtrim(btrim(c.effectiveness_notes), '.'), ''), 'none')));
  END LOOP;
END $$;

ALTER TABLE controls DISABLE TRIGGER z_audit_resistance;
UPDATE controls SET effectiveness = NULL, effectiveness_notes = NULL, rated_by = NULL, rated_at = NULL
 WHERE effectiveness IS NOT NULL OR effectiveness_notes IS NOT NULL;
ALTER TABLE controls ENABLE TRIGGER z_audit_resistance;
