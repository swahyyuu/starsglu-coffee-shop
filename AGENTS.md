# AGENTS.md — StarsGlu Cafe Engineering & Governance Contract

## 1. Project Identity & Authoritative Spec Links
- **Brand:** StarsGlu Cafe (In-Store QR Ordering, Cashier POS & Admin Billing System)
- **Currency & Timezone:** Integer IDR (`Rp`, zero floating-point math) | `Asia/Jakarta` (WIB / `UTC+7`)
- **Authoritative Specifications (Read Before Coding):**
  - `@docs/PASS0-DISCOVERY.md` — Locked discovery decisions & V1/V2 boundaries
  - `@docs/PRD.md` — Functional requirements (`FR-01`–`FR-15`), RBAC matrix, user journeys, NFRs
  - `@docs/DESIGN.md` — Global color palette, typography, `4px` spacing, component anatomy, visual guardrails
  - `@docs/Architecture.md` — Monorepo layout, PostgreSQL schema, REST/SSE contracts, workers, K8s/Helm runtime
  - `@docs/stories.md` — Ordered delivery backlog (`US-01`–`US-17`) across Stages 0B–4

## 2. Hard Invariants (NEVER Violate)
1. **Zero Incremental Public IDs:** Never expose auto-increment integer IDs in URLs, API payloads, or receipts. Use **UUID v4** for entity IDs, **8-char crypto-random `SGC-XXXXXXXX`** for receipt checks, and **`INV-YYYYMMDD-XXXXXX`** (random 6-char suffix) for invoices.
2. **Strict Integer IDR Math:** Never use floats/decimals for currency. All prices, discounts, `11%` post-discount tax (`ROUND((Subtotal - Discount) * 0.11)`), and optional `Rp 500` Cash rounding ("Dibuletin" round-UP) must be exact integer IDR.
3. **Three Isolated Surfaces, Two Staff Roles Only:**
   - Customer App (`/`, `/menu`, `/checkout`, `/check-order`): 100% account-free; universal Cafe QR points directly to `/menu`.
   - Cashier POS (`/cashier/orders`): `CASHIER` role (and `ADMIN`); strictly `403 Forbidden` on `/api/v1/admin/*`.
   - Admin Back-Office (`/admin/*`): `ADMIN` role only.
   - **No Barista role, no Daily Cafe PIN, no customer accounts/OTP.**
4. **Immutable Financial & Audit Records:**
   - Paid orders (`PAID`, `IN_PROGRESS`, `READY`, `COMPLETED`) and `invoices` are strictly immutable (`409 ORDER_IMMUTABLE` on edit attempts).
   - Every Cashier edit, status transition, product/stock change, and Sales PDF export must write to its immutable audit log table.
5. **100% Stateless Compute:** Never write uploaded product images or session files to local container disk. Media goes to **MinIO/S3** (`<= 2MB`, magic-byte verified); sessions, rate limits, Email OTP hashes, SSE Pub/Sub, and worker locks go to **Redis**.
6. **Rounding Nominal Accounting:** Track `Rounding Nominal` both as a standalone KPI and as its own dedicated revenue category joined into `Total Revenue` (`Net Product Sales + Tax 11% + Rounding Nominal`) across Dashboard, Sales, and PDF reports.

## 3. Scoped Rule Files (Auto-Enforced by Path)
- `frontend/**` → Follow `@.agents/rules/frontend-ui.md`
- `backend/**` → Follow `@.agents/rules/backend-api.md`
- `devops/**`, `**/Dockerfile`, `.github/**` → Follow `@.agents/rules/devops-k8s.md`

## 4. Pipeline & Verification Gates
- **Stage 0B:** Initialize monorepo, `devops/compose.local.yaml`, and `frontend/src/styles/tokens.css` from `docs/DESIGN.md`.
- **Stage 1:** Build all 3 UI surfaces with MSW mocks and pass Playwright `@mock` + `axe-core` WCAG 2.1 AA (`0` critical/serious issues).
- **Stage 2:** Build Fastify API, PostgreSQL migrations, MinIO, Mailpit OTP, and 30-min auto-cancel worker; pass Playwright `@live` against `compose.local.yaml` + `/graphify` zero-cycle check.
- **Stage 3:** Pass non-root Docker builds, Trivy scan (`0 CRITICAL` CVEs), capsulated `/playwright-ci` (`compose.ci.yaml`), and `helm lint`.
- **Stage 4:** Production cutover, OpenTelemetry/Prometheus/Grafana/Loki/Alertmanager dashboards, and verified `pg_dump` restore drill.

## 5. Codebase Navigation (Graphify)
- Always check and read `graphify-out/GRAPH_REPORT.md` first (when present) before broad file searches across `shared/`, `backend/`, or `frontend/`.
- Do **NOT** rebuild `graphify-out/` on routine tasks; keep `graphify-out/` ignored in `.gitignore` and `.dockerignore`.

## 6. Minimal-Diff Engineering (Ponytail)
- Make the smallest working change: reuse existing `@starsglu/contracts`, DB, auth, and UI helpers; avoid speculative wrappers or drive-by refactors.
- **NEVER** strip input validation, RBAC guards, PostgreSQL transactions/row locks, integer-only IDR math, error handling, accessibility, or immutable audit logs.
- End each task summary with 1–2 lines noting anything skipped/not checked plus any risk to watch.