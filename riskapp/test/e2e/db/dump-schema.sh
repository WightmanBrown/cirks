#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Copyright (C) 2026 Wightman Brown Limited
# ⚠ DELIBERATE BASELINE RE-CUT ONLY — NOT part of the normal workflow.
#
# The schema is now managed by db/migrate.js (a frozen db/baseline.sql + ordered
# db/migrations/*.sql). For a routine schema change you ADD A MIGRATION — you do
# NOT run this. The only legitimate use is a rare, intentional "squash": fold all
# applied migrations back into a fresh frozen baseline. See riskapp/db/README.md.
#
# It dumps the CURRENT schema of riskapp_dev to db/baseline.sql and strips the
# psql-17-only \restrict/\unrestrict wrapper lines so the file loads under any
# psql 16+ client.
#
#   bash test/e2e/db/dump-schema.sh
#
# Never run it as routine work: it changes baseline.sql, whose checksum every
# installation has stored. `migrate.js status` then reports the baseline as
# MISMATCH on every existing database (`up` does not check it).
# Env: PGHOST/PGPORT/PGUSER/PGPASSWORD and SRC_DB (default riskapp_dev), filled
# from riskapp/.env's DATABASE_URL when PGPASSWORD is not set. Needs pg_dump.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$HERE/../../../.env"
OUT="$HERE/../../../db/baseline.sql"

if [[ -z "${PGPASSWORD:-}" && -f "$ENV_FILE" ]]; then
  DB_URL="$(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -1 | cut -d= -f2-)"
  # BASH_REMATCH groups: [2]=user [3]=password [4]=host [5]=port [6]=database.
  # `: "${X:=v}"` keeps a value already set in the environment.
  if [[ "$DB_URL" =~ ^postgres(ql)?://([^:]+):([^@]+)@([^:/]+):([0-9]+)/(.+)$ ]]; then
    : "${PGUSER:=${BASH_REMATCH[2]}}"
    export PGPASSWORD="${BASH_REMATCH[3]}"
    : "${PGHOST:=${BASH_REMATCH[4]}}"
    : "${PGPORT:=${BASH_REMATCH[5]}}"
    : "${SRC_DB:=${BASH_REMATCH[6]}}"
  fi
fi

export PGHOST="${PGHOST:-localhost}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-stanley_admin}"
SRC_DB="${SRC_DB:-riskapp_dev}"

echo "⚠ Re-cutting the FROZEN baseline from ${SRC_DB} → ${OUT}"
echo "  (only do this for a deliberate squash — see db/README.md)"
# --no-owner / --no-privileges: leave out ALTER … OWNER and GRANT lines, so the
# baseline loads under any login. sed deletes the \restrict / \unrestrict lines.
# Note: with `set -o pipefail` a pg_dump failure fails the script, but the
# redirect has already emptied baseline.sql by then — restore it with git.
pg_dump --schema-only --no-owner --no-privileges "$SRC_DB" \
  | sed -E '/^\\(restrict|unrestrict) /d' > "$OUT"
echo "✓ wrote $(wc -c < "$OUT") bytes to db/baseline.sql"
