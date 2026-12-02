-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v187: two-factor sign-in can be REQUIRED, for everyone (H-05; owner,
-- 2026-11-24: "a system wide setting which is set by the admin so that nobody
-- can turn it off ... username and password access to a gatekeeper which then
-- enforces 2FA").
--
-- One setting for the whole system, off on a new install (the admin dashboard
-- warns until it is on). While it is on:
--   * a password alone opens only the gatekeeper: setting up two-factor sign-in,
--     as often as it takes; nothing else in CIRKS answers;
--   * nobody can switch their own two-factor sign-in off;
--   * a session that renews itself is refused if its account has no second
--     factor, so switching the setting on reaches people already signed in.
--
-- RECOVERY CODES so a lost authenticator never locks anyone out: ten one-time
-- codes, shown once when two-factor sign-in is set up. Like the TOTP secret,
-- they never leave the database: the app role holds no privilege on the table
-- (db/grant-app-role.sql) and reaches it only through the SECURITY DEFINER
-- functions below. Stored as SHA-256 of the account id and the code. If the
-- codes are lost too, db/reset-totp.js clears it from the host.

ALTER TABLE org_config
  ADD COLUMN totp_required            BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN totp_required_changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN totp_required_changed_at TIMESTAMPTZ,
  ADD COLUMN totp_required_reason     TEXT;

COMMENT ON COLUMN org_config.totp_required IS
  'Two-factor sign-in required for everyone (v187). Off on a new install; set by an administrator with a reason, audited.';

CREATE TABLE user_recovery_codes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at    TIMESTAMPTZ
);
CREATE INDEX user_recovery_codes_user_idx ON user_recovery_codes (user_id) WHERE used_at IS NULL;

COMMENT ON TABLE user_recovery_codes IS
  'One-time recovery codes for two-factor sign-in (v187). SHA-256 of account id and code; no app-role privilege, reached only through issue_/use_/count_/clear_recovery_codes.';

-- A code is ten letters and digits, written xxxxx-xxxxx; the comparison ignores
-- case, spaces and dashes.
CREATE OR REPLACE FUNCTION recovery_code_hash(p_user UUID, p_code TEXT) RETURNS BYTEA
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_catalog, pg_temp
AS $$
  SELECT digest(p_user::text || ':' || lower(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g')), 'sha256')
$$;

-- New codes for an account, replacing any it had. Returns the codes, once.
CREATE OR REPLACE FUNCTION issue_recovery_codes(p_user UUID) RETURNS SETOF TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp
AS $$
DECLARE
  -- No 0/o, 1/l/i: read off paper, they are mistaken for each other.
  v_alpha CONSTANT TEXT := 'abcdefghjkmnpqrstuvwxyz23456789';
  v_bytes BYTEA;
  v_code  TEXT;
BEGIN
  DELETE FROM user_recovery_codes WHERE user_id = p_user;
  FOR i IN 1..10 LOOP
    v_bytes := gen_random_bytes(10);
    v_code := '';
    FOR j IN 0..9 LOOP
      v_code := v_code || substr(v_alpha, (get_byte(v_bytes, j) % length(v_alpha)) + 1, 1);
    END LOOP;
    v_code := substr(v_code, 1, 5) || '-' || substr(v_code, 6, 5);
    INSERT INTO user_recovery_codes (user_id, code_hash) VALUES (p_user, recovery_code_hash(p_user, v_code));
    RETURN NEXT v_code;
  END LOOP;
END;
$$;

-- Use a code: TRUE once, then never again.
CREATE OR REPLACE FUNCTION use_recovery_code(p_user UUID, p_code TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp
AS $$
DECLARE v_id UUID;
BEGIN
  UPDATE user_recovery_codes SET used_at = now()
   WHERE id = (SELECT id FROM user_recovery_codes
                WHERE user_id = p_user AND used_at IS NULL AND code_hash = recovery_code_hash(p_user, p_code)
                LIMIT 1 FOR UPDATE)
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION count_recovery_codes(p_user UUID) RETURNS INTEGER
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp
AS $$ SELECT count(*)::int FROM user_recovery_codes WHERE user_id = p_user AND used_at IS NULL $$;

CREATE OR REPLACE FUNCTION clear_recovery_codes(p_user UUID) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp
AS $$
DECLARE v_n INTEGER;
BEGIN
  DELETE FROM user_recovery_codes WHERE user_id = p_user;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- EXECUTE for the app role is granted by db/grant-app-role.sql.
REVOKE ALL ON FUNCTION issue_recovery_codes(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION use_recovery_code(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION count_recovery_codes(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION clear_recovery_codes(UUID) FROM PUBLIC;
