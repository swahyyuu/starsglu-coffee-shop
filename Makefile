.PHONY: up down logs dev-frontend dev-backend build typecheck lint test

up:
	docker compose -f devops/compose.local.yaml up -d

down:
	docker compose -f devops/compose.local.yaml down

logs:
	docker compose -f devops/compose.local.yaml logs -f

dev-frontend:
	npm --prefix frontend run dev

dev-backend:
	npm --prefix backend run dev

build:
	npm --prefix shared run build
	npm --prefix frontend run build
	npm --prefix backend run build

typecheck:
	npm --prefix shared run typecheck
	npm --prefix frontend run typecheck
	npm --prefix backend run typecheck

lint:
	npm --prefix shared run lint
	npm --prefix frontend run lint
	npm --prefix backend run lint

test:
	.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts
	npm --prefix backend test
