-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v192: ratings, impact-table levels and risk judgements are audited, by
-- trigger (H-15 4b, the remainder).
--
-- Who rated this control 2, who said this asset is a 4 against the finance
-- table, who rewrote level 3 of that table, who judged that MFA brings this
-- risk's likelihood down to 2, who set its inherent likelihood or decided to
-- accept it: until now none of it reached audit_log. The routes UPDATE
-- directly, so the answer was a timestamp and a "rated_by" column holding the
-- LAST person only, with no earlier value. These are the inputs every score is
-- computed from; an ISO 27001 auditor (A.8.15, A.5.28) expects each change to
-- be attributable, from what, to what.
--
-- Triggers, as for accountability (v106), SoA decisions (v131) and access
-- control (v190): every writer is covered, the acting person comes from
-- `cirks.actor_id` (db/pool.js withActor), and a change made outside the app is
-- still recorded, marked as such.
--
-- Audited — the values a PERSON sets:
--   controls                  effectiveness and its notes (the rating)
--   risk_control_probability  the judged likelihood once a control is in place
--   risks                     inherent likelihood, treatment decision, "no
--                             action required", the rationales, review date,
--                             the asset named
--   asset_impact_ratings      an asset's rating against an impact table
--   impact_tables             name, description, scope, owning department,
--                             published, mandatory, reputational; made, removed
--   impact_table_bil_levels,
--   impact_table_cia_levels   a level's statement, when one is written or changed
--
-- Not audited — values DERIVED from those (risk scores, current probability,
-- an asset's or system's C/I/A): they follow from the audited inputs, and a
-- residual change is already traced with its source in risk_residual_history.
-- Validation, return and retirement of a risk were audited by their routes and
-- stay so. Empty skeleton rows (a new table's blank levels, a table linked to an
-- asset but not yet rated) are not decisions and write nothing; a level row
-- removed with its table writes nothing either — the table's removal is the row.

-- An objective's label, the way the app shows it (v162: shipped CIRKS reference,
-- else first mapped standard, else none).
CREATE FUNCTION cirks_audit_control_label(p UUID) RETURNS TEXT
  LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
           (SELECT r.framework_ref FROM v_control_reference r WHERE r.control_id = c.id LIMIT 1) || ' — ', '')
         || c.title
    FROM controls c WHERE c.id = p
$$;

-- A risk's label: the threat on the system it is about.
CREATE FUNCTION cirks_audit_risk_label(p UUID) RETURNS TEXT
  LANGUAGE sql STABLE AS $$
  SELECT COALESCE(t.name, 'a threat') || ' on ' || COALESCE(s.name, 'a system')
    FROM risks r
    LEFT JOIN threats t ON t.id = r.threat_id
    LEFT JOIN systems s ON s.id = r.system_id
   WHERE r.id = p
$$;

-- One audit row, attributed as every trigger here attributes it.
CREATE FUNCTION cirks_audit_write(
  p_entity_type TEXT, p_entity_id UUID, p_label TEXT, p_action audit_action,
  p_changes JSONB, p_what TEXT) RETURNS void
  LANGUAGE plpgsql AS $$
DECLARE
  actor      UUID := cirks_audit_actor();
  actor_name TEXT;
  actor_role user_role;
  one_key    TEXT;
BEGIN
  SELECT full_name, role INTO actor_name, actor_role FROM users WHERE id = actor;
  IF jsonb_typeof(p_changes) = 'object' AND jsonb_object_keys_count(p_changes) = 1 THEN
    SELECT k INTO one_key FROM jsonb_object_keys(p_changes) AS t(k);
  END IF;
  INSERT INTO audit_log (user_id, user_name, user_role, entity_type, entity_id, entity_label,
                         action, field_name, old_value, new_value, changes, human_narrative)
  VALUES (actor, COALESCE(actor_name, 'unattributed'), actor_role, p_entity_type, p_entity_id, p_label,
          p_action, one_key, p_changes -> one_key ->> 'from', p_changes -> one_key ->> 'to', p_changes,
          p_what || CASE WHEN actor IS NULL
                         THEN ' (no acting user recorded — changed outside the application)'
                         ELSE format(' (by %s)', actor_name) END);
END $$;

-- The fields in `cols` that differ between o and n, as {col: {from, to}}.
CREATE FUNCTION cirks_audit_diff(o JSONB, n JSONB, cols TEXT[]) RETURNS JSONB
  LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_object_agg(c, jsonb_build_object('from', o ->> c, 'to', n ->> c)), '{}'::jsonb)
    FROM unnest(cols) AS c
   WHERE (o -> c) IS DISTINCT FROM (n -> c)
$$;

-- "C 3 → 2, I 2 → 2"-style, for a likelihood or level triple. A missing value is "—".
CREATE FUNCTION cirks_audit_cia(o JSONB, n JSONB, pfx TEXT, sfx TEXT) RETURNS TEXT
  LANGUAGE sql IMMUTABLE AS $$
  SELECT string_agg(
           upper(d) || ' ' ||
           CASE WHEN o IS NULL THEN COALESCE(n ->> (pfx || d || sfx), '—')
                WHEN n IS NULL THEN COALESCE(o ->> (pfx || d || sfx), '—')
                WHEN (o -> (pfx || d || sfx)) IS NOT DISTINCT FROM (n -> (pfx || d || sfx))
                  THEN COALESCE(n ->> (pfx || d || sfx), '—')
                ELSE COALESCE(o ->> (pfx || d || sfx), '—') || ' → ' || COALESCE(n ->> (pfx || d || sfx), '—') END,
           ', ' ORDER BY ord)
    FROM (VALUES ('c', 1), ('i', 2), ('a', 3)) AS v(d, ord)
$$;

CREATE FUNCTION fn_audit_judgement() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  o     JSONB := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  n     JSONB := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  r     JSONB := COALESCE(n, o);
  diff  JSONB;
  parts TEXT[] := '{}';
  act   audit_action := (CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'DELETE' THEN 'delete' ELSE 'update' END)::audit_action;
  label TEXT;
  tname TEXT;
  lvl   TEXT;
BEGIN
  -- ── A control objective's rating ──────────────────────────────────────────
  IF TG_TABLE_NAME = 'controls' THEN
    diff := cirks_audit_diff(o, n, ARRAY['effectiveness', 'effectiveness_notes']);
    IF diff = '{}'::jsonb THEN RETURN NULL; END IF;
    label := cirks_audit_control_label(NEW.id);
    IF diff ? 'effectiveness' THEN
      parts := parts || CASE WHEN OLD.effectiveness IS NULL THEN format('rated %s of 5', NEW.effectiveness)
                             WHEN NEW.effectiveness IS NULL THEN format('rating cleared (was %s)', OLD.effectiveness)
                             ELSE format('rating %s → %s of 5', OLD.effectiveness, NEW.effectiveness) END;
    END IF;
    IF diff ? 'effectiveness_notes' THEN
      parts := parts || format('reason: %s', COALESCE(nullif(btrim(NEW.effectiveness_notes), ''), 'none'));
    END IF;
    PERFORM cirks_audit_write('controls', NEW.id, label, 'rate_control', diff,
      format('Control objective %s: %s.', label, array_to_string(parts, '; ')));

  -- ── The judged likelihood with a control in place, on one risk ────────────
  ELSIF TG_TABLE_NAME = 'risk_control_probability' THEN
    IF TG_OP = 'UPDATE' THEN
      diff := cirks_audit_diff(o, n, ARRAY['probability_c', 'probability_i', 'probability_a']);
      IF diff = '{}'::jsonb THEN RETURN NULL; END IF;
    ELSE
      diff := jsonb_build_object(CASE TG_OP WHEN 'INSERT' THEN 'judged' ELSE 'removed' END,
                                 jsonb_build_object('from', o, 'to', n));
    END IF;
    label := cirks_audit_risk_label((r ->> 'risk_id')::uuid);
    PERFORM cirks_audit_write('risks', (r ->> 'risk_id')::uuid, label, act, diff,
      format('Risk %s: %s once %s is in place: %s.', label,
             CASE TG_OP WHEN 'INSERT' THEN 'likelihood judged' WHEN 'DELETE' THEN 'judgement removed of the likelihood'
                        ELSE 'likelihood rejudged' END,
             cirks_audit_control_label((r ->> 'control_id')::uuid),
             CASE WHEN TG_OP = 'DELETE' THEN 'was ' ELSE '' END || cirks_audit_cia(o, n, 'probability_', '')));

  -- ── A risk's own judgements ───────────────────────────────────────────────
  ELSIF TG_TABLE_NAME = 'risks' THEN
    diff := cirks_audit_diff(o, n, ARRAY[
      'inherent_probability_c', 'inherent_probability_i', 'inherent_probability_a',
      'treatment_decision', 'no_action_required', 'rationale', 'inherent_probability_rationale',
      'inherent_impact_rationale', 'residual_probability_rationale', 'review_date', 'asset_id']);
    IF diff = '{}'::jsonb THEN RETURN NULL; END IF;
    label := cirks_audit_risk_label(NEW.id);
    IF diff ?| ARRAY['inherent_probability_c', 'inherent_probability_i', 'inherent_probability_a'] THEN
      parts := parts || ('inherent likelihood ' || cirks_audit_cia(o, n, 'inherent_probability_', ''));
    END IF;
    IF diff ? 'treatment_decision' THEN
      parts := parts || format('treatment %s → %s', COALESCE(OLD.treatment_decision::text, 'not decided'),
                                                    COALESCE(NEW.treatment_decision::text, 'not decided'));
    END IF;
    IF diff ? 'no_action_required' THEN
      parts := parts || CASE WHEN NEW.no_action_required THEN 'marked no action required'
                             ELSE 'no longer marked no action required' END;
    END IF;
    IF diff ?| ARRAY['rationale', 'inherent_probability_rationale', 'inherent_impact_rationale', 'residual_probability_rationale'] THEN
      parts := parts || ('reasoning rewritten (' || (
        SELECT string_agg(CASE k WHEN 'rationale' THEN 'the risk' WHEN 'inherent_probability_rationale' THEN 'inherent likelihood'
                                 WHEN 'inherent_impact_rationale' THEN 'impact' ELSE 'residual likelihood' END, ', ')
          FROM jsonb_object_keys(diff) AS t(k)
         WHERE k IN ('rationale', 'inherent_probability_rationale', 'inherent_impact_rationale', 'residual_probability_rationale')) || ')');
    END IF;
    IF diff ? 'review_date' THEN
      parts := parts || format('review date %s → %s', COALESCE(OLD.review_date::text, 'none'), COALESCE(NEW.review_date::text, 'none'));
    END IF;
    IF diff ? 'asset_id' THEN
      parts := parts || format('asset %s → %s',
        COALESCE((SELECT name FROM information_assets WHERE id = OLD.asset_id), 'none'),
        COALESCE((SELECT name FROM information_assets WHERE id = NEW.asset_id), 'none'));
    END IF;
    PERFORM cirks_audit_write('risks', NEW.id, label, 'update', diff,
      format('Risk %s: %s.', label, array_to_string(parts, '; ')));

  -- ── An asset's rating against an impact table ─────────────────────────────
  ELSIF TG_TABLE_NAME = 'asset_impact_ratings' THEN
    IF TG_OP = 'UPDATE' THEN
      diff := cirks_audit_diff(o, n, ARRAY['rated_level', 'c_level', 'i_level', 'a_level', 'c_dropped', 'i_dropped', 'a_dropped']);
      IF diff = '{}'::jsonb THEN RETURN NULL; END IF;
    ELSIF (r ->> 'rated_level') IS NULL THEN
      RETURN NULL;                                     -- linked, never rated: nothing was judged
    ELSE
      diff := jsonb_build_object(CASE TG_OP WHEN 'INSERT' THEN 'rated' ELSE 'removed' END,
                                 jsonb_build_object('from', o, 'to', n));
    END IF;
    label := (SELECT name FROM information_assets WHERE id = (r ->> 'asset_id')::uuid);
    tname := (SELECT name FROM impact_tables WHERE id = (r ->> 'impact_table_id')::int);
    PERFORM cirks_audit_write('information_assets', (r ->> 'asset_id')::uuid, label, act, diff,
      format('Information asset %s, rated against %s: %s%s.', COALESCE(label, r ->> 'asset_id'),
             COALESCE('"' || tname || '"', 'an impact table now removed'),
             CASE WHEN TG_OP = 'DELETE' THEN 'rating removed (was level ' || (o ->> 'rated_level') || ')'
                  WHEN TG_OP = 'INSERT' OR (o ->> 'rated_level') IS NULL THEN 'level ' || (n ->> 'rated_level')
                  WHEN (o -> 'rated_level') IS DISTINCT FROM (n -> 'rated_level')
                    THEN 'level ' || (o ->> 'rated_level') || ' → ' || (n ->> 'rated_level')
                  ELSE 'level ' || (n ->> 'rated_level') END,
             CASE WHEN TG_OP <> 'DELETE' AND (n ->> 'c_level' IS NOT NULL OR n ->> 'i_level' IS NOT NULL OR n ->> 'a_level' IS NOT NULL
                                              OR (TG_OP = 'UPDATE' AND cirks_audit_diff(o, n, ARRAY['c_level', 'i_level', 'a_level']) <> '{}'::jsonb))
                  THEN '; set by dimension ' || cirks_audit_cia(o, n, '', '_level') ELSE '' END
             || CASE WHEN (TG_OP = 'UPDATE' AND cirks_audit_diff(o, n, ARRAY['c_dropped', 'i_dropped', 'a_dropped']) <> '{}'::jsonb)
                       OR (TG_OP = 'INSERT' AND (NEW.c_dropped OR NEW.i_dropped OR NEW.a_dropped))
                     THEN '; dimensions left out: ' || COALESCE(nullif(concat_ws(', ',
                            CASE WHEN NEW.c_dropped THEN 'C' END, CASE WHEN NEW.i_dropped THEN 'I' END,
                            CASE WHEN NEW.a_dropped THEN 'A' END), ''), 'none') ELSE '' END));

  -- ── An impact table ───────────────────────────────────────────────────────
  ELSIF TG_TABLE_NAME = 'impact_tables' THEN
    label := r ->> 'name';
    IF TG_OP = 'INSERT' THEN
      diff := jsonb_build_object('created', jsonb_build_object('from', NULL, 'to', n - 'updated_at'));
      parts := ARRAY[format('made, %s scope, owned by %s', NEW.scope,
                            COALESCE((SELECT name FROM departments WHERE id = NEW.department_id), 'no department'))];
    ELSIF TG_OP = 'DELETE' THEN
      diff := jsonb_build_object('removed', jsonb_build_object('from', o - 'updated_at', 'to', NULL));
      parts := ARRAY['removed, with every rating against it'];
    ELSE
      diff := cirks_audit_diff(o, n, ARRAY['name', 'description', 'scope', 'department_id', 'published_at', 'mandatory', 'is_reputational']);
      IF diff = '{}'::jsonb THEN RETURN NULL; END IF;
      IF diff ? 'name' THEN parts := parts || format('renamed from "%s"', OLD.name); END IF;
      IF diff ? 'description' THEN parts := parts || 'description rewritten'::text; END IF;
      IF diff ? 'scope' THEN parts := parts || format('scope %s → %s', OLD.scope, NEW.scope); END IF;
      IF diff ? 'department_id' THEN
        parts := parts || format('owner %s → %s',
          COALESCE((SELECT name FROM departments WHERE id = OLD.department_id), 'no department'),
          COALESCE((SELECT name FROM departments WHERE id = NEW.department_id), 'no department'));
      END IF;
      IF diff ? 'published_at' THEN
        parts := parts || CASE WHEN NEW.published_at IS NULL THEN 'unpublished, so its levels can be edited'
                               ELSE 'published: its levels are fixed' END;
      END IF;
      IF diff ? 'mandatory' THEN
        parts := parts || CASE WHEN NEW.mandatory THEN 'made mandatory' ELSE 'no longer mandatory' END;
      END IF;
      IF diff ? 'is_reputational' THEN
        parts := parts || CASE WHEN NEW.is_reputational THEN 'marked as reputational' ELSE 'no longer counted as reputational' END;
      END IF;
    END IF;
    PERFORM cirks_audit_write('impact_tables', NULL, label, act, diff,
      format('Impact table "%s": %s.', label, array_to_string(parts, '; ')));

  -- ── A level's statement in an impact table ────────────────────────────────
  ELSE
    IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;     -- removed with its table, audited there
    IF btrim(COALESCE(o ->> 'statement', '')) = btrim(COALESCE(n ->> 'statement', '')) THEN RETURN NULL; END IF;
    tname := (SELECT name FROM impact_tables WHERE id = (n ->> 'impact_table_id')::int);
    lvl := CASE WHEN TG_TABLE_NAME = 'impact_table_bil_levels' THEN format('level %s', n ->> 'level')
                ELSE format('level %s, %s', n ->> 'level',
                            CASE n ->> 'dimension' WHEN 'c' THEN 'confidentiality' WHEN 'i' THEN 'integrity' ELSE 'availability' END) END;
    diff := jsonb_build_object('statement', jsonb_build_object('from', o ->> 'statement', 'to', n ->> 'statement'));
    PERFORM cirks_audit_write('impact_tables', NULL, tname, act, diff,
      format('Impact table "%s", %s: %s.', tname, lvl,
             CASE WHEN btrim(COALESCE(n ->> 'statement', '')) = '' THEN 'statement cleared'
                  WHEN btrim(COALESCE(o ->> 'statement', '')) = '' THEN format('written: "%s"', left(n ->> 'statement', 200))
                  ELSE format('rewritten: "%s"', left(n ->> 'statement', 200)) END));
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER z_audit_judgement AFTER UPDATE OF effectiveness, effectiveness_notes ON controls
  FOR EACH ROW EXECUTE FUNCTION fn_audit_judgement();
CREATE TRIGGER z_audit_judgement AFTER INSERT OR UPDATE OR DELETE ON risk_control_probability
  FOR EACH ROW EXECUTE FUNCTION fn_audit_judgement();
CREATE TRIGGER z_audit_judgement AFTER UPDATE ON risks
  FOR EACH ROW EXECUTE FUNCTION fn_audit_judgement();
CREATE TRIGGER z_audit_judgement AFTER INSERT OR UPDATE OR DELETE ON asset_impact_ratings
  FOR EACH ROW EXECUTE FUNCTION fn_audit_judgement();
CREATE TRIGGER z_audit_judgement AFTER INSERT OR UPDATE OR DELETE ON impact_tables
  FOR EACH ROW EXECUTE FUNCTION fn_audit_judgement();
CREATE TRIGGER z_audit_judgement AFTER INSERT OR UPDATE OR DELETE ON impact_table_bil_levels
  FOR EACH ROW EXECUTE FUNCTION fn_audit_judgement();
CREATE TRIGGER z_audit_judgement AFTER INSERT OR UPDATE OR DELETE ON impact_table_cia_levels
  FOR EACH ROW EXECUTE FUNCTION fn_audit_judgement();

COMMENT ON FUNCTION fn_audit_judgement() IS
  'H-15 4b (v192): ratings, impact-table levels and risk judgements written to audit_log with the acting person (cirks.actor_id), from what, to what.';
