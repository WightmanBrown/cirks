#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Copyright (C) 2026 Wightman Brown Limited
# CIRKS backup — the database and the meeting attachments, into ./backups.
#
#   deploy/backup.sh            # run from anywhere; works on the checkout it lives in
#   KEEP_DAYS=60 deploy/backup.sh
#
# Writes two files with the same UTC timestamp:
#   backups/cirks-db-<UTC>.sql.gz            pg_dump of the whole database
#   backups/cirks-attachments-<UTC>.tar.gz   the meeting attachments volume
# The database refers to the attachments, so a restore needs the PAIR
# (docs/INSTALL.md, Part 4). .env is not copied: keep it separately.
#
# The files are NOT encrypted. They hold everything in CIRKS, including password
# hashes and the secrets behind people's authenticator apps (H-11, accepted on
# that basis). Encrypt them before they leave the machine, with a key kept
# elsewhere: docs/INSTALL.md, "Encrypt every backup".
#
# Deletes this script's own backups older than KEEP_DAYS (default 30). The
# migrate container's pre-migrate dumps live in a Docker volume and are not touched.
#
# Run by hand or from cron (e.g. `15 2 * * * ~/cirks/deploy/backup.sh`) by a user
# who can run docker without sudo. Needs the stack running: both `db` and `app`
# containers are used. Exits non-zero (set -e) on any failure; a failed step
# leaves a *.part file, which is never deleted automatically and is safe to remove.
# The output files hold every password hash: they are created readable by the
# owner only (umask 077). Copy them OFF this machine for them to be a backup.
set -euo pipefail

# Run from the checkout root, where docker-compose.yml and .env are.
cd "$(dirname "$0")/.."
mkdir -p backups
umask 077

ts=$(date -u +%Y%m%dT%H%M%SZ)
db="backups/cirks-db-$ts.sql.gz"
att="backups/cirks-attachments-$ts.tar.gz"

# Write to .part and rename, so a failed run never leaves a file that looks good.
# -T: no terminal, so the binary output is not mangled. Single quotes: the
# $POSTGRES_* variables are expanded INSIDE the db container, from its own
# environment. With pipefail, a pg_dump failure fails the script even though
# gzip succeeded.
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  | gzip > "$db.part"
mv "$db.part" "$db"

# tar writes the `meetings` folder to stdout (-f -). Fails if the app container
# is not running.
docker compose exec -T app tar -C /app/riskapp/uploads -czf - meetings > "$att.part"
mv "$att.part" "$att"

# Delete backups older than KEEP_DAYS days (by modification time). Only this
# script's own files match "cirks-*-*.gz"; `make backup`'s manual-*.sql.gz are kept.
find backups -maxdepth 1 -name 'cirks-*-*.gz' -mtime +"${KEEP_DAYS:-30}" -delete

echo "wrote $db ($(du -h "$db" | cut -f1)) and $att ($(du -h "$att" | cut -f1))"
