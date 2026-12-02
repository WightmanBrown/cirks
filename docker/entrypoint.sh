#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Copyright (C) 2026 Wightman Brown Limited
# CIRKS container entrypoint. Three modes, run by three containers
# (docker-compose.yml):
#
#   cirks-entrypoint migrate   the one-off `migrate` container, as the OWNER:
#     1. wait for the database;
#     2. if the schema exists AND migrations are pending, take a compressed
#        pg_dump first (the data-loss guarantee for upgrades: rollback = restore
#        this dump + the previous image tag), into the `backups` volume;
#     3. apply pending migrations (advisory-lock-safe);
#     4. seed reference data;
#     5. set up the restricted role `cirks_app` (H-01) and write its password
#        where only the app can read it; set up the log shipper's role (H-21);
#        then exit.
#
#   cirks-entrypoint tools <command…>   the `tools` container, as the OWNER:
#     started only for one admin command (`docker compose run --rm tools node
#     riskapp/db/create-admin.js`), waits for the database, runs the command,
#     and is removed.
#
#   cirks-entrypoint           the `app` container, which never sees the
#     owner's password:
#     1. read its own password, connect as `cirks_app`, wait for the database;
#     2. refuse to start while migrations are pending;
#     3. exec the application.
#
# Why the owner's password is kept out of the app container (H-01, 2026-11-28):
# anything that takes the app over runs as the same user as every other process
# in its container, and can read their environment. While admin commands were
# run there (`docker compose exec app …`, with the owner's connection from the
# compose file), it could wait for one and take the owner's password, and with
# it everything H-16, H-17 and H-21 hold back: every secret, the audit trail,
# the decision records, the log queue. Now the owner's connection exists only in
# `migrate` and `tools`, which the app cannot see into. The dumps (a dump holds
# every password hash and two-factor secret) are in the `backups` volume, which
# only `migrate` mounts (found 2026-11-27).
#
# Installed in the image as /usr/local/bin/cirks-entrypoint (Dockerfile) and
# runs as the image's `node` user. Every line it prints starts "[entrypoint]";
# read them with `docker compose logs migrate app` (in tools mode they go to
# standard error).
#
# ENV (set by docker-compose.yml from .env):
#   DATABASE_URL            migrate and tools only: the OWNER's connection. The app
#                           has DB_HOST/DB_PORT/DB_NAME/APP_DB_USER and no password.
#   APP_DB_PASSWORD_FILE    the app's own password (/app/app-db/password)
#   DB_WAIT_ATTEMPTS        tries, 2 s apart, before giving up on the DB (60)
#   BACKUP_DIR              where pre-migrate dumps go (/app/backups, the volume)
#   APP_DB_USER             the restricted role's name (cirks_app)
#   LOG_SHIPPER_DB_USER / LOG_SHIPPER_DB_PASSWORD   migrate only: the log shipper's
#                           role (H-21); nothing happens unless the password is set
#
# FAILURE: `set -e` stops the script at the first failing command, and the
# container exits non-zero. For `migrate` that keeps the app from starting
# (compose waits for migrate to complete successfully); the app container is
# then never created, so `docker compose ps app` shows nothing.
#
# ⚠ A SILENT EXIT: the two `pending=$(node db/migrate.js status … | sed …)`
# lines below run under `set -o pipefail` with status's errors sent to
# /dev/null. If `status` exits non-zero — 1 (cannot connect, bad migration
# file name) or 3 (DRIFT: an applied migration edited, or missing from disk,
# e.g. an older image started on a newer database) — the whole script stops
# right there, with NO message after "Database is up." To see why, run
#   docker compose run --rm --entrypoint node migrate riskapp/db/migrate.js status
# (`--entrypoint node` matters: without it the words after the service name
# go to this script as its mode, and it would start the app instead).
set -euo pipefail

cd /app/riskapp

MODE="${1:-app}"

# In tools mode the command's standard output is often a file
# (`… export.js --zip > cirks-export.zip`), so this script's own messages go to
# standard error until the command starts; 66 bytes of "Waiting for database…"
# at the front of the archive broke it (found testing, 2026-11-28).
if [ "$MODE" = "tools" ]; then exec 3>&1 1>&2; fi

# ── App: connect as the restricted role, with the password `migrate` left ───────
#    The compose file gives the app no database password at all: only where the
#    database is and the role's name. The password is the one the migrate
#    container made for `cirks_app` and wrote into the `app-db` volume, which
#    only migrate and the app mount. It is the app's own password (it needs it
#    to connect), never the owner's.
if [ "$MODE" = "app" ]; then
  APP_DB_USER="${APP_DB_USER:-cirks_app}"
  pwfile="${APP_DB_PASSWORD_FILE:-/app/app-db/password}"
  if [ ! -s "$pwfile" ]; then
    echo "[entrypoint] No password for '${APP_DB_USER}' at $pwfile. The migrate container" >&2
    echo "[entrypoint] writes it: run \`docker compose up -d\`, which runs it first." >&2
    exit 1
  fi
  APP_DB_PASSWORD="$(cat "$pwfile")"
  export APP_DB_USER APP_DB_PASSWORD
  DATABASE_URL="$(node -e 'const e=process.env,u=new URL("postgresql://x@x");u.hostname=e.DB_HOST||"db";u.port=e.DB_PORT||"5432";u.pathname="/"+(e.DB_NAME||"cirks");u.username=e.APP_DB_USER;u.password=e.APP_DB_PASSWORD;process.stdout.write(u.toString())')"
  export DATABASE_URL
  unset APP_DB_PASSWORD PGPASSWORD DB_PASSWORD
fi

# ── Resolve connection args (mirror src/db/pool.js: DATABASE_URL or DB_*) ────────
# The same CONN array works for both psql and pg_dump. (A bash array keeps each
# argument whole even if it contains spaces; "${CONN[@]}" expands it.)
if [ -n "${DATABASE_URL:-}" ]; then
  CONN=("$DATABASE_URL")
else
  export PGPASSWORD="${DB_PASSWORD:-}"
  CONN=(-h "${DB_HOST:-localhost}" -p "${DB_PORT:-5432}" \
        -U "${DB_USER:-postgres}" -d "${DB_NAME:-riskapp}")
fi

# ── 1. Wait for the database ─────────────────────────────────────────────────────
echo "[entrypoint] Waiting for database…"
# psql -tAc 'SELECT 1': run one query, print bare output. Any failure (DB still
# starting, wrong password, wrong host) looks the same here, because its error
# goes to /dev/null: if this times out, try the psql command by hand to see the
# real message. "after Ns" assumes each try is instant; a hanging connect
# makes the real wait longer.
attempts="${DB_WAIT_ATTEMPTS:-60}"
for i in $(seq 1 "$attempts"); do
  if psql "${CONN[@]}" -tAc 'SELECT 1' >/dev/null 2>&1; then
    echo "[entrypoint] Database is up."
    break
  fi
  if [ "$i" -eq "$attempts" ]; then
    echo "[entrypoint] Database unreachable after $((attempts * 2))s — aborting." >&2
    exit 1
  fi
  sleep 2
done

if [ "$MODE" = "tools" ]; then
  # ── Tools: one admin command as the owner, then gone ────────────────────────
  shift
  if [ $# -eq 0 ]; then
    echo "Usage: docker compose run --rm tools node riskapp/db/<script>.js [options]" >&2
    echo "  e.g. node riskapp/db/create-admin.js, node riskapp/db/import.js /import," >&2
    echo "       node riskapp/db/reset-password.js --email you@org (docs/INSTALL.md)" >&2
    exit 2
  fi
  cd /app
  exec "$@" 1>&3 3>&-
fi

if [ "$MODE" = "migrate" ]; then
  # ── 2. Pre-migrate backup (only when there is something to lose AND to change) ───
  BACKUP_DIR="${BACKUP_DIR:-/app/backups}"
  mkdir -p "$BACKUP_DIR"

  # "t" if the ledger table exists, "f" if not; "f" too when the query fails
  # (`|| echo f`), so a connection failure here is treated as a fresh database.
  has_schema="$(psql "${CONN[@]}" -tAc \
    "SELECT to_regclass('public.schema_migrations') IS NOT NULL" 2>/dev/null || echo f)"

  if [ "$has_schema" = "t" ]; then
    # Parse the runner's summary line: "… | pending N …"
    # sed -n '…/p' prints only lines that match, with the number kept; tail -1
    # takes the last. If nothing matches, pending is empty and becomes 0.
    pending="$(node db/migrate.js status 2>/dev/null \
               | sed -n 's/.*| pending \([0-9]*\).*/\1/p' | tail -1)"
    pending="${pending:-0}"
    if [ "$pending" -gt 0 ]; then
      stamp="$(date -u +%Y%m%dT%H%M%SZ)"
      backup_file="$BACKUP_DIR/pre-migrate-$stamp.sql.gz"
      echo "[entrypoint] $pending pending migration(s); existing schema → backup → $backup_file"
      # A full dump (schema + data, every password hash included) of the
      # owner's view of the database. Kept forever: nothing here deletes old
      # dumps, so the `backups` volume grows with every upgrade. List them with
      #   docker compose run --rm --entrypoint ls migrate -l /app/backups
      # A failed dump (disk full, pg_dump older than the server) stops the
      # script before any migration runs, but may leave a partial file behind.
      pg_dump "${CONN[@]}" | gzip > "$backup_file"
      echo "[entrypoint] Backup complete ($(du -h "$backup_file" | cut -f1))."
    else
      echo "[entrypoint] Schema present, 0 pending — no backup needed."
    fi
  else
    echo "[entrypoint] Fresh database — baseline will be loaded, no backup needed."
  fi

  # ── 3. Migrate ───────────────────────────────────────────────────────────────────
  echo "[entrypoint] Applying migrations…"
  # On failure migrate.js prints "[migrate] ERROR: …" and exits 1; set -e then
  # ends this container, and the app does not start. Rollback = restore the
  # dump above + the previous image tag (docs/INSTALL.md, Part 4).
  node db/migrate.js up

  # ── 4. Seed reference data (idempotent — org_config, capabilities, standards, ────
  #      role_permissions, NIST CSF catalogue). No users; create the first admin
  #      with `docker compose run --rm tools node riskapp/db/create-admin.js`.
  echo "[entrypoint] Seeding reference data…"
  node db/seed.js

  # ── 5. The restricted app role (H-01), always ─────────────────────────────────
  #    The app connects as a role that can read and write data but cannot change
  #    the schema, read a credential (H-17), alter the audit trail (H-16) or
  #    rewrite a decision record (v191). Its password is made here the first
  #    time, kept in the `app-db` volume (only this container and the app mount
  #    it) and set on the role on every run, so `docker compose up -d` also puts
  #    the role right if something changed it. It is not rotated on each run:
  #    a running app's new connections would then fail. To change it, remove the
  #    file and run `docker compose up -d --force-recreate`.
  APP_DB_USER="${APP_DB_USER:-cirks_app}"
  pwfile="${APP_DB_PASSWORD_FILE:-/app/app-db/password}"
  if [ ! -s "$pwfile" ]; then
    ( umask 077; node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))" > "$pwfile" )
    echo "[entrypoint] Made a password for the restricted app role '${APP_DB_USER}'."
  fi
  echo "[entrypoint] Configuring the restricted app role '${APP_DB_USER}'…"
  psql "${CONN[@]}" -q -v ON_ERROR_STOP=1 \
    -v approle="${APP_DB_USER}" -v apppw="$(cat "$pwfile")" \
    -f db/grant-app-role.sql

  # ── 6. (Opt-in) the log shipper's DB role (H-21) ──────────────────────────────
  #    The log-shipper container sends a copy of the audit trail off the host
  #    with a role of its own that can touch only the queue. Only the owner can
  #    create it, so it is done here; the app never holds this password (with
  #    it, the queue could be emptied before it is sent).
  if [ -n "${LOG_SHIPPER_DB_PASSWORD:-}" ]; then
    LOG_SHIPPER_DB_USER="${LOG_SHIPPER_DB_USER:-cirks_log_shipper}"
    echo "[entrypoint] Configuring the log shipper's role '${LOG_SHIPPER_DB_USER}'…"
    psql "${CONN[@]}" -q -v ON_ERROR_STOP=1 \
      -v shiprole="${LOG_SHIPPER_DB_USER}" -v shippw="${LOG_SHIPPER_DB_PASSWORD}" \
      -f db/grant-log-shipper.sql
  fi

  echo "[entrypoint] Database ready."
  exit 0
fi

# ── App: never on an out-of-date schema ─────────────────────────────────────────
# Refuses to start if migrations are pending, or if there is no schema at all.
# Normally impossible (compose runs migrate first); it fires when the app is
# started on its own, e.g. `docker compose up app --no-deps` after an image update.
# See the SILENT EXIT note at the top: this `status` call can also end the
# script with no message.
pending="$(node db/migrate.js status 2>/dev/null | sed -n 's/.*| pending \([0-9]*\).*/\1/p' | tail -1)"
if [ "${pending:-0}" -gt 0 ] || ! psql "${CONN[@]}" -tAc "SELECT to_regclass('public.schema_migrations') IS NOT NULL" 2>/dev/null | grep -q t; then
  echo "[entrypoint] The database is not up to date (${pending:-no schema} pending). The migrate" >&2
  echo "[entrypoint] container updates it: run \`docker compose up -d\`, which runs it first." >&2
  exit 1
fi

# The app holds only its own connection (above): nothing it inherits has the
# owner's password, the log shipper's or the dumps.
echo "[entrypoint] The app connects as '${APP_DB_USER}'."

# ── Start ───────────────────────────────────────────────────────────────────────
# exec replaces this shell with node, so node becomes process 1 and receives
# `docker stop`'s signal directly. Its environment (the restricted role's
# connection) can be read in /proc/1/environ inside the container.
echo "[entrypoint] Starting CIRKS…"
exec node src/server.js
