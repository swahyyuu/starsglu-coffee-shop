.PHONY: up down logs dev-frontend dev-backend typecheck lint test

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

typecheck:
	npm --prefix frontend run typecheck
	npm --prefix backend run typecheck

lint:
	npm --prefix frontend run lint
	npm --prefix backend run lint

test:
	npm --prefix backend test
