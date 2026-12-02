-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- The log shipper's database role (H-21, v189). Run as the schema OWNER, after
-- migrations, by docker/entrypoint.sh when LOG_SHIPPER_DB_PASSWORD is set:
--
--   psql "$OWNER_URL" -v shiprole=cirks_log_shipper -v shippw=... -f db/grant-log-shipper.sql
--
-- The shipper sends the queued copy of the audit trail off the host. It needs
-- to read the queue, remove what it has delivered, say how delivery is going,
-- and write one audit row when it switches shipping on. Nothing else: it reads
-- no record, no person, no credential. A compromised shipper can at worst stop
-- sending — which the admin pages and the destination's missing heartbeat show.
--
-- Like grant-app-role.sql this changes a ROLE, which is cluster-wide: never run
-- it with the live role's name against a scratch copy on a shared cluster.

\set ON_ERROR_STOP on

SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'shiprole', :'shippw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'shiprole')
\gexec
SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', :'shiprole', :'shippw') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), :'shiprole') \gexec
GRANT USAGE ON SCHEMA public TO :"shiprole";

-- Start from nothing, whatever an earlier run or a mistake granted.
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM :"shiprole";
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM :"shiprole";

GRANT SELECT, DELETE ON log_outbox   TO :"shiprole";
GRANT SELECT, UPDATE ON log_shipping TO :"shiprole";
-- "Log shipping switched on …" is itself an audit row, and so is shipped.
GRANT INSERT ON audit_log TO :"shiprole";

SELECT format('ALTER ROLE %I SET statement_timeout = %L', :'shiprole', '30s') \gexec
SELECT format('ALTER ROLE %I CONNECTION LIMIT 3', :'shiprole') \gexec

-- pgaudit (H-06), where the database has it (docker/db): only the shipper's
-- changes to the schema, roles and grants. It reads its queue every second;
-- recording that in full would write a line a second, for ever, and say
-- nothing. Its role can touch nothing but the queue (above).
SELECT format('ALTER ROLE %I SET pgaudit.log = %L', :'shiprole', 'ddl, role')
 WHERE CASE WHEN current_setting('shared_preload_libraries') ~ '(^|[ ,])pgaudit($|[ ,])'
            THEN has_parameter_privilege('pgaudit.log', 'SET') ELSE FALSE END
\gexec
