-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v190: every change to access control is audited, by trigger (H-16 step 2;
-- owner, 2026-11-26: "access control first"; reworked 2026-11-27).
--
-- Who may do what — role permissions, extra roles, a person's account, role,
-- department, active flag and password, department isolation, machine API keys
-- — is where one quiet write hands an attacker more power. Until now most of it
-- was not audited at all: a permission granted, an account made an admin, an
-- API key minted left no audit row.
--
-- Triggers, as for accountability (v106) and SoA decisions (v131): they fire
-- for every writer — the API, a script, someone in psql — so no path is
-- missed. The acting person comes from `cirks.actor_id`, which the app sets
-- with db/pool.js withActor(); a change made outside the app is still recorded,
-- marked as such.
--
-- First built as SECURITY DEFINER functions the app role had to call, with the
-- tables closed to it. Turned down by the owner on 2026-11-27: the database
-- trusts the actor id the app passes, so a taken-over app names an
-- administrator and passes every check — the functions guarded against app
-- bugs, not attackers, at the cost of every rule written twice (JavaScript and
-- PL/pgSQL). What they gave that mattered — every change audited — triggers
-- give, more simply. Do not rebuild them without reading H-16.
--
-- Already audited by their routes, with the reason given, and so not here: SoD
-- rules (v186), two-factor required (v187), two-factor set up, switched off and
-- reset, the risk appetite (v171), lifting a sign-in hold (v188).
--
-- Also (db/grant-app-role.sql): approved SoA versions, recorded decision views
-- and the monthly metric snapshots can be added to but not rewritten or removed
-- by the app role, as audit_log in step 1. And every SECURITY DEFINER function
-- looks names up with pg_temp LAST, so a temporary table made by the caller
-- cannot stand in for a real one; two v1-era functions had no search_path.

CREATE FUNCTION fn_audit_access_control() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  actor      UUID := cirks_audit_actor();
  actor_name TEXT;
  actor_role user_role;
  o          JSONB := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  n          JSONB := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  r          JSONB := COALESCE(n, o);
  diff       JSONB := '{}'::jsonb;
  parts      TEXT[] := '{}';
  col        TEXT;
  ent_id     UUID;
  label      TEXT;
  act        audit_action := (CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'DELETE' THEN 'delete' ELSE 'update' END)::audit_action;
  what       TEXT;
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    ent_id := (r->>'id')::uuid;
    label  := r->>'full_name';
    IF TG_OP = 'INSERT' THEN
      what := format('Account created for %s (%s), role %s, %s.', label, n->>'email', n->>'role',
                     COALESCE('department ' || (SELECT name FROM departments WHERE id = (n->>'department_id')::uuid), 'no department'));
    ELSIF TG_OP = 'DELETE' THEN
      what := format('Account of %s (%s) removed.', label, o->>'email');
    ELSE
      FOREACH col IN ARRAY ARRAY['email', 'full_name', 'role', 'department_id', 'is_active'] LOOP
        IF o->col IS DISTINCT FROM n->col THEN
          diff := diff || jsonb_build_object(col, jsonb_build_object('from', o->>col, 'to', n->>col));
          parts := parts || CASE col
            WHEN 'role' THEN format('role changed from %s to %s', o->>col, n->>col)
            WHEN 'is_active' THEN CASE WHEN (n->>col)::boolean THEN 'account reactivated' ELSE 'account deactivated' END
            WHEN 'department_id' THEN format('moved from %s to %s',
              COALESCE((SELECT name FROM departments WHERE id = (o->>col)::uuid), 'no department'),
              COALESCE((SELECT name FROM departments WHERE id = (n->>col)::uuid), 'no department'))
            WHEN 'full_name' THEN format('name changed from %s', o->>col)
            ELSE format('email changed from %s to %s', o->>col, n->>col) END;
        END IF;
      END LOOP;
      IF o->'password_hash' IS DISTINCT FROM n->'password_hash' THEN
        diff := diff || '{"password_hash": "changed"}'::jsonb;    -- never the hash itself
        parts := parts || 'password set'::text;
      END IF;
      IF diff = '{}'::jsonb THEN RETURN NULL; END IF;               -- sign-in times, settings, two-factor (audited by its routes)
      what := format('%s: %s.', label, array_to_string(parts, '; '));
    END IF;

  ELSIF TG_TABLE_NAME = 'user_roles' THEN
    ent_id := (r->>'user_id')::uuid;
    label  := cirks_audit_person(ent_id);
    act    := (CASE TG_OP WHEN 'INSERT' THEN 'grant_additional_role' ELSE 'revoke_additional_role' END)::audit_action;
    what   := CASE TG_OP WHEN 'INSERT' THEN format('%s given the additional role %s.', label, r->>'role')
                         ELSE format('The additional role %s taken away from %s.', r->>'role', label) END;
    diff   := jsonb_build_object('role', r->>'role');

  ELSIF TG_TABLE_NAME = 'role_permissions' THEN
    label := r->>'role';
    IF TG_OP = 'UPDATE' THEN
      IF o->'scope' IS NOT DISTINCT FROM n->'scope' AND o->'capability_key' IS NOT DISTINCT FROM n->'capability_key' THEN RETURN NULL; END IF;
      what := format('The %s role''s %s permission changed from %s to %s.', label, n->>'capability_key',
                     replace(o->>'scope', '_', ' '), replace(n->>'scope', '_', ' '));
    ELSE
      what := format('The %s role %s the %s permission (%s).', label,
                     CASE TG_OP WHEN 'INSERT' THEN 'was given' ELSE 'lost' END,
                     r->>'capability_key', replace(r->>'scope', '_', ' '));
    END IF;
    diff := jsonb_build_object('capability_key', r->>'capability_key', 'scope', r->>'scope');

  ELSIF TG_TABLE_NAME = 'api_keys' THEN
    ent_id := (r->>'id')::uuid;
    label  := r->>'label';
    IF TG_OP = 'INSERT' THEN
      what := format('API key "%s" (%s…) created for %s, %s.', label, n->>'key_prefix', n->>'role',
                     COALESCE('expiring ' || to_char((n->>'expires_at')::timestamptz, 'YYYY-MM-DD'), 'with no expiry'));
    ELSIF TG_OP = 'DELETE' THEN
      what := format('API key "%s" (%s…) removed.', label, o->>'key_prefix');
    ELSIF o->'revoked_at' IS DISTINCT FROM n->'revoked_at' OR o->'role' IS DISTINCT FROM n->'role'
          OR o->'expires_at' IS DISTINCT FROM n->'expires_at' OR o->'key_hash' IS DISTINCT FROM n->'key_hash' THEN
      what := format('API key "%s" (%s…) %s.', label, n->>'key_prefix',
                     CASE WHEN n->>'revoked_at' IS NOT NULL AND o->>'revoked_at' IS NULL THEN 'revoked: it no longer works'
                          ELSE 'changed' END);
    ELSE
      RETURN NULL;                                                   -- last used
    END IF;

  ELSIF TG_TABLE_NAME = 'org_config' THEN
    IF o->'department_isolation' IS NOT DISTINCT FROM n->'department_isolation' THEN RETURN NULL; END IF;
    label := 'Department isolation';
    what  := format('Department isolation switched %s.', CASE WHEN (n->>'department_isolation')::boolean THEN 'on' ELSE 'off' END);
    diff  := jsonb_build_object('department_isolation', jsonb_build_object('from', o->'department_isolation', 'to', n->'department_isolation'));
  END IF;

  SELECT full_name, role INTO actor_name, actor_role FROM users WHERE id = actor;
  INSERT INTO audit_log (user_id, user_name, user_role, entity_type, entity_id, entity_label, action, changes, human_narrative)
  VALUES (actor, COALESCE(actor_name, 'unattributed'), actor_role, TG_TABLE_NAME, ent_id, label, act,
          NULLIF(diff, '{}'::jsonb),
          what || CASE WHEN actor IS NULL THEN ' (no acting user recorded — changed outside the application)'
                       ELSE format(' (by %s)', actor_name) END);
  RETURN NULL;
END $$;

COMMENT ON FUNCTION fn_audit_access_control() IS
  'H-16 step 2 (v190): writes an audit_log row for each change to an account, an extra role, a role permission, '
  'an API key or department isolation. Records the change even with no acting user set (direct SQL).';

CREATE TRIGGER z_audit_access_control AFTER INSERT OR UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_audit_access_control();
CREATE TRIGGER z_audit_access_control AFTER INSERT OR DELETE ON user_roles
  FOR EACH ROW EXECUTE FUNCTION fn_audit_access_control();
CREATE TRIGGER z_audit_access_control AFTER INSERT OR UPDATE OR DELETE ON role_permissions
  FOR EACH ROW EXECUTE FUNCTION fn_audit_access_control();
CREATE TRIGGER z_audit_access_control AFTER INSERT OR UPDATE OR DELETE ON api_keys
  FOR EACH ROW EXECUTE FUNCTION fn_audit_access_control();
CREATE TRIGGER z_audit_access_control AFTER UPDATE ON org_config
  FOR EACH ROW EXECUTE FUNCTION fn_audit_access_control();

-- Every function that runs as its owner looks names up with pg_temp LAST, so a
-- temporary table made by the caller cannot stand in for a real one. Two older
-- ones (v1-era control and threat sets) had no search_path at all.
DO $$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.prosecdef AND p.proconfig IS NULL LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_catalog, pg_temp', f.sig);
  END LOOP;
END $$;
