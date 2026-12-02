-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v191: decision records cannot be rewritten by the app (H-16 step 3).
--
-- A risk or finding acceptance, an accepted security action and issued minutes
-- are evidence of a decision: who decided what, when, on what basis. The app
-- already refuses to change them once made (409s in the routes); from here the
-- database refuses too, for the app's role, so a bug or a taken-over app cannot
-- quietly rewrite them.
--
-- Two mechanisms, the plainest that holds:
--   - privileges (db/grant-app-role.sql): the app role cannot delete any of
--     these records, and may UPDATE only the columns it legitimately changes
--     after the fact — an acceptance's status, revocation, notes and escalation;
--     an action item's owner, comment and target (while proposed) and its
--     completion or withdrawal; the risk baseline taken at acceptance.
--   - triggers below, for the rules that depend on the record's state.
--
-- The triggers bind the app's role, not the schema owner: migrations, the
-- training dataset builder (which dates its history) and a deliberate repair
-- run as the owner, exactly as privileges would let them. Where the app runs
-- as the owner (a developer's machine, H-01 off) they do nothing; every
-- install from INSTALL.md runs it as cirks_app.
--
-- No functions the app must call, and no actor checks: the database cannot tell
-- who is acting (H-16, 2026-11-27).
--
-- Board tolerances are deliberately not here: they are current settings, meant
-- to be changed, and every change is audited with its reason (v169).

-- TRUE when the current role is NOT the owner of the table (or a member of it):
-- i.e. the app's restricted role. Superusers count as owners.
CREATE FUNCTION cirks_restricted_writer(rel oid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = rel), 'MEMBER')
$$;

CREATE FUNCTION cirks_refuse_change(msg TEXT) RETURNS void
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'object_not_in_prerequisite_state', MESSAGE = msg,
    HINT = 'A decision record is changed only by a new decision (H-16, v191).';
END $$;

-- ── Acceptances (exceptions) ────────────────────────────────────────────────
-- Forward only: active → expired, renewed or revoked; expired → renewed or
-- revoked. A renewed or revoked acceptance never changes again.
CREATE FUNCTION fn_freeze_exception() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT cirks_restricted_writer(TG_RELID) THEN RETURN NEW; END IF;
  IF OLD.status IN ('renewed', 'revoked') THEN
    PERFORM cirks_refuse_change(format('This acceptance was %s on %s and cannot be changed.', OLD.status, to_char(OLD.updated_at, 'YYYY-MM-DD')));
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'active'  AND NEW.status IN ('expired', 'renewed', 'revoked'))
    OR (OLD.status = 'expired' AND NEW.status IN ('renewed', 'revoked'))) THEN
    PERFORM cirks_refuse_change(format('An acceptance cannot go from %s to %s.', OLD.status, NEW.status));
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER z_freeze_exception BEFORE UPDATE ON exceptions
  FOR EACH ROW EXECUTE FUNCTION fn_freeze_exception();

-- ── Accepted security actions ───────────────────────────────────────────────
-- Accepting fixes the acceptance stamp; the action never returns to proposed.
CREATE FUNCTION fn_freeze_security_action() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT cirks_restricted_writer(TG_RELID) THEN RETURN NEW; END IF;
  IF OLD.accepted_at IS NOT NULL AND (NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
                                      OR NEW.accepted_by IS DISTINCT FROM OLD.accepted_by) THEN
    PERFORM cirks_refuse_change('Who accepted this action, and when, cannot be changed.');
  END IF;
  IF OLD.status <> 'proposed' AND NEW.status = 'proposed' THEN
    PERFORM cirks_refuse_change('An accepted action cannot go back to proposed.');
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER z_freeze_security_action BEFORE UPDATE ON security_actions
  FOR EACH ROW EXECUTE FUNCTION fn_freeze_security_action();

-- An accepted action's items are fixed: none added, the owner, comment and
-- target no longer change (the columns the app may otherwise write), and a
-- completed or withdrawn item is final.
CREATE FUNCTION fn_freeze_security_action_item() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE st treatment_status;
BEGIN
  IF NOT cirks_restricted_writer(TG_RELID) THEN RETURN NEW; END IF;
  SELECT status INTO st FROM security_actions WHERE id = NEW.action_id;
  IF st IS DISTINCT FROM 'proposed' THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM cirks_refuse_change('Items cannot be added to an action once it has been accepted.');
    END IF;
    IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id OR NEW.comment IS DISTINCT FROM OLD.comment
       OR NEW.target_p_c IS DISTINCT FROM OLD.target_p_c OR NEW.target_p_i IS DISTINCT FROM OLD.target_p_i
       OR NEW.target_p_a IS DISTINCT FROM OLD.target_p_a THEN
      PERFORM cirks_refuse_change('An accepted action''s items are fixed: owner, comment and target cannot be changed.');
    END IF;
    IF OLD.status IN ('completed', 'withdrawn') AND (NEW.status IS DISTINCT FROM OLD.status
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.completed_by IS DISTINCT FROM OLD.completed_by
       OR NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at OR NEW.withdrawn_by IS DISTINCT FROM OLD.withdrawn_by) THEN
      PERFORM cirks_refuse_change(format('This item was %s and cannot be changed.', OLD.status));
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER z_freeze_security_action_item BEFORE INSERT OR UPDATE ON security_action_items
  FOR EACH ROW EXECUTE FUNCTION fn_freeze_security_action_item();

-- The risk's score when the action was accepted is the baseline progress is
-- measured from: written once.
CREATE FUNCTION fn_freeze_action_baseline() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT cirks_restricted_writer(TG_RELID) THEN RETURN NEW; END IF;
  IF OLD.baseline_risk_score IS NOT NULL AND (NEW.baseline_risk_score IS DISTINCT FROM OLD.baseline_risk_score
     OR NEW.baseline_risk_c IS DISTINCT FROM OLD.baseline_risk_c OR NEW.baseline_risk_i IS DISTINCT FROM OLD.baseline_risk_i
     OR NEW.baseline_risk_a IS DISTINCT FROM OLD.baseline_risk_a) THEN
    PERFORM cirks_refuse_change('The risk''s score when the action was accepted cannot be changed.');
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER z_freeze_action_baseline BEFORE UPDATE ON security_action_risks
  FOR EACH ROW EXECUTE FUNCTION fn_freeze_action_baseline();

-- ── Issued minutes ──────────────────────────────────────────────────────────
-- "Issued minutes are never amended" (SWG policy): once minutes_issued_at is
-- set, the meeting, its agenda and decisions, its attendees and attachments are
-- sealed. Errata go on the next meeting's minutes. The one change allowed is an
-- attendee's last view of the pack, which records reading, not deciding.
CREATE FUNCTION fn_freeze_issued_meeting() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  mid    UUID;
  issued TIMESTAMPTZ;
BEGIN
  IF NOT cirks_restricted_writer(TG_RELID) THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_TABLE_NAME = 'working_group_meetings' THEN
    issued := OLD.minutes_issued_at;
  ELSE
    mid := CASE WHEN TG_OP = 'INSERT' THEN NEW.meeting_id ELSE OLD.meeting_id END;
    SELECT minutes_issued_at INTO issued FROM working_group_meetings WHERE id = mid;
    IF TG_OP = 'UPDATE' AND NEW.meeting_id IS DISTINCT FROM OLD.meeting_id AND issued IS NULL THEN
      SELECT minutes_issued_at INTO issued FROM working_group_meetings WHERE id = NEW.meeting_id;
    END IF;
  END IF;
  IF issued IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_TABLE_NAME = 'meeting_attendees' AND TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'last_viewed_pack_at') = (to_jsonb(OLD) - 'last_viewed_pack_at') THEN
    RETURN NEW;
  END IF;
  PERFORM cirks_refuse_change(format('The minutes of this meeting were issued on %s and are sealed.', to_char(issued, 'YYYY-MM-DD')));
  RETURN NULL;
END $$;

CREATE TRIGGER z_freeze_issued_meeting BEFORE UPDATE OR DELETE ON working_group_meetings
  FOR EACH ROW EXECUTE FUNCTION fn_freeze_issued_meeting();
CREATE TRIGGER z_freeze_issued_meeting BEFORE INSERT OR UPDATE OR DELETE ON meeting_agenda_items
  FOR EACH ROW EXECUTE FUNCTION fn_freeze_issued_meeting();
CREATE TRIGGER z_freeze_issued_meeting BEFORE INSERT OR UPDATE OR DELETE ON meeting_attendees
  FOR EACH ROW EXECUTE FUNCTION fn_freeze_issued_meeting();
CREATE TRIGGER z_freeze_issued_meeting BEFORE INSERT OR UPDATE OR DELETE ON meeting_attachments
  FOR EACH ROW EXECUTE FUNCTION fn_freeze_issued_meeting();

COMMENT ON FUNCTION cirks_restricted_writer(oid) IS
  'H-16 step 3 (v191): TRUE for a role that does not own the table — the app''s restricted role. Freeze triggers bind only it.';
