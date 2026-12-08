.PHONY: up down logs dev-frontend dev-backend build typecheck lint test migrate seed e2e-mock e2e-live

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

migrate:
	npm --prefix backend run migrate

seed:
	npm --prefix backend run seed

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
	.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts tests/unit/cartStore.test.ts
	npm --prefix backend test

e2e-mock:
	cmd /c "cd frontend && .\node_modules\.bin\playwright.cmd test --grep @mock"

e2e-live:
	cmd /c "cd frontend && set USE_MOCKS=false && .\node_modules\.bin\playwright.cmd test --grep @live"
