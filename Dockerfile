# CIRKS — production image (single Express service: serves /public + /api/v1)
#
# Multi-stage:
#   1. frontend-build  — builds the Vite bundle into /build/public
#   2. backend-deps    — installs production-only backend node_modules
#   3. runtime         — slim Node + postgresql-client-17 (psql for the baseline
#                        load, pg_dump for the pre-migrate backup), app + bundle
#
# Build context is the repo ROOT (needs both riskapp/ and riskapp-frontend/).
#   docker build -t cirks:latest .
# Normally built by `docker compose up -d --build` (install), `make build`, or
# .github/workflows/release.yml (amd64 + arm64, pushed to ghcr.io).
# What is left out of the context is listed in .dockerignore.
#
# A failed build names the stage: `frontend-build` (npm ci / vite errors, same
# as `npm run build` locally), `backend-deps` (npm ci: lockfile out of step with
# package.json), `runtime` (apt / PGDG download, or the PG_CLIENT_MIN check).
#
# Override an ARG with `docker build --build-arg NODE_IMAGE=… .`.
#
# Node.js is pinned to an exact release, in all three stages, so a rebuild
# always gets that release: a floating tag such as node:24-bookworm-slim, once
# cached on a machine, is not fetched again by `docker compose up --build`.
# Move it on with each Node.js security release (nodejs.org/en/blog/vulnerability).
# 24 is the LTS line, supported until 2028-04-30; 20 ended on 2026-04-30.
ARG NODE_IMAGE=node:24.23.0-bookworm-slim

# ── Stage 1: build the React/Vite frontend ──────────────────────────────────────
FROM ${NODE_IMAGE} AS frontend-build
WORKDIR /build/riskapp-frontend
# Install deps first (cached unless the lockfile changes).
COPY riskapp-frontend/package.json riskapp-frontend/package-lock.json ./
RUN npm ci
# Build — vite outDir is ../public → lands at /build/public.
COPY riskapp-frontend/ ./
RUN npm run build

# ── Stage 2: production backend dependencies ────────────────────────────────────
FROM ${NODE_IMAGE} AS backend-deps
WORKDIR /app/riskapp
COPY riskapp/package.json riskapp/package-lock.json ./
RUN npm ci --omit=dev

# ── Stage 3: runtime ────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS runtime

# postgresql-client-17 from the PGDG repo. The bundled DB server is PG17, and
# pg_dump refuses to dump a server newer than itself — so the client major
# version must match (Debian's own psql is 15). Installed at build time; the
# resulting image is fully self-contained for air-gapped `docker save` bundles.
#
# PG_CLIENT_MIN is the oldest client the build accepts (17.11 fixed code
# execution in pg_dump and psql: CVE-2026-19385, CVE-2026-18408; 17.12 is the
# security release of 2026-11-12). Raise it with each PostgreSQL security
# release, together with the db image (docker/db/Dockerfile, docker-compose.yml): changing it also makes Docker rebuild this layer instead of
# reusing a cached one holding the old client.
ARG PG_CLIENT_MIN=17.12
# One RUN so the apt lists and the download tools never reach a layer.
#   set -eux: stop on the first error, and print each command as it runs.
#   The PGDG signing key is downloaded and named in the source line
#   (signed-by=), so apt trusts that key for that repository only.
#   dpkg --compare-versions fails the build if PGDG served an older client.
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends curl ca-certificates gnupg; \
    install -d /usr/share/postgresql-common/pgdg; \
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
      -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc; \
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] http://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
      > /etc/apt/sources.list.d/pgdg.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends postgresql-client-17; \
    v="$(psql --version | awk '{print $3}')"; \
    dpkg --compare-versions "$v" ge "$PG_CLIENT_MIN" \
      || { echo "postgresql-client-17 is $v, older than PG_CLIENT_MIN $PG_CLIENT_MIN" >&2; exit 1; }; \
    apt-get purge -y --auto-remove curl gnupg; \
    rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
# The release this image is, shown in Help → About CIRKS and put in bug reports
# (lib/helpMenuSettings.js). The Release workflow passes the tag's version;
# build by hand with `docker build --build-arg CIRKS_VERSION=1.7.0 .`. Left
# blank, CIRKS says the version is not known. Declared here, in the last stage,
# so a new version does not rebuild the stages before it.
ARG CIRKS_VERSION=
ENV CIRKS_VERSION=${CIRKS_VERSION}
WORKDIR /app

# Backend source + production deps.
COPY --from=backend-deps /app/riskapp/node_modules ./riskapp/node_modules
COPY riskapp/ ./riskapp/

# Built frontend bundle → app.js serves it from path.join(__dirname,'../../public').
COPY --from=frontend-build /build/public ./public

# Entrypoint: `migrate` (backup → migrate → seed → roles, as the owner), `tools`
# (one admin command, as the owner) or the app (its restricted role, then
# start). docker-compose.yml runs all three.
COPY docker/entrypoint.sh /usr/local/bin/cirks-entrypoint
RUN chmod +x /usr/local/bin/cirks-entrypoint

# Persisted at runtime via named volumes (see docker-compose.yml).
#   /app/riskapp/uploads/meetings  — meeting attachments
#   /app/backups                   — pre-migrate pg_dump archives (migrate container only)
#   /app/app-db                    — the app role's database password, written by migrate,
#                                    read by the app (H-01); only the node user can open it
RUN mkdir -p /app/riskapp/uploads/meetings /app/backups /app/app-db

# Drop privileges — the stock `node` user ships in the base image.
RUN chown -R node:node /app/riskapp/uploads /app/backups /app/app-db && chmod 700 /app/app-db
USER node

EXPOSE 3000

# Container-level liveness. (docker-compose.yml defines no healthcheck of its
# own for the app — only for db — so this is the one compose and install.sh use;
# the log-shipper waits on it.)
# Checks every 30 s that GET /health answers 200; 3 failures in a row mark the
# container "unhealthy" (`docker compose ps`). The first 40 s do not count.
# install.sh waits for "healthy" before it goes on.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

# No CMD: with no command the entrypoint runs in app mode; compose's migrate
# service passes "migrate".
ENTRYPOINT ["cirks-entrypoint"]
