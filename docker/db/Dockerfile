# SPDX-License-Identifier: Apache-2.0
# Copyright (C) 2026 Wightman Brown Limited
#
# The CIRKS database image (H-06): PostgreSQL with pgaudit, the database's own
# audit log. `docker compose up -d --build` builds it, as it builds the app image.
#
# The base is an exact release, not postgres:17: Docker never fetches a tag it
# already has again, so a floating tag stays on whatever release it first got.
# Move it with each PostgreSQL security release, together with PG_CLIENT_MIN in
# the app's Dockerfile.
FROM postgres:17.12

# pgaudit comes from the PostgreSQL project's own repository, which the base
# image already uses. The server package is held first, so that installing
# pgaudit can never quietly upgrade the server the tag above names. pgaudit
# 17.2 needs 17.12 or later: if a pgaudit release needs a newer server than the
# tag, this build fails rather than mixing releases. Move the tag.
# A new PGAUDIT_VERSION also makes Docker rebuild this layer.
ARG PGAUDIT_VERSION=17.2
RUN set -eux; \
    apt-mark hold "postgresql-${PG_MAJOR}"; \
    apt-get update; \
    apt-get install -y --no-install-recommends "postgresql-${PG_MAJOR}-pgaudit=${PGAUDIT_VERSION}-*"; \
    rm -rf /var/lib/apt/lists/*; \
    install -d -o postgres -g postgres -m 0755 /var/log/cirks-db

# The settings are given on the command line, where nothing inside the database
# can change them: ALTER SYSTEM writes postgresql.auto.conf, which the command
# line outranks. (A setting for one role or one session still wins; pgaudit
# records an ALTER ROLE, and only a superuser may change pgaudit.log at all.)
#
# What is recorded (owner, 2026-11-27): every statement of every account
# except two, which db/grant-app-role.sql and db/grant-log-shipper.sql set to
# `ddl, role` — the app (whose changes the audit trail records with their
# meaning) and the log shipper (which reads its queue every second). The
# system catalogue is not recorded (psql's \d alone writes dozens of lines).
# Statement parameters are not recorded: they may carry a person's data. A
# password in a statement is written <REDACTED> by pgaudit itself.
#
# Where it goes: the server log, written as JSON lines to /var/log/cirks-db
# (the `pglog` volume), one file per weekday, each overwritten a week later.
# The log shipper reads it from there (src/logShipper/dbLog.js). Messages
# before the log collector starts still appear in `docker compose logs db`.
CMD ["postgres", \
     "-c", "shared_preload_libraries=pgaudit", \
     "-c", "pgaudit.log=read,write,function,role,ddl,misc,misc_set", \
     "-c", "pgaudit.log_catalog=off", \
     "-c", "pgaudit.log_relation=off", \
     "-c", "pgaudit.log_parameter=off", \
     "-c", "logging_collector=on", \
     "-c", "log_destination=jsonlog", \
     "-c", "log_directory=/var/log/cirks-db", \
     "-c", "log_filename=postgresql-%a.log", \
     "-c", "log_rotation_age=1d", \
     "-c", "log_rotation_size=0", \
     "-c", "log_truncate_on_rotation=on", \
     "-c", "log_file_mode=0644", \
     "-c", "log_timezone=UTC"]
