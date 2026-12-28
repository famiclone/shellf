.DEFAULT_GOAL := help

# Remote home server settings (override via env, CLI args, or .env.deploy)
-include .env.deploy
DEPLOY_HOST ?=
DEPLOY_DIR  ?= /opt/shellf
SSH_PORT    ?= 22
SSH_OPTS    ?= -p $(SSH_PORT)
SSH_CMD     := ssh $(SSH_OPTS) $(DEPLOY_HOST)
COMPOSE     ?= docker compose

# Files and directories excluded when syncing to the remote server
RSYNC_EXCLUDES := \
	--exclude '.git/' \
	--exclude 'node_modules/' \
	--exclude '.turbo/' \
	--exclude 'dist/' \
	--exclude 'data/' \
	--exclude 'backups/' \
	--exclude '.env' \
	--exclude '.env.deploy' \
	--exclude 'nginx/.htpasswd' \
	--exclude 'apps/frontend/public/emulator/' \
	--exclude '*.tsbuildinfo' \
	--exclude '.DS_Store'

.PHONY: help setup dev build lint test \
	db-generate db-migrate db-seed emulator \
	htpasswd check-env check-htpasswd \
	up down restart logs status clean \
	check-deploy sync deploy \
	remote-up remote-down remote-restart remote-logs remote-status remote-backup ssh

help: ## Show available commands
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

# --- Local Development ---

setup: ## Install dependencies and initialize .env if missing
	bun install
	@test -f .env || (cp .env.example .env && echo "Created .env from .env.example")

dev: ## Run frontend and backend in watch mode
	bun run dev

build: ## Build production bundles for all workspaces
	bun run build

lint: ## Typecheck all workspaces
	bun run lint

test: ## Run unit tests across all workspaces
	bun run test

emulator: ## Download/setup EmulatorJS assets locally
	bun run setup:emulator

db-generate: ## Generate Drizzle SQLite migrations
	bun run db:generate

db-migrate: ## Apply pending database migrations
	bun run db:migrate

db-seed: ## Seed default kinds and console groups
	bun run db:seed

# --- Local Docker ---

check-env:
	@test -f .env || (echo "Error: .env not found. Run 'make setup' first." && exit 1)

HTPASSWD_USER ?= admin

htpasswd: ## Create nginx/.htpasswd (usage: make htpasswd HTPASSWD_USER=admin)
	@if command -v htpasswd >/dev/null 2>&1; then \
		htpasswd -c nginx/.htpasswd "$(HTPASSWD_USER)"; \
	elif command -v openssl >/dev/null 2>&1; then \
		printf "Enter password for %s: " "$(HTPASSWD_USER)"; \
		PASS="$$(openssl passwd -6)"; \
		printf "%s:%s\n" "$(HTPASSWD_USER)" "$$PASS" > nginx/.htpasswd; \
		echo "Created nginx/.htpasswd"; \
	else \
		echo "Error: install htpasswd (apache2-utils) or openssl."; exit 1; \
	fi

check-htpasswd:
	@if [ ! -s nginx/.htpasswd ] && ! grep -q '^NGINX_HTPASSWD=' .env 2>/dev/null; then \
		echo "Warning: nginx/.htpasswd is missing or empty and NGINX_HTPASSWD is not set in .env."; \
		echo "Run 'make htpasswd HTPASSWD_USER=admin' before accessing Nginx."; \
	fi

up: check-env check-htpasswd ## Build and start Docker stack locally (detached)
	$(COMPOSE) up --build -d

down: ## Stop and remove local Docker containers
	$(COMPOSE) down

restart: ## Restart local Docker containers
	$(COMPOSE) restart

logs: ## Follow local Docker container logs
	$(COMPOSE) logs -f --tail=100

status: ## Show local Docker container status
	$(COMPOSE) ps

clean: ## Remove build artifacts and turbo cache
	rm -rf .turbo apps/backend/dist apps/frontend/dist apps/frontend/tsconfig.tsbuildinfo

# --- Remote Home Server Deployment ---

check-deploy:
	@if [ -z "$(DEPLOY_HOST)" ]; then \
		echo "Error: DEPLOY_HOST is not set."; \
		echo "Set it in .env.deploy or pass it directly: make deploy DEPLOY_HOST=user@home-server"; \
		exit 1; \
	fi

sync: check-deploy ## Sync repository files to the home server via rsync
	$(SSH_CMD) "mkdir -p '$(DEPLOY_DIR)'"
	rsync -avz --delete -e "ssh $(SSH_OPTS)" $(RSYNC_EXCLUDES) ./ "$(DEPLOY_HOST):$(DEPLOY_DIR)/"

deploy: sync ## Sync code to home server, rebuild, and restart Docker stack
	$(SSH_CMD) "cd '$(DEPLOY_DIR)' && \
		([ -f .env ] || cp .env.example .env) && \
		$(COMPOSE) up --build -d && \
		$(COMPOSE) ps"

remote-up: check-deploy ## Start Docker stack on the home server (without rsync)
	$(SSH_CMD) "cd '$(DEPLOY_DIR)' && $(COMPOSE) up --build -d && $(COMPOSE) ps"

remote-down: check-deploy ## Stop Docker stack on the home server
	$(SSH_CMD) "cd '$(DEPLOY_DIR)' && $(COMPOSE) down"

remote-restart: check-deploy ## Restart Docker stack on the home server
	$(SSH_CMD) "cd '$(DEPLOY_DIR)' && $(COMPOSE) restart"

remote-logs: check-deploy ## Follow Docker logs on the home server
	$(SSH_CMD) "cd '$(DEPLOY_DIR)' && $(COMPOSE) logs -f --tail=100"

remote-status: check-deploy ## Show Docker container status on the home server
	$(SSH_CMD) "cd '$(DEPLOY_DIR)' && $(COMPOSE) ps"

remote-backup: check-deploy ## Back up SQLite database on the home server
	$(SSH_CMD) "cd '$(DEPLOY_DIR)' && \
		mkdir -p backups && \
		TS=\$$(date +%Y%m%d-%H%M%S) && \
		if [ -f data/shellf.db ]; then \
			if command -v sqlite3 >/dev/null 2>&1; then \
				sqlite3 data/shellf.db \".backup 'backups/shellf-\$$TS.db'\"; \
			else \
				cp data/shellf.db \"backups/shellf-\$$TS.db\"; \
			fi && \
			echo \"Backup saved to $(DEPLOY_DIR)/backups/shellf-\$$TS.db\"; \
		else \
			echo 'Error: data/shellf.db not found on remote.'; exit 1; \
		fi"

ssh: check-deploy ## Open SSH shell in the remote project directory
	$(SSH_CMD) -t "cd '$(DEPLOY_DIR)' && exec \$$SHELL -l"
