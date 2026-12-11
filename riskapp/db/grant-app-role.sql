-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
-- Least-privilege application DB role (hardening H-01).
--
-- Run as the database OWNER (the role that owns the migrated schema), via:
--   psql "<owner-url>" -v approle=cirks_app -v apppw='…' -f db/grant-app-role.sql
--
-- Creates/refreshes a LOGIN role that can run the app's DML + stored functions
-- but CANNOT issue DDL (no CREATE/ALTER/DROP) — so a compromised app process
-- can't alter the schema. Migrations keep running as the owner. Idempotent;
-- the ALTER DEFAULT PRIVILEGES lines extend the grants to objects a future
-- migration creates (as the owner).
--
-- Note: psql does NOT interpolate :vars inside DO $$…$$ blocks, so the dynamic
-- DDL (role name + password, current database) is built with format() and run
-- via \gexec instead.

-- ⚠ ROLE-LEVEL EFFECTS ARE CLUSTER-WIDE, NOT PER-DATABASE.
-- This script does `ALTER ROLE … PASSWORD`, `CONNECTION LIMIT` and
-- `ALTER ROLE … SET statement_timeout`. A role is a property of the CLUSTER, so
-- running this against a scratch database on a cluster that also hosts the live
-- one RESETS THE LIVE APP'S PASSWORD and its limits. It cost two minutes of
-- "new connections would fail" on CIRKS-test on 2026-09-25 (the pool's open
-- connections masked it; the password came back from /proc/1/environ in the app
-- container). Rehearse it on a SEPARATE cluster, or not at all — the entrypoint
-- (migrate container) runs it on every `docker compose up` with the right
-- password, kept in the app-db volume, so it is self-healing there.

\set ON_ERROR_STOP on

-- 1. Create the role if it doesn't exist, then (re)set its password each run.
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'approle', :'apppw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'approle')
\gexec
SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', :'approle', :'apppw') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), :'approle') \gexec

-- 2. Schema usage + DML on existing objects (no DDL, no TRUNCATE, no ownership).
GRANT USAGE ON SCHEMA public TO :"approle";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES    IN SCHEMA public TO :"approle";

-- 2, continued: …except changing or removing the audit trail (H-16 step 1, H-21). The
-- app writes audit_log and api_request_log and reads them back; it never
-- changes or deletes a row (checked 2026-11-24: no UPDATE or DELETE on either
-- anywhere in the app). With the blanket grant above, an attacker holding the
-- app's credentials could erase the record of what they did; without UPDATE
-- and DELETE they can add rows but not remove or rewrite one. The ON DELETE
-- SET NULL foreign keys from these tables (to users, proposed_changes) still
-- work: referential actions run with the table owner's rights, not the
-- caller's. Re-run by the migrate container on every start, so it applies to an
-- existing install on its next start. The owner (migrations, a DBA) keeps
-- every right, so retention can still be done deliberately, by the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log, api_request_log FROM :"approle";

-- 2a. …except the credential columns (H-17). The blanket grant above covers
-- every column, so the table-level SELECT on `users` is withdrawn and replaced
-- with a column list that omits password_hash, totp_secret and (v166)
-- totp_pending_secret. An attacker with
-- the app's credentials — which a compromised container hands over — then gets
-- no bcrypt hashes, which is what would otherwise turn a CIRKS breach into a
-- breach of whatever else those passwords open.
--
-- The list is BUILT FROM THE CATALOGUE rather than written out, so a column
-- added by a future migration is granted automatically and only the two named
-- exclusions stay withheld. The entrypoint runs this after every migrate, so it
-- self-heals on the next boot.
--
-- INSERT and UPDATE stay at table level: setting a password needs the UPDATE
-- privilege on the column, not SELECT, so admin create-user and reset-password
-- are unaffected.
REVOKE SELECT ON users FROM :"approle";
SELECT format('GRANT SELECT (%s) ON users TO %I',
              (SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
                 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'users'
                  AND column_name NOT IN ('password_hash', 'totp_secret', 'totp_pending_secret')),
              :'approle')
\gexec

-- The password comparison now happens inside the database (migration 0112), so
-- the app needs EXECUTE on the definer function it can no longer do by hand.
SELECT format('GRANT EXECUTE ON FUNCTION verify_user_credentials(TEXT, TEXT) TO %I', :'approle') \gexec
-- Two-factor codes are checked the same way (v166, H-05): the app may write a
-- new secret but never read one, so it can only ask the database.
SELECT format('GRANT EXECUTE ON FUNCTION verify_user_totp(UUID, TEXT, BOOLEAN) TO %I', :'approle') \gexec
SELECT format('GRANT EXECUTE ON FUNCTION confirm_user_totp(UUID, TEXT) TO %I', :'approle') \gexec
-- Recovery codes (v187): no privilege on the table at all, not even INSERT, so
-- the app cannot read a code, plant one of its own, or quietly clear them; it
-- asks the definer functions. Revoked here, after the blanket table grant
-- above, because default privileges hand every new table to the app role.
REVOKE ALL ON user_recovery_codes FROM :"approle";
SELECT format('GRANT EXECUTE ON FUNCTION issue_recovery_codes(UUID) TO %I', :'approle') \gexec
SELECT format('GRANT EXECUTE ON FUNCTION use_recovery_code(UUID, TEXT) TO %I', :'approle') \gexec
SELECT format('GRANT EXECUTE ON FUNCTION count_recovery_codes(UUID) TO %I', :'approle') \gexec
SELECT format('GRANT EXECUTE ON FUNCTION clear_recovery_codes(UUID) TO %I', :'approle') \gexec

-- 2b. The same for API-key hashes (migration 0132, H-17 part 2). They are
-- SHA-256 of a 192-bit random secret, so reading one yields nothing replayable
-- — this is blast radius, not credential recovery: an attacker who can read
-- every hash can confirm a key they already hold is live and enumerate the
-- estate. Column list built from the catalogue, as above, so a future column is
-- granted automatically and only key_hash stays withheld.
REVOKE SELECT ON api_keys FROM :"approle";
SELECT format('GRANT SELECT (%s) ON api_keys TO %I',
              (SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
                 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'api_keys'
                  AND column_name NOT IN ('key_hash')),
              :'approle')
\gexec
SELECT format('GRANT EXECUTE ON FUNCTION verify_api_key(TEXT) TO %I', :'approle') \gexec

-- The copy of the audit trail waiting to leave the host (H-21, v189): the app
-- role has NO privilege on the queue or the shipping state, so code running as
-- it cannot read the queue, empty it, renumber it or switch shipping off. It
-- reads the state only through log_shipping_status(). The queue's sequence is
-- revoked after the blanket sequence grant in 2c.
REVOKE ALL ON log_outbox, log_shipping FROM :"approle";

-- Records that never change once written (H-16 step 2, v190): an approved SoA
-- version, a recorded view on a decision, a month's metric snapshot. Added to,
-- never rewritten or removed, as audit_log in step 1. Access control itself
-- stays writable by the app and is audited by trigger (v190): closing it and
-- routing changes through functions was built and turned down, since the
-- database would still trust the actor the app names (H-16).
REVOKE UPDATE, DELETE, TRUNCATE ON soa_versions, risk_decision_views, metric_snapshots FROM :"approle";

-- Decision records (H-16 step 3, v191): never deleted by the app, and only the
-- columns it legitimately changes after the fact are writable. An acceptance:
-- its status, revocation, notes and escalation — never what was accepted, by
-- whom, until when. An action item: owner, comment and target (while the action
-- is proposed) and its completion or withdrawal — never what it fixes, or where.
-- A risk on an action: the baseline taken at acceptance. The state rules
-- (forward-only acceptances, items fixed once accepted, issued minutes sealed)
-- are triggers in migration 0191, which bind this role and not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON exceptions, security_action_items, security_action_risks FROM :"approle";
GRANT UPDATE (status, escalated_at, revoked_at, revoked_by, notes, updated_at) ON exceptions TO :"approle";
GRANT UPDATE (owner_user_id, comment, target_p_c, target_p_i, target_p_a, status, completed_by, completed_at,
              withdrawn_at, withdrawn_by, updated_at) ON security_action_items TO :"approle";
GRANT UPDATE (baseline_risk_c, baseline_risk_i, baseline_risk_a, baseline_risk_score) ON security_action_risks TO :"approle";
REVOKE DELETE, TRUNCATE ON security_actions, working_group_meetings FROM :"approle";

-- >>> unused writes (read by appRoleUnusedWrites.test.js; keep these two marker lines)
-- Writes the app never makes (H-16 step 4; survey and owner's decisions,
-- 2026-11-28). The blanket grant above gives the app INSERT, UPDATE and DELETE
-- on every table. A survey found which of them it actually uses, from four
-- sources: the SQL in the app's own code (riskapp/src, tables it names at run
-- time included); the database functions that run with the APP'S rights, not
-- the owner's (triggers among them: a trigger fired by the app's write writes
-- as the app); a full Misty Isles build through the API with pgaudit recording
-- every table the app's role wrote to; and the whole integration suite run as
-- a restricted app role. What it never uses is taken back here, so code
-- running as a taken-over app cannot do it either. The schema owner
-- (migrations, db/seed.js, db/import.js, the dataset builder, repairs) is not
-- affected: these lines change only the app's role.
--
-- IF A CHANGE TO CIRKS STARTS WRITING ONE OF THESE, the database refuses it
-- with "permission denied for table …" (SQLSTATE 42501). Take the table (or
-- the one kind of write) out of the list below in the same change, and say why.
-- appRoleUnusedWrites.test.js fails when the app's code, or a function that
-- runs with its rights, writes something this block withholds.
--
-- A. Tables nothing in the app's code names and no function writes as the app:
-- old object-model tables from before the baseline, and schema_migrations (the
-- migration runner's own record, written by the owner). Some old functions
-- still write a few of them (the asset register, impact calibration and
-- onboarding handover functions); nothing in the app calls those any more, and
-- if anything did, the refusal is the right answer. Read access stays.
REVOKE INSERT, UPDATE, DELETE ON
  asset_data_object_links, asset_register_versions, component_roles, control_set_controls,
  control_technology_objects, data_object_attrs, department_impact_tables, facility_object_attrs,
  impact_calibration_cycles, impact_level_definitions, impact_reconciliation_items,
  location_objects, object_access_links, onboarding_handover, people_groups, people_object_attrs,
  process_object_attrs, process_service_links, process_system_links, proposed_changes,
  risk_treatments, schema_migrations, system_objects, technology_catalogue, technology_object_attrs,
  threat_set_threats, threat_sets
  FROM :"approle";

-- B. Tables the app reads but never writes: reference data the owner loads
-- (db/seed.js and its files: the permission catalogue, the BIL levels, control
-- sets, …).
REVOKE INSERT, UPDATE, DELETE ON
  bil_categories, bil_reference_levels, bil_subcategories, capabilities, control_component_systems,
  control_sets, locations, processes, risk_review_items
  FROM :"approle";

-- C. Tables the app writes, but not in every way. Records CIRKS retires rather
-- than deletes (risks, systems, users, threats, controls, information assets,
-- API keys, …: every delete route sets is_active) lose DELETE; history it only
-- adds to (risk_residual_history, security_action_notes) loses UPDATE and
-- DELETE; single-row settings it only changes (org_config, sod_rules,
-- standards) lose INSERT and DELETE, and review_cycles loses DELETE (the app
-- creates cycles since v197, but never removes one); link tables it only adds and
-- removes lose UPDATE. Kept on purpose, because a function with the app's
-- rights needs them: record_sign_in_failure() adds and prunes sign_in_failures
-- and starts sign_in_holds (v188); the systems and threats triggers write
-- risk_probability_signals; activating a review cycle creates its
-- security_action_plans row.
REVOKE DELETE ON
  api_keys, controls, help_keys, impact_table_bil_levels, impact_table_cia_levels,
  information_assets, refresh_tokens, review_cycles, risk_probability_signals, risks, sign_in_holds,
  soa_entries, standard_controls, systems, threats, users
  FROM :"approle";
REVOKE UPDATE ON
  architecture_rule_pattern_triggers, architecture_rule_triggers, business_service_systems,
  component_ip_addresses, control_threats, delivery_pattern_objectives,
  department_service_adoptions, meeting_attachments, risk_components, scope_systems,
  security_record_changes, sign_in_failures, soa_entry_scopes, supplier_evidence_objectives,
  supplier_type_objectives, system_assets, system_build_components, system_threats, user_roles
  FROM :"approle";
REVOKE INSERT, DELETE ON
  org_config, security_record_settled, sod_rules, standards
  FROM :"approle";
REVOKE UPDATE, DELETE ON
  control_mappings, risk_residual_history, security_action_notes, security_action_plans
  FROM :"approle";
-- <<< unused writes

-- `refresh_tokens` is deliberately left readable: the app rotates tokens and
-- revokes families across the whole table, and the stored value is an
-- unreversible hash of a random token. See migration 0132 and H-17.

-- 2c. Limits on the role itself (H-17). Measured on CIRKS-test over 15,137
-- requests: p99 45 ms, p99.9 204 ms, slowest ever 1,301 ms (a withdrawal
-- preview, which does the work and rolls it back). 15 s is ten times the worst
-- legitimate statement and still ends a runaway one. The connection cap is the
-- pool's default of 10 plus headroom for a second process; the schema owner,
-- which migrations and this script run as, is unaffected by both.
SELECT format('ALTER ROLE %I SET statement_timeout = %L', :'approle', '15s') \gexec
SELECT format('ALTER ROLE %I CONNECTION LIMIT 25', :'approle') \gexec

-- pgaudit (H-06), where the database has it (docker/db): the app's changes to
-- the schema and to roles and grants, nothing else. Its reads and writes are
-- many, and the audit trail already records them with their meaning; a
-- statement the app is REFUSED is in the server log as a permission error,
-- which the log shipper sends on. Every other account is recorded in full.
-- Only a superuser (or a role granted SET on it) may change pgaudit.log, so
-- the app cannot widen or narrow this itself.
SELECT format('ALTER ROLE %I SET pgaudit.log = %L', :'approle', 'ddl, role')
 WHERE CASE WHEN current_setting('shared_preload_libraries') ~ '(^|[ ,])pgaudit($|[ ,])'
            THEN has_parameter_privilege('pgaudit.log', 'SET') ELSE FALSE END
\gexec
GRANT USAGE, SELECT, UPDATE         ON ALL SEQUENCES  IN SCHEMA public TO :"approle";
GRANT EXECUTE                        ON ALL FUNCTIONS IN SCHEMA public TO :"approle";
REVOKE ALL ON SEQUENCE log_outbox_seq_seq FROM :"approle";

-- 3. Same grants for objects created later by the owner (future migrations).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES    TO :"approle";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE         ON SEQUENCES  TO :"approle";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE                        ON FUNCTIONS  TO :"approle";
