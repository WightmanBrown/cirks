-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v188: an account that keeps failing to sign in is HELD for a while, never
-- locked (H-13; owner, 2026-11-25, "go ahead as recommended").
--
-- The per-address throttle (H-03) cannot stop a slow attack on one password
-- from many addresses. So failures are counted per ACCOUNT NAME as typed: after
-- 10 within 15 minutes, signing in with that name is refused for 15 minutes,
-- and then works again. Not a permanent lock: that would let anyone shut the
-- CISO out by typing wrong passwords. An administrator can lift a hold early.
--
-- Counted by the email as typed (lower-cased), whether or not an account has
-- it, so a made-up address gets exactly the same answers and the same hold as a
-- real one, and the hold cannot be used to find out who has an account.
-- A wrong password, a wrong code from the authenticator app and a wrong
-- recovery code all count. A successful sign-in starts the count again, and
-- the person is told at that sign-in how many attempts failed since the last.

CREATE TABLE sign_in_failures (
  id        BIGSERIAL PRIMARY KEY,
  email_key TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('password', 'code', 'recovery_code')),
  ip        INET,
  failed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sign_in_failures_key_idx ON sign_in_failures (email_key, failed_at);
CREATE INDEX sign_in_failures_at_idx  ON sign_in_failures (failed_at);

COMMENT ON TABLE sign_in_failures IS
  'Failed sign-in attempts by the email as typed, existing or not (v188, H-13). Kept 30 days.';

CREATE TABLE sign_in_holds (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email_key  TEXT NOT NULL,
  failures   INTEGER NOT NULL,
  held_from  TIMESTAMPTZ NOT NULL DEFAULT now(),
  held_until TIMESTAMPTZ NOT NULL,
  lifted_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  lifted_at  TIMESTAMPTZ
);
CREATE INDEX sign_in_holds_key_idx ON sign_in_holds (email_key, held_until DESC);

COMMENT ON TABLE sign_in_holds IS
  'A temporary refusal of sign-in for an email after repeated failures (v188, H-13); lifted early by an administrator. History kept.';

-- When a hold, if any, is on for this email now.
CREATE OR REPLACE FUNCTION sign_in_held_until(p_key TEXT) RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE
SET search_path = public, pg_catalog, pg_temp
AS $$
  SELECT max(held_until) FROM sign_in_holds
   WHERE email_key = p_key AND lifted_at IS NULL AND held_until > now()
$$;

-- Record one failure; start a hold when this one reaches the limit. Returns
-- the hold's end when it started one, else NULL. The count starts again after
-- a successful sign-in, after a hold ends or is lifted, and with the window.
CREATE OR REPLACE FUNCTION record_sign_in_failure(
  p_key TEXT, p_kind TEXT, p_ip INET, p_limit INTEGER, p_window_min INTEGER, p_hold_min INTEGER)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SET search_path = public, pg_catalog, pg_temp
AS $$
DECLARE
  v_from  TIMESTAMPTZ;
  v_count INTEGER;
  v_until TIMESTAMPTZ;
BEGIN
  -- One email at a time, so two failures arriving together cannot both miss
  -- the limit or both start a hold.
  PERFORM pg_advisory_xact_lock(hashtext('sign_in:' || p_key));

  INSERT INTO sign_in_failures (email_key, kind, ip) VALUES (p_key, p_kind, p_ip);
  DELETE FROM sign_in_failures WHERE failed_at < now() - interval '30 days';

  IF sign_in_held_until(p_key) IS NOT NULL THEN RETURN NULL; END IF;

  SELECT GREATEST(
           now() - make_interval(mins => p_window_min),
           (SELECT max(COALESCE(LEAST(lifted_at, held_until), held_until)) FROM sign_in_holds WHERE email_key = p_key),
           (SELECT max(last_login_at) FROM users WHERE lower(email) = p_key))
    INTO v_from;

  SELECT count(*) INTO v_count FROM sign_in_failures WHERE email_key = p_key AND failed_at > v_from;
  IF v_count < p_limit THEN RETURN NULL; END IF;

  v_until := now() + make_interval(mins => p_hold_min);
  INSERT INTO sign_in_holds (email_key, failures, held_until) VALUES (p_key, v_count, v_until);
  INSERT INTO audit_log (entity_type, entity_id, entity_label, action, human_narrative)
  VALUES ('users', (SELECT id FROM users WHERE lower(email) = p_key LIMIT 1), p_key, 'update',
          format('Sign-in held for %s minutes after %s failed attempts in %s minutes (hardening H-13).',
                 p_hold_min, v_count, p_window_min));
  RETURN v_until;
END;
$$;
