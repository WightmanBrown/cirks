# CIRKS container helpers. `make help` lists targets.
#
# Convenience wrappers around docker compose for a developer or a hand install;
# docs/INSTALL.md and deploy/install.sh do not use them. Run from the repo root.
#
# Make variables (override on the command line, `make up COMPOSE="sudo docker compose"`):
#   IMAGE       the image tag `build` and `bundle` use (cirks:latest — the tag
#               docker-compose.yml expects)
#   COMPOSE     the compose command
#   BUNDLE_DIR  where `bundle` writes
# `?=` sets a value only if it is not already set — and an environment variable
# of the same name counts as set, so DB_USER/DB_NAME exported in your shell
# (e.g. from riskapp/.env) override the defaults below.
#
# Inside recipes `$$` is a literal `$` for the shell; `$(X)` is a Make variable.
IMAGE       ?= cirks:latest
COMPOSE     ?= docker compose
BUNDLE_DIR  ?= dist-bundle
# The database image (PostgreSQL with pgaudit, docker/db), named as in
# docker-compose.yml so the bundle carries exactly the image compose will ask
# for (an air-gapped host can neither fetch nor build another).
DB_IMAGE    := $(shell awk '/image: cirks-db:/ {print $$2; exit}' docker-compose.yml)

.DEFAULT_GOAL := help

.PHONY: help
# Prints every target that has a `## description` on its line.
help: ## List targets
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) \
	  | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

.PHONY: build
build: ## Build the app image and the database image
	docker build -t $(IMAGE) .
	docker build -t $(DB_IMAGE) docker/db

.PHONY: up
up: ## Start the stack (build if needed), detached
	$(COMPOSE) up -d --build

.PHONY: down
down: ## Stop the stack (keep volumes)
	$(COMPOSE) down

.PHONY: logs
logs: ## Follow app logs
	$(COMPOSE) logs -f app

.PHONY: fresh
fresh: ## Tear down INCLUDING volumes, then bring up a clean install
	$(COMPOSE) down -v
	$(COMPOSE) up -d --build

.PHONY: smoke
# Polls /health on the PUBLISHED app port for up to 2 minutes.
# NB on Docker 28+ the app port is not published (see docker-compose.yml,
# `networks:`), so this fails there unless reached through Caddy.
smoke: ## Wait for the app and assert /health responds 200
	@echo "Waiting for http://localhost:$${APP_PORT:-8080}/health …"
	@for i in $$(seq 1 60); do \
	  code=$$(curl -s -o /dev/null -w '%{http_code}' http://localhost:$${APP_PORT:-8080}/health || true); \
	  if [ "$$code" = "200" ]; then echo "OK — /health is 200"; exit 0; fi; \
	  sleep 2; \
	done; \
	echo "FAILED — /health never returned 200" >&2; \
	$(COMPOSE) logs --tail=50 app >&2; exit 1

.PHONY: fresh-smoke
fresh-smoke: fresh smoke ## Clean install + smoke test (the CI-style loop)

.PHONY: tls-up
tls-up: ## Start with the bundled Caddy TLS terminator (set CIRKS_DOMAIN + CIRKS_TLS in .env)
	$(COMPOSE) -f docker-compose.yml -f deploy/docker-compose.tls.yml up -d --build

# Backup/restore assume the compose .env DB defaults (DB_USER/DB_NAME=cirks);
# override on the command line if you changed them, e.g. `make backup DB_USER=foo`.
DB_USER ?= cirks
DB_NAME ?= cirks

.PHONY: backup
# A database-only dump (no attachments: deploy/backup.sh takes both). Make runs
# the recipe with /bin/sh and no pipefail, so if pg_dump fails the gzip still
# succeeds and a small, useless file is written with no error — check the
# size it prints. The file is created with your normal umask (often readable
# by other users) although it holds every password hash.
backup: ## Dump the database to ./backups/manual-<UTC>.sql.gz
	@mkdir -p backups
	@ts=$$(date -u +%Y%m%dT%H%M%SZ); out=backups/manual-$$ts.sql.gz; \
	$(COMPOSE) exec -T db pg_dump -U $(DB_USER) $(DB_NAME) | gzip > $$out; \
	echo "wrote $$out ($$(du -h $$out | cut -f1))"

.PHONY: restore
# Drops everything in the public schema, then replays a plain-SQL dump
# (make backup, deploy/backup.sh, or a pre-migrate dump copied out of the
# backups volume). Stop the app first (`docker compose stop app`) so nothing
# writes meanwhile, then `docker compose up -d`, which re-runs migrate (applying
# anything newer than the dump) and gives the app role its grants again.
# psql is not given ON_ERROR_STOP, so it carries on past errors: read the output.
restore: ## Restore FILE=backups/<f>.sql.gz — DESTRUCTIVE: drops + reloads the schema
	@test -n "$(FILE)" || { echo "usage: make restore FILE=backups/<file>.sql.gz"; exit 1; }
	@test -f "$(FILE)" || { echo "no such file: $(FILE)"; exit 1; }
	@echo "This will DROP the current schema and restore from $(FILE). Ctrl-C to abort."; sleep 4
	$(COMPOSE) exec -T db psql -U $(DB_USER) -d $(DB_NAME) -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
	gunzip -c $(FILE) | $(COMPOSE) exec -T db psql -U $(DB_USER) -d $(DB_NAME)
	@echo "restored from $(FILE)"

.PHONY: bundle
# For a machine with no internet: saves the app and db images into one archive
# with the compose file. NB it does not copy deploy/ (Caddyfile, TLS overlay),
# which a current install needs to be reachable (see docker-compose.yml, `networks:`).
bundle: build ## Build an air-gapped offline bundle (docker save + compose + runbook)
	mkdir -p $(BUNDLE_DIR)
	docker save $(IMAGE) $(DB_IMAGE) | gzip > $(BUNDLE_DIR)/cirks-images.tar.gz
	cp docker-compose.yml .env.docker.example $(BUNDLE_DIR)/
	cp docs/deployment.md $(BUNDLE_DIR)/README.md
	@echo "Bundle ready in $(BUNDLE_DIR)/ — transfer it, then on the host:"
	@echo "  docker load < cirks-images.tar.gz && cp .env.docker.example .env && docker compose up -d"
