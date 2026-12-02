-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v189: a copy of the audit trail can be sent OUTSIDE the CIRKS host (H-21;
-- owner, 2026-11-04: "an optional external log destination").
--
-- audit_log and api_request_log live in the database an attacker who owns the
-- host owns too. So, when switched on, every row written to either is also
-- queued here, as it is written, for a separate process — the log shipper, in
-- its own container with its own database role — to send to a log server or
-- SIEM (syslog over TLS, or OpenTelemetry over HTTPS). Once it has left, nothing
-- on this host can take it back.
--
-- Captured by a trigger, so every writer is covered: controllers, triggers,
-- the request logger, the import. The database copy is unchanged.
--
-- Off by default. The shipper switches it on when it starts with a destination
-- configured (and audits that); `node db/log-shipping.js off` switches it off,
-- as the owner. While off, nothing is queued.
--
-- A destination that cannot be reached is never a reason to drop a row: they
-- wait here and are sent when it comes back, and the admin pages say so.
--
-- Privileges (db/grant-app-role.sql, db/grant-log-shipper.sql): the app role
-- has NO privilege on either table — it cannot read the queue, empty it, or
-- switch shipping off — and sees the state only through log_shipping_status().
-- The shipper role can read and remove queued rows, update the state, and add
-- an audit row; nothing else.

CREATE TABLE log_shipping (
  id                BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  enabled           BOOLEAN NOT NULL DEFAULT FALSE,
  ship_requests     BOOLEAN NOT NULL DEFAULT TRUE,
  destination       TEXT,                 -- as the shipper describes it: scheme, host, port; never a secret
  changed_at        TIMESTAMPTZ,
  shipper_seen_at   TIMESTAMPTZ,          -- the shipper's last turn of its loop
  last_attempt_at   TIMESTAMPTZ,
  last_delivered_at TIMESTAMPTZ,
  delivered_total   BIGINT NOT NULL DEFAULT 0,
  last_error        TEXT,
  last_error_at     TIMESTAMPTZ
);
INSERT INTO log_shipping DEFAULT VALUES;

COMMENT ON TABLE log_shipping IS
  'H-21 (v189): whether audit_log and api_request_log rows are copied to log_outbox for the log shipper, and how delivery is going. One row.';

CREATE TABLE log_outbox (
  seq        BIGSERIAL PRIMARY KEY,
  source     TEXT NOT NULL CHECK (source IN ('audit_log', 'api_request_log')),
  row_id     TEXT NOT NULL,
  written_at TIMESTAMPTZ NOT NULL,
  payload    JSONB NOT NULL,
  queued_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE log_outbox IS
  'H-21 (v189): audit and request rows waiting for the log shipper. Removed once delivered; never dropped because the destination is down.';
COMMENT ON COLUMN log_outbox.seq IS
  'Sent with each record so the receiver can drop a duplicate (delivery is at least once). Not a gap detector: a rolled-back transaction leaves a gap.';

CREATE FUNCTION log_outbox_enqueue() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog, pg_temp AS $$
DECLARE
  s public.log_shipping;
  j JSONB;
BEGIN
  SELECT * INTO s FROM public.log_shipping;
  IF NOT s.enabled OR (TG_TABLE_NAME = 'api_request_log' AND NOT s.ship_requests) THEN
    RETURN NULL;
  END IF;
  j := to_jsonb(NEW);
  INSERT INTO public.log_outbox (source, row_id, written_at, payload)
  VALUES (TG_TABLE_NAME, NEW.id::text,
          COALESCE((j->>'created_at')::timestamptz, (j->>'requested_at')::timestamptz, now()),
          j);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION log_outbox_enqueue() FROM PUBLIC;

CREATE TRIGGER z_log_outbox AFTER INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION log_outbox_enqueue();
CREATE TRIGGER z_log_outbox AFTER INSERT ON api_request_log
  FOR EACH ROW EXECUTE FUNCTION log_outbox_enqueue();

-- What the admin pages show. The app role reads the state only through this.
CREATE FUNCTION log_shipping_status()
  RETURNS TABLE (enabled BOOLEAN, ship_requests BOOLEAN, destination TEXT, changed_at TIMESTAMPTZ,
                 shipper_seen_at TIMESTAMPTZ, last_attempt_at TIMESTAMPTZ, last_delivered_at TIMESTAMPTZ,
                 delivered_total BIGINT, last_error TEXT, last_error_at TIMESTAMPTZ,
                 queued BIGINT, oldest_queued_at TIMESTAMPTZ)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog, pg_temp AS $$
  SELECT s.enabled, s.ship_requests, s.destination, s.changed_at, s.shipper_seen_at, s.last_attempt_at,
         s.last_delivered_at, s.delivered_total, s.last_error, s.last_error_at,
         (SELECT count(*) FROM public.log_outbox), (SELECT min(queued_at) FROM public.log_outbox)
    FROM public.log_shipping s
$$;
REVOKE ALL ON FUNCTION log_shipping_status() FROM PUBLIC;
