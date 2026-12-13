# AGENTS.md — StarsGlu Cafe Engineering & Governance Contract

## 1. Project Identity & Authoritative Spec Links
- **Brand:** StarsGlu Cafe (In-Store QR Ordering, Cashier POS & Admin Billing System)
- **Currency & Timezone:** Integer IDR (`Rp`, zero floating-point math) | `Asia/Jakarta` (WIB / `UTC+7`)
- **Authoritative Specifications (Read Before Coding):**
  - `@docs/PASS0-DISCOVERY.md` — Locked discovery decisions & V1/V2 boundaries
  - `@docs/PRD.md` — Functional requirements (`FR-01`–`FR-15` + Stage 2.5 deltas `A1`–`E1`), RBAC matrix, user journeys, NFRs
  - `@docs/DESIGN.md` — Global color palette, typography, `4px` spacing, component anatomy, visual guardrails
  - `@docs/Architecture.md` — Monorepo layout, PostgreSQL schema, REST/SSE contracts, workers, K8s/Helm runtime
  - `@docs/stories.md` — Ordered delivery backlog (`US-01`–`US-17` + Stage 2.5 Batches `2.5A`–`2.5Q`) across Stages 0B–4

## 2. Hard Invariants (NEVER Violate)
1. **Zero Incremental Public IDs & Unified 6-Char Tracking Code:** Never expose auto-increment integer IDs in URLs, API payloads, or receipts. Use **UUID v4** for entity IDs, **6-char crypto-random `SGC-XXXXXX`** (unambiguous alphabet excluding `0/O/1/I`, minted at order creation for immediate `/check-order` tracking from `WAITING_PAYMENT` through `COMPLETED`, with legacy 8-char lookup compatibility), and **`INV-YYYYMMDD-XXXXXX`** (WIB date + 6 random unambiguous chars) for invoices.
2. **Strict Integer IDR Math, Service Charge & Separated 11% PB1 Tax:** Never use floats/decimals for currency. All prices, discounts, Admin-configurable **Service Charge** (`store_settings.service_charge_idr`, default `Rp 2.000` on Table/Counter/`TAKE_AWAY`), `11%` PB1 Tax (`ROUND((Subtotal - Discount + Service Charge) * 0.11)`), and optional `Rp 500` Cash rounding ("Dibuletin" round-UP) must be exact integer IDR. **`11%` PB1 Tax is tracked separately as Government Tax Payable** and excluded from **Net Shop Revenue**.
3. **Three Isolated Surfaces, Three Staff Roles (`DEVELOPER` / `ADMIN` / `CASHIER`):**
   - Customer App (`/`, `/menu`, `/checkout`, `/check-order`): 100% account-free; universal Cafe QR points directly to `/menu` (strict canonical URL guard preserving only allowlisted params such as active `?table=`).
   - Cashier POS (`/cashier/orders`): `CASHIER` and `DEVELOPER` roles (`ADMIN` receives `403 Forbidden` on `/api/v1/cashier/*`; `CASHIER` receives `403 Forbidden` on `/api/v1/admin/*`).
   - Admin Back-Office (`/admin/*`): `ADMIN` and `DEVELOPER` roles (`ADMIN` cannot create, edit, deactivate, or reset passwords of `DEVELOPER` accounts).
   - `DEVELOPER` role: Full access across both Cashier POS and Admin Back-Office with surface switcher.
   - **No Barista role, no Daily Cafe PIN, no customer accounts/OTP.**
   - Staff sessions enforce a role-aware sliding inactivity auto-logout in Redis (`60m` Cashier, `15m` Admin/Developer) + frontend warning modal (`T - 60s` -> one-time `sessionStorage` flash flag + clean `/login`).
4. **Immutable Financial & Audit Records:**
   - Paid orders (`PAID`, `IN_PROGRESS`, `READY`, `COMPLETED`) and `invoices` are strictly immutable (`409 ORDER_IMMUTABLE` on edit attempts).
   - Every Cashier edit, status transition, product/stock change, staff security/OTP event, and Sales PDF export must write to its immutable audit log table (`store_settings` tracks `updated_by` and `updated_at`).
5. **100% Stateless Compute:** Never write uploaded product images or session files to local container disk. Media goes to **MinIO/S3** (`<= 2MB`, magic-byte verified); sessions, idle timers, rate limits, Email OTP hashes, SSE Pub/Sub, and worker locks go to **Redis**.
6. **Net Shop Revenue, Rounding Nominal & Tax Payable Reconciliation:** Track `Rounding Nominal` both as a standalone KPI and as its own dedicated revenue category alongside `Service Charge` and product categories inside **Net Shop Revenue** (`Net Product Sales + Service Charge + Rounding Nominal`), with **`11%` PB1 Tax** accounted separately as **Government Tax Payable** (`Gross Collected = Net Shop Revenue + Government Tax Payable`) across Dashboard, Sales, and PDF reports.
7. **Global Non-Replayable Status URL Rule:** Transient UI state (timeouts, flash notices, errors) must never be triggered from replayable URL query params (e.g., `/login` strips all query strings via `replace` and consumes one-time `sessionStorage` flags deleted immediately on mount).

## 3. Scoped Rule Files (Auto-Enforced by Path)
- `frontend/**` → Follow `@.agents/rules/frontend-ui.md`
- `backend/**` → Follow `@.agents/rules/backend-api.md`
- `devops/**`, `**/Dockerfile`, `.github/**` → Follow `@.agents/rules/devops-k8s.md`

## 4. Pipeline & Verification Gates
- **Stage 0B:** Initialize monorepo, `devops/compose.local.yaml`, and `frontend/src/styles/tokens.css` from `docs/DESIGN.md`.
- **Stage 1:** Build all 3 UI surfaces with MSW mocks and pass Playwright `@mock` + `axe-core` WCAG 2.1 AA (`0` critical/serious issues).
- **Stage 2:** Build Fastify API, PostgreSQL migrations, MinIO, Mailpit OTP, and 30-min auto-cancel worker; pass Playwright `@live` against `compose.local.yaml` + `/graphify` zero-cycle check.
- **Stage 2.5:** Complete V1.1–V1.6 stabilization & deltas (`Batches 2.5A`–`2.5Q`), unified test folders (`backend/tests/unit/`, `backend/tests/integration/`, `frontend/tests/e2e/`), `0` ESLint warnings, `0` console 404s, incremental `/graphify`, and `/ponytail-audit` gate.
- **Stage 3:** Pass non-root Docker builds, Trivy scan (`0 CRITICAL` CVEs), capsulated `/playwright-ci` (`compose.ci.yaml`), and `helm lint`.
- **Stage 4:** Production cutover, OpenTelemetry/Prometheus/Grafana/Loki/Alertmanager dashboards, and verified `pg_dump` restore drill.

## 5. Codebase Navigation (Graphify)
- Always check and read `graphify-out/GRAPH_REPORT.md` first (when present) before broad file searches across `shared/`, `backend/`, or `frontend/`.
- Do **NOT** rebuild `graphify-out/` on routine tasks; keep `graphify-out/` ignored in `.gitignore` and `.dockerignore`.

## 6. Minimal-Diff Engineering (Ponytail)
- Make the smallest working change: reuse existing `@starsglu/contracts`, DB, auth, and UI helpers; avoid speculative wrappers or drive-by refactors.
- **NEVER** strip input validation, RBAC guards, PostgreSQL transactions/row locks, integer-only IDR math, error handling, accessibility, or immutable audit logs.
- End each task summary with 1–2 lines noting anything skipped/not checked plus any risk to watch.
