-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v194: the database's own audit log leaves the host too (H-06; owner,
-- 2026-11-27).
--
-- The database image (docker/db) now carries pgaudit, which writes a line to
-- the server log for every statement of every account except the app and the
-- log shipper (their changes to the schema and to roles only: see
-- db/grant-app-role.sql). The server log is JSON lines in the `pglog` volume,
-- which only the database writes and only the log shipper reads. The shipper
-- sends on pgaudit's lines, sign-in failures, refused statements and the
-- server's starting and stopping, beside the audit trail (v189).
--
-- What this adds is where the shipper has got to in that log, kept in the
-- log_shipping row it already owns, so that a restart resumes rather than
-- repeats, and the admin pages can say whether it is keeping up. A file is
-- known by its name and its first line: each weekday's file is overwritten a
-- week later, and a new first line says so.
--
-- Nothing here needs pgaudit: on a database without it the columns stay empty.
-- The app role still has no privilege on log_shipping; it reads the new state
-- through log_shipping_status(), which gains four columns.

ALTER TABLE log_shipping
  ADD COLUMN db_log_status            TEXT CHECK (db_log_status IN ('reading', 'no_log', 'off')),
  ADD COLUMN db_log_file              TEXT,
  ADD COLUMN db_log_offset            BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN db_log_head              TEXT,
  ADD COLUMN db_log_behind_bytes      BIGINT,
  ADD COLUMN db_log_delivered_total   BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN db_log_last_delivered_at TIMESTAMPTZ;

COMMENT ON COLUMN log_shipping.db_log_status IS
  'H-06 (v194): reading = the shipper is sending the database log on; no_log = it found no database log (a database without docker/db''s settings); off = LOG_SHIP_DB_AUDIT=false. NULL = never reported.';
COMMENT ON COLUMN log_shipping.db_log_file IS
  'H-06 (v194): the database log file the shipper is reading, with db_log_offset (bytes sent or passed over) and db_log_head (a hash of its first line, which changes when the file is overwritten a week on).';
COMMENT ON COLUMN log_shipping.db_log_behind_bytes IS
  'H-06 (v194): bytes of the database log not yet read, as of the shipper''s last turn.';

-- Return type changes, so drop and create; the app role's EXECUTE comes back
-- from grant-app-role.sql (every function) and the default privileges.
DROP FUNCTION log_shipping_status();
CREATE FUNCTION log_shipping_status()
  RETURNS TABLE (enabled BOOLEAN, ship_requests BOOLEAN, destination TEXT, changed_at TIMESTAMPTZ,
                 shipper_seen_at TIMESTAMPTZ, last_attempt_at TIMESTAMPTZ, last_delivered_at TIMESTAMPTZ,
                 delivered_total BIGINT, last_error TEXT, last_error_at TIMESTAMPTZ,
                 queued BIGINT, oldest_queued_at TIMESTAMPTZ,
                 db_log_status TEXT, db_log_behind_bytes BIGINT, db_log_delivered_total BIGINT,
                 db_log_last_delivered_at TIMESTAMPTZ)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog, pg_temp AS $$
  SELECT s.enabled, s.ship_requests, s.destination, s.changed_at, s.shipper_seen_at, s.last_attempt_at,
         s.last_delivered_at, s.delivered_total, s.last_error, s.last_error_at,
         (SELECT count(*) FROM public.log_outbox), (SELECT min(queued_at) FROM public.log_outbox),
         s.db_log_status, s.db_log_behind_bytes, s.db_log_delivered_total, s.db_log_last_delivered_at
    FROM public.log_shipping s
$$;
REVOKE ALL ON FUNCTION log_shipping_status() FROM PUBLIC;
