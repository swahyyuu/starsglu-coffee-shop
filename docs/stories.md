# Implementation Stories & Delivery Backlog (stories.md): StarsGlu Cafe

* **Status:** Locked for V1 Build
* **Version:** 1.0.0
* **Brand:** StarsGlu Cafe (`Asia/Jakarta` WIB `UTC+7` | Integer IDR `Rp`)
* **Linked Specs:** `docs/PASS0-DISCOVERY.md` | `docs/PRD.md` | `docs/DESIGN.md` | `docs/Architecture.md` | `AGENTS.md`
* **Execution Cadence:** Stage 0B (Scaffold & Tokens) → Stage 1 (Frontend UI + Mocked Playwright `@mock`) → Stage 2 (Backend, PostgreSQL, Redis, MinIO, Mailpit, Live E2E `@live` + `/graphify`) → Stage 3 (Kubernetes/Helm, CI-Capsulated `/playwright-ci`, Trivy) → Stage 4 (Production Cutover, Failover & SRE Observability)

---

## Epic 0 — Stage 0B: Monorepo Bootstrap, Design Tokens & Local Runtime Foundation

### [x] `US-01`: Monorepo & Docker Compose Local Runtime Initialization
* **Stage:** 0B | **Priority:** P0 | **Links:** `Architecture.md §1.3, §5`
* **User Story:** As a developer, I want the monorepo (`frontend/`, `backend/`, `devops/`) and `devops/compose.local.yaml` configured so PostgreSQL 16, Redis 7, MinIO, and Mailpit boot cleanly with a single command.
* **Acceptance Criteria:**
  1. `frontend/` initialized with React 19 + Vite + TypeScript + Playwright; `backend/` initialized with Node.js 22 + Fastify 5 + TypeScript + Vitest.
  2. `devops/compose.local.yaml` starts PostgreSQL 16, Redis 7, MinIO (auto-creating public-read product media bucket), and Mailpit (`:1025` SMTP / `:8025` HTTP API).
  3. Backend exposes `GET /healthz` (`200 OK`) and `GET /readyz` (verifying PG + Redis + MinIO connectivity).

### [x] `US-02`: Global Design Token Seeding & Shared IDR / Denomination Utilities
* **Stage:** 0B | **Priority:** P0 | **Links:** `DESIGN.md §1–§4`, `PRD.md FR-10`
* **User Story:** As a frontend engineer, I want `frontend/src/styles/tokens.css` and shared IDR/denomination utilities seeded from `docs/DESIGN.md` so all three surfaces share exact brand tokens and deterministic Rupiah math.
* **Acceptance Criteria:**
  1. `tokens.css` defines Storm Green (`#0F282F`), Pure White (`#FFFFFF`), Vivid Cyan (`#02EFF0`), `--color-accent-text: #007A7C`, semantic status tokens, `4px` spacing rhythm, radii, and `tabular-nums` utility classes.
  2. Shared `formatIdr(amount)` renders `Rp 69.000` with zero floating-point drift.
  3. Shared `calculateCashChangeDenominations(cashReceived, finalTotal)` passes unit tests for `[100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100]` and `unbreakable_remainder_idr`.

---

## Epic 1 — Stage 1: Customer Web App UI & Mocked E2E (`@mock`)

### [x] `US-03`: StarsGlu Cafe Public Landing Page (`/`) & Universal QR Menu (`/menu`)
* **Stage:** 1 | **Priority:** P0 | **Links:** `PRD.md FR-01, FR-02`, `DESIGN.md §4.3`
* **User Story:** As a walk-in guest, I want a brand landing page at `/` and a QR-direct `/menu` with sticky Search, Category tabs, and Filter controls so I can find and customize drinks effortlessly without creating an account.
* **Acceptance Criteria:**
  1. `/` displays StarsGlu Cafe hero, featured highlights, `Order Menu` CTA (`/menu`), and `Check Order Status` CTA (`/check-order`).
  2. `/menu` renders a sticky toolbar (Search input, Category pills, `In Stock Only`, `Hot`/`Iced` chips, Price sort) over a `2-col` mobile (`390×844`) / `4-col` desktop (`1440×900`) grid with fixed-height skeletons (`CLS < 0.05`).
  3. `Sold Out` items render a danger badge and disabled `+` quick-add button.
  4. **Playwright `@mock`:** Verifies search + category + filter `AND` intersection and `Reset Filters`.

### [x] `US-04`: Product Detail Drawer, `2-Hour` Anti-Reset Cart & Checkout Stock-Check Prompt
* **Stage:** 1 | **Priority:** P0 | **Links:** `PRD.md FR-01, FR-02, FR-03`, `DESIGN.md §4.3`
* **User Story:** As a customer, I want to select required/optional modifiers, add an optional request, keep my cart across browser reloads for 2 hours, and receive an explicit prompt if an item sells out before payment.
* **Acceptance Criteria:**
  1. Product Detail Drawer enforces required `SINGLE` option groups, computes integer IDR unit price with add-on deltas, and supports a `140`-char `Optional Request`.
  2. Cart, selected table, customer name, and coupon persist in `localStorage` with a `2-hour` sliding TTL.
  3. Clicking `Proceed to Payment` calls `POST /api/v1/cart/validate-stock`; on `409 ITEM_SOLD_OUT`, `OutOfStockPromptModal` names the sold-out item(s) and offers `Remove Sold-Out Item(s) & Continue` without wiping valid items.
  4. **Playwright `@mock`:** Verifies reload persistence and out-of-stock prompt recovery.

### [x] `US-05`: Checkout (`/checkout`), Manual Coupon Picker, 11% Tax & `/check-order` Tracker
* **Stage:** 1 | **Priority:** P0 | **Links:** `PRD.md FR-04, FR-05, FR-06`, `DESIGN.md §2.1, §4.3`
* **User Story:** As a customer, I want to select my table (`T01`–`T20`), enter my name, browse/apply a discount coupon, see post-discount `11%` tax, submit a `WAITING_PAYMENT` slip, and later check my paid order status via `/check-order`.
* **Acceptance Criteria:**
  1. `/checkout` validates manual Table selection, free-form Customer Name, optional 1-per-order coupon, and `QR`/`Cash` payment intent, rendering `CheckoutSlipModal` with `SLIP-XXXX` and 30-minute countdown.
  2. `/check-order` accepts random Receipt ID (`SGC-XXXXXXXX`), displays live status stepper (`Paid → In Progress → Ready → Completed`) + itemized IDR receipt, and handles `404` / `429` cleanly.
  3. **Playwright `@mock`:** Covers full Customer happy path, coupon math, and `/check-order` lookup states.

---

## Epic 2 — Stage 1: Cashier POS & Admin Back-Office UI (`@mock`)

### [x] `US-06`: Staff Login (`/login`) & Cashier Split-Pane POS Workspace (`/cashier/orders`)
* **Stage:** 1 | **Priority:** P0 | **Links:** `PRD.md FR-07, FR-08, FR-09, FR-10`, `DESIGN.md §4.3`
* **User Story:** As a Cashier, I want a `65% / 35%` split-pane POS workspace with live order queue, catalog editor for unpaid orders, Receipt Preview, face-to-face availability checkbox, `Dibuletin` toggle, manual Cash Change + Rupiah Denomination Recommender, and `58mm/80mm` print receipt.
* **Acceptance Criteria:**
  1. Left pane switches between `Live Order Queue` (tabs + toggleable audio chime + `+ New Walk-In Order`) and `Edit / Walk-In Catalog` (modeled on `Coffee Shop UI Design Cashier.jpg` using StarsGlu Storm Green/White/Cyan tokens).
  2. Right docked panel displays live Receipt Preview, mandatory availability confirmation checkbox, `QR ↔ Cash` toggle, `Dibuletin: Yes/No` toggle (rounding UP to `Rp 500`), manual `cash_received_idr` input (never pre-filled), live change due, and Rupiah denomination recommendation chips.
  3. `@media print` stylesheet renders clean monochrome `58mm/80mm` thermal receipt highlighting `SGC-XXXXXXXX`.
  4. **Playwright `@mock`:** Verifies Cashier edit, `Rp 68.534 → Rp 69.000` rounding, manual `Rp 100.000` input → `1× Rp 20.000, 1× Rp 10.000, 1× Rp 1.000`, and fulfillment transitions.

### [x] `US-07`: Admin Dashboard, Products/Coupons/Orders/Sales & Email-OTP Staff UI (`/admin/*`)
* **Stage:** 1 | **Priority:** P1 | **Links:** `PRD.md FR-11–FR-15`, `DESIGN.md §4.3`
* **User Story:** As an Admin, I want back-office screens for Dashboard (with standalone + categorized `Rounding Nominal`), Products + Audit History, Coupons, All-Orders + Audit Timeline, Sales + PDF Export History, Tables/QR (`/menu`), and Email-OTP Staff onboarding.
* **Acceptance Criteria:**
  1. `/admin/dashboard` & `/admin/sales` display standalone `Rounding Nominal` KPI AND `Rounding Nominal` as its own revenue category row joined into `Total Revenue`.
  2. `/admin/products`, `/admin/orders`, and `/admin/sales` include slide-over Audit History drawers / export history tables.
  3. `/admin/staff` Create Staff modal enforces live password complexity checklist (8+ chars, upper+lower, number, symbol) + matching `Retype Password` + Step 2 `6-digit` Email OTP modal.
  4. **Playwright `@mock` + `@a11y`:** Runs `axe-core` WCAG 2.1 AA scan (`0` critical/serious issues) across Customer, Cashier, and Admin routes.

> **Stage 1 Exit Gate Verified:** `12/12` unit tests (`tsx --test`), `typecheck` (`0` errors), `lint` (`0` errors), `vite build` clean, and `38/38` Playwright `@mock` + `@a11y` tests passing across `desktop-chromium` (`1440×900`) and `mobile-chromium` (`390×844`) with `0` critical/serious WCAG 2.1 AA violations, `LCP < 2.0s`, `CLS < 0.05`, and full route/URL tamper coverage.

---

## Epic 3 — Stage 2: Backend Core, PostgreSQL Migrations, MinIO, Mailpit & Live Integration

### [x] `US-08`: PostgreSQL Schema Migrations & Seed Script
* **Stage:** 2 | **Priority:** P0 | **Links:** `Architecture.md §2`
* **User Story:** As a backend engineer, I want versioned SQL migrations creating all core and immutable audit tables with UUID v4 PKs, integer IDR checks, and indexes, plus a deterministic seed script.
* **Acceptance Criteria:**
  1. [x] Migrations create all 13 tables (`staff_users`, `cafe_tables`, `categories`, `products`, `product_option_groups`, `product_options`, `coupons`, `orders`, `order_items`, `invoices`, `order_audit_logs`, `product_audit_logs`, `sales_report_export_logs`).
  2. [x] Seed script populates `T01`–`T20` + `COUNTER`, default `ADMIN` & `CASHIER` accounts (Argon2id hashed), sample categories/products/options, and sample coupon.
* **Verification:** `npm --prefix backend test` (`6/6` tests passing across `src/app.test.ts` and `src/infra/migrate.test.ts` against live PostgreSQL 16), `npm --prefix backend run migrate` & `npm --prefix backend run seed` idempotent, `.\backend\node_modules\.bin\tsx.cmd --test tests/unit/*.test.ts` (`12/12` passing), and `typecheck`/`lint`/`build` (`0` errors) across `shared/`, `backend/`, and `frontend/`.

### [x] `US-09`: Auth, Two-Role RBAC & Real Email-OTP Staff Onboarding API
* **Stage:** 2 | **Priority:** P0 | **Links:** `PRD.md FR-07`, `Architecture.md §3.2, §3.3, §5.1`
* **User Story:** As an Admin, I want secure Argon2id login, Redis `httpOnly` sessions, strict `ADMIN` vs `CASHIER` RBAC guards, and real SMTP Email-OTP verification for new staff accounts.
* **Acceptance Criteria:**
  1. [x] `POST /api/v1/admin/staff` validates email, phone, username, mixed char+number+symbol password + retype match, stores `PENDING_EMAIL_VERIFICATION`, hashes 6-digit OTP in Redis (`10m` TTL, max 5 attempts), and sends email via SMTP (Mailpit in dev/CI).
  2. [x] `POST /api/v1/admin/staff/:id/verify-otp` activates the account; deactivated accounts immediately lose all Redis sessions (`401`); self-deactivation returns `409 CANNOT_SELF_DEACTIVATE`.
  3. [x] `CASHIER` calling any `/api/v1/admin/*` route returns `403 Forbidden`.
* **Verification:** `npm --prefix backend test` (`12/12` tests passing across `src/app.test.ts`, `src/infra/migrate.test.ts`, and `src/modules/auth/auth.test.ts` against live PostgreSQL 16, Redis 7, and Mailpit SMTP), `.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts tests/unit/cartStore.test.ts` (`12/12` passing), and `typecheck`/`lint`/`build` (`0` errors) across `shared/`, `backend/`, and `frontend/`.

### [x] `US-10`: Catalog CRUD, MinIO Image Upload (`<= 2MB`) & Product Audit History API
* **Stage:** 2 | **Priority:** P0 | **Links:** `PRD.md FR-02, FR-12`, `Architecture.md §3.1, §3.3`
* **User Story:** As an Admin/Cashier, I want product/category/option CRUD with MinIO/S3 image uploads, quick `Sold Out` toggles, and immutable `product_audit_logs`.
* **Acceptance Criteria:**
  1. [x] `POST /api/v1/admin/products/:id/image` validates magic bytes (`JPG/PNG/WebP`, `<= 2MB`) and streams to MinIO with UUID key (zero local disk writes).
  2. [x] Every create, update, soft-archive, and Cashier/Admin availability toggle writes `product_audit_logs` with before/after JSON snapshots.
* **Verification:** `npm --prefix backend test` (`17/17` tests passing across `src/app.test.ts`, `src/infra/migrate.test.ts`, `src/modules/auth/auth.test.ts`, and `src/modules/catalog/catalog.test.ts` against live PostgreSQL 16, Redis 7, MinIO, and Mailpit), `.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts tests/unit/cartStore.test.ts` (`12/12` passing), and `typecheck`/`lint`/`build` (`0` errors) across `shared/` and `backend/`.

### [x] `US-11`: Customer Ordering, Stock Check, Atomic Coupon Quotas, `/check-order` & 30-Min Auto-Cancel Worker
* **Stage:** 2 | **Priority:** P0 | **Links:** `PRD.md FR-03–FR-06`, `Architecture.md §3.1, §4.2`
* **User Story:** As a customer, I want authoritative checkout stock checks, atomic coupon quotas, UUID v4 order creation, rate-limited `/check-order` lookups, and automatic 30-minute unpaid cancellation.
* **Acceptance Criteria:**
  1. [x] `POST /api/v1/cart/validate-stock` and `POST /api/v1/orders` reject sold-out items with `409 ITEM_SOLD_OUT`.
  2. [x] Concurrent coupon redemption uses row-locked atomic `used_count < max_uses`; excess returns `409 COUPON_QUOTA_EXHAUSTED`.
  3. [x] Per-IP/session cap enforces max 2 active `WAITING_PAYMENT` orders (`429`); `/check-order` returns `200` only for `PAID+` orders and rate-limits invalid lookups (`15 / 10m` → `429`).
  4. [x] Redis-locked background worker cancels expired `WAITING_PAYMENT` orders (`AUTO_CANCELLED_UNPAID_30M`), restores coupon quota, logs `SYSTEM` audit row, and broadcasts SSE event.
* **Verification:** `npm --prefix backend test` (`24/24` tests passing across 5 files including `src/modules/orders/customerOrders.test.ts` `7/7` against live PostgreSQL 16 and Redis 7), `.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts tests/unit/cartStore.test.ts` (`12/12` passing), and `typecheck`/`lint`/`build` (`0` errors) across `shared/`, `backend/`, and `frontend/`.

### [x] `US-12`: Cashier SSE Stream, Live Unpaid Edit, Availability Guard, `Dibuletin` Rounding & Immutable Invoicing API
* **Stage:** 2 | **Priority:** P0 | **Links:** `PRD.md FR-08, FR-09, FR-10`, `Architecture.md §3.2, §4.1`
* **User Story:** As a Cashier, I want real-time Redis Pub/Sub SSE order updates, unpaid order editing with auto coupon re-validation, availability-guarded payment verification with optional `Rp 500` rounding, and immutable invoice/receipt generation.
* **Acceptance Criteria:**
  1. [x] `GET /api/v1/cashier/orders/stream` fans out live events across multiple backend instances via Redis Pub/Sub `< 2s` p95.
  2. [x] `PUT /api/v1/cashier/orders/:orderId/items` rejects paid orders (`409 ORDER_IMMUTABLE`), detaches ineligible coupons (restoring quota), and logs `ORDER_EDITED_BY_CASHIER` with before/after diffs.
  3. [x] `POST /api/v1/cashier/orders/:orderId/verify-payment` uses `SELECT ... FOR UPDATE`, enforces `availability_confirmed: true`, applies `Dibuletin` round-UP (`Rp 500`) for Cash only, generates unique random `SGC-XXXXXXXX` & `INV-YYYYMMDD-XXXXXX`, and writes immutable `invoices` row.
* **Verification:** `npm --prefix backend test` (`30/30` tests passing across 6 files including `src/modules/orders/cashierOrders.test.ts` `6/6` against live PostgreSQL 16 and Redis 7), `.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts tests/unit/cartStore.test.ts` (`12/12` passing), and `typecheck`/`lint`/`build` (`0` errors) across `shared/`, `backend/`, and `frontend/`.

### [x] `US-13`: Admin Dashboard, All-Orders Audit Timeline & Sales PDF Export + Export Audit API
* **Stage:** 2 | **Priority:** P1 | **Links:** `PRD.md FR-11, FR-13, FR-14, FR-15`, `Architecture.md §3.3`
* **User Story:** As an Admin, I want WIB-accurate Dashboard and Today/Weekly/Monthly Sales summaries (with standalone + categorized `Rounding Nominal`), filterable order audit timelines, and auditable PDF report exports.
* **Acceptance Criteria:**
  1. [x] Dashboard and Sales endpoints compute `Total Revenue = Net Product Sales + Tax 11% + Rounding Nominal` with `Rounding Nominal` returned both standalone and as its own category entry.
  2. [x] `POST /api/v1/admin/sales/export-pdf` returns `application/pdf` matching on-screen IDR totals and atomically inserts `sales_report_export_logs`.
* **Verification:** `npm --prefix backend test` (`35/35` tests passing across 7 files including `src/modules/sales/sales.test.ts` `5/5` against live PostgreSQL 16 and Redis 7), `.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts tests/unit/cartStore.test.ts` (`12/12` passing), and `typecheck`/`lint`/`build` (`0` errors) across `shared/`, `backend/`, and `frontend/`.

### [x] `US-14`: Stage 2 Local Live Integration (`@live` Playwright Suite + `/graphify` Architecture Check)
* **Stage:** 2 | **Priority:** P0 | **Links:** `PRD.md §4`
* **User Story:** As a QA engineer, I want all 7 core user journeys verified end-to-end against live PostgreSQL, Redis, MinIO, and Mailpit (fetching real OTP codes from Mailpit API) with zero mocks.
* **Acceptance Criteria:**
  1. [x] All 7 Playwright `@live` journeys pass deterministically against `devops/compose.local.yaml`.
  2. [x] Concurrency tests confirm single-winner coupon quota (`201` + `409 COUPON_QUOTA_EXHAUSTED`) and single-winner payment verification (`200` + `409 ALREADY_PAID`).
  3. [x] `/graphify` dependency graph check confirms zero circular imports (`directed_cycles=0`, `file_cycles=0`, `boundary_violations=0`) and clean module boundaries.
* **Verification:** `.\node_modules\.bin\playwright.cmd test --grep "@live"` (`USE_MOCKS=false`, `8/8` tests passing across `desktop-chromium` and `mobile-chromium` in `26.3s` against live Fastify `:3000`, Vite `:5173`, PostgreSQL 16, Redis 7, MinIO, and Mailpit), `npm --prefix backend test` (`35/35` passing across 7 files), `.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts tests/unit/cartStore.test.ts` (`12/12` passing), `typecheck`/`lint`/`build` (`0` errors across `shared/`, `backend/`, `frontend/`), `ponytail-debt` (`0` shortcut/TODO/FIXME markers), and `npm audit --omit=dev --audit-level=critical` (`0` critical production vulnerabilities across `shared/`, `backend/`, `frontend/`).

---

## Epic 4 — Stage 3 & Stage 4: Containerization, CI/CD `/playwright-ci`, Kubernetes/Helm & SRE

### `US-15`: Hardened Dockerfiles, CI Pipeline (`Trivy` + Capsulated `/playwright-ci`)
* **Stage:** 3 | **Priority:** P0 | **Links:** `Architecture.md §5.1`, `PRD.md NFR-03`
* **User Story:** As a DevOps engineer, I want multi-stage non-root Dockerfiles and a CI pipeline running unit tests, Trivy CVE scans, and capsulated `/playwright-ci` E2E tests against `devops/compose.ci.yaml`.
* **Acceptance Criteria:**
  1. Frontend and Backend images run as non-root UID `1001` with read-only root filesystem.
  2. Trivy scan gate fails CI on any `CRITICAL` CVE.
  3. CI boots `devops/compose.ci.yaml`, runs full Playwright `@live` suite, and uploads HTML report & trace artifacts on failure.

### `US-16`: Kubernetes Helm Chart, OpenTofu/Terraform IaC & Argo CD GitOps
* **Stage:** 3 | **Priority:** P0 | **Links:** `Architecture.md §5.2`, `PRD.md NFR-04`
* **User Story:** As an SRE, I want Helm charts (`replicas: 2+`, HPA, PDB, Nginx Ingress + Cert-Manager TLS + SSE proxy tuning), OpenTofu IaC, and Argo CD manifests for declarative production deployment.
* **Acceptance Criteria:**
  1. `helm lint` and `helm template` pass cleanly; Ingress configures `proxy-buffering: "off"` for `/api/v1/cashier/orders/stream`.
  2. Backend pods handle `SIGTERM` with `15s` graceful drain and zero dropped in-flight payment transactions.

### `US-17`: Production Cutover, SRE Observability Stack & PostgreSQL Backup/Restore Drill
* **Stage:** 4 | **Priority:** P1 | **Links:** `Architecture.md §5.2`, `PRD.md NFR-04`
* **User Story:** As an SRE, I want OpenTelemetry, Prometheus, Grafana dashboards, Loki logs, Alertmanager rules, and verified automated PostgreSQL `pg_dump` backups before opening StarsGlu Cafe to live traffic.
* **Acceptance Criteria:**
  1. Prometheus scrapes `/metrics`; Grafana visualizes API p95 latency, active SSE connections, orders created, and 30-min auto-cancellations.
  2. Kubernetes `CronJob` executes encrypted daily `pg_dump` to S3/MinIO backup bucket, and a staging restore drill verifies 100% invoice/audit integrity.
  3. Production SMTP secret delivers real 6-digit Email OTP to a live Admin/Cashier inbox.

---

## Epic 3.5 — Stage 2.5: V1.1 Stabilization & Delta (`Batches 2.5A–2.5D`)

### Batch 2.5A — Foundation, Schema, 3-Tier RBAC, Idle Timeout & Rich Seed Data
1. [x] **Item #1 (Graphify Baseline & Hygiene):** Ignore `graphify-out/` in `.gitignore` and generate AST graph/report across `shared/contracts`, `backend/src`, and `frontend/src`.
2. [x] **Item #2 (V1.1 Delta Specs):** Lock rules `A1`–`E1` across `PRD.md`, `Architecture.md`, `stories.md`, and `PLAN.md`.
3. [x] **Item #3 (`zod` Security Upgrade):** Upgrade `zod` to `>= 4.6.7` in `shared/` & `backend/` so `npm audit --omit=dev --audit-level=high` passes with `0` vulnerabilities.
4. [x] **Item #4 (Additive Migration `002_stage25_delta.sql`):** Add `'DEVELOPER'` to `staff_role`, create `store_settings` singleton (`service_charge_idr = 2000`), add `service_charge_idr` to `orders`/`invoices`, add `TAKE_AWAY` table support, add `coupons.terms_description` & `conditions_json`, and allow 6/8-char `SGC-` order codes.
5. [x] **Item #5 (3-Tier RBAC `C1`):** Enforce `CASHIER` (`/cashier/*` only), `ADMIN` (`/admin/*` only + cannot edit `DEVELOPER`), and `DEVELOPER` (full access + surface switcher) across contracts, backend guards, MSW mocks, and frontend shells/guards.
6. [x] **Item #6 (15-Min Idle Auto-Logout `E1` & Rich Idempotent Seed Data):** Enforce `900s` (`STAFF_IDLE_TIMEOUT_SECONDS`) Redis sliding idle timeout (`SESSION_IDLE_TIMEOUT` + 60s countdown modal -> `/login?reason=timeout`) and expand `seed.ts` with `developer`/`admin`/`cashier`, 10 products + SVGs, 4 coupons (incl. T&C-ready coupons), and 10 realistic dummy orders/invoices.

### Batch 2.5B — Service Charge, Tax Separation & Coupon T&C Engine *(Complete)*
7. [x] **Item #7 (`B1` Service Charge Application):** Apply `store_settings.service_charge_idr` across Table, Counter, and Take Away orders.
8. [x] **Item #8 (`B1` Tax Payable Separation):** Compute `11%` PB1 Tax on `(Discounted Subtotal + Service Charge)` and separate Government Tax Payable from Net Shop Revenue.
9. [x] **Item #9 (Admin Store Settings UI & API):** Admin/Developer UI and audited endpoint to update `service_charge_idr`.
10. [x] **Item #10 (Coupon T&C Engine):** Enforce `coupons.terms_description` & `conditions_json` min-qty category/product rules across Checkout, Cashier, and Admin.

### Batch 2.5C — Unified 6-Char Code, URL Canonicalization & Customer/POS UX *(Complete)*
11. [x] **Item #11 (`A1` Unified 6-Char `SGC-XXXXXX` Code):** Generate 6-char code at order creation and enable immediate `/check-order` tracking (`WAITING_PAYMENT`–`COMPLETED`).
12. [x] **Item #12 (`D1` Strict URL/Param Canonicalization):** Strip invalid/custom query params via `replace` navigation (preserving allowlisted params like `?table=T01..T20`) and reset search/filter state on refresh.
13. [x] **Item #13 (Customer Order Destination & Tracker Polish):** Wire `TAKE_AWAY` / table UX and unified `SGC-XXXXXX` slip/tracker flow.
14. [x] **Item #14 (Cashier POS & Thermal Receipt Updates):** Display Service Charge, separated Tax Payable, `TAKE_AWAY`, and `SGC-XXXXXX` on POS & thermal print view.
- [x] **QA Batch 2.5C Items (`#1, #2, #3, #4, #13, #17`):** Walk-in `Take Away` (`TAKE_AWAY`) destination, unified 6-char `SGC-XXXXXX` code, Paid-only simplified thermal receipt, right-pane reset on tab/view switch, removal of redundant `+ Walk-In` detail button, and strict canonical URL guard + search reset on refresh.

### Batch 2.5D — Admin Financial Reports, Audit Polish & Regression Gate *(Complete)*
- [x] **Item #10 & #11 (Carryover from 2.5B):** Admin Tables delete/remove (`DELETE /api/v1/admin/tables/:id`, `409 TABLE_HAS_ORDERS` guard) + auto per-table QR (`/menu?table=<code>`) on Add Table.
15. [x] **Item #15 (Admin Dashboard & Sales Net Revenue Reconciliation):** Update KPIs & charts for `Net Shop Revenue` (`Net Product Sales + Service Charge + Cash Rounding`) vs `Government Tax Payable` (plus Admin Reset Password focus-jump fix `#15`, Add Option Group blank placeholder & validation `#5`, and human-readable Order Audit formatting `#16`).
16. [x] **Item #16 (Admin Sales PDF Export Updates):** Mirror Service Charge, separated PB1 Tax Payable, and Net Shop Revenue in PDF exports.
17. [x] **Item #17 (System/Audit Polish):** Finalize `DEVELOPER`-only audit/system view polish and staff edit audit coverage (`003_staff_audit_logs.sql` + `GET /api/v1/admin/staff/audit`, `0` console `404`s).
18. [x] **Item #18 (Stage 2.5 Verification Gate):** Full Playwright `@live` (`8/8`) + `@mock` (`44/44`) + `axe-core` WCAG 2.1 AA (`0` critical/serious) + `40/40` backend integration + `13/13` unit tests + `0` lint warnings + incremental `/graphify` zero-cycle gate (`98` files, `733` nodes, `2131` edges, `0` cycles, `0` boundary violations).

### Batch 2.5E — V1.1 Enhancement Backlog (`#5, #9, #10, #12, #13, #15, #16, #17, #18, #19, #27`)
- [x] **Item #5 (Tab-Isolated Guest Cart Store):** Persist guest cart in `sessionStorage` (cleaning up any stale `localStorage` cart key on mount) for per-tab isolation while keeping refresh/in-tab navigation persistence.
- [x] **Item #9 (Cashier Catalog Gear Button Removal):** Remove redundant gear/settings icon next to `+` in `Edit / Walk-in Catalog`.
- [x] **Item #10 (Remove `Counter` Walk-In Destination):** Exclude `Counter` (`COUNTER`) from selectable walk-in/table options in Cashier POS and MSW/backend selectable lists (keep display fallback for legacy orders).
- [x] **Item #12 (Cashier `Paid / Queue` FIFO Timestamps):** Show `Entered HH:MM WIB` on every `Paid / Queue` card and enforce strict FIFO ordering (`paid_at ASC, created_at ASC`).
- [x] **Item #13 (Cashier `Ready` & `Completed Today` Inspection):** Allow clicking any `Ready` or `Completed Today` order to inspect full read-only details (items, options, customer notes, destination, `SGC-XXXXXX`, totals), keeping `"View / Print Thermal Receipt"` strictly on `Paid / Queue`.
- [x] **Item #15 (Cashier Catalog `K` Badge Removal):** Remove the `⌘K`/`K` shortcut badge inside the `Edit / Walk-in Catalog` search bar.
- [x] **Item #16 (Split Coupon Availability):** Group coupons into `Available Coupons (To Use)` and `Unavailable Coupons (To Use)` with explicit unmet reason badges in both Customer Checkout and Cashier POS.
- [x] **Item #17 (Gateway-Ready Walk-In Customer QR):** Add `PaymentGatewayAdapter` (`createQrisCharge`) with local QRIS generator and display Walk-In Customer QR Modal/Panel (QRIS Payment QR when `QR` + `WAITING_PAYMENT`, plus Live Order Status QR).
- [x] **Item #18 (Cancel Unpaid `WAITING_PAYMENT` Order Only):** Authorize `CASHIER`, `ADMIN`, and `DEVELOPER` to cancel `WAITING_PAYMENT` orders via confirmation dialog (`409 ORDER_IMMUTABLE` on paid/fulfilled orders), restoring coupon quota atomically and writing audit logs.
- [x] **Item #19 (Customer Checkout Red Notice Confirmation):** Add `"I have confirmed item availability with the customer"` checkbox inside a high-contrast WCAG AA red notice box on `CheckoutPage`.
- [x] **Item #27 (Role-Aware 1-Hour Cashier Idle Timeout):** Enforce `60m` (`3600s`, warn at `59m`) sliding idle timeout for `CASHIER` and `15m` (`900s`, warn at `14m`) for `ADMIN` & `DEVELOPER`.

*(Verified Batch 2.5E: `15/15` unit tests, `7/7` backend Vitest files / `43/43` tests, `typecheck`/`lint`/`build` across `shared/`, `backend/`, `frontend/`, `46/46` Playwright `@mock`, and `8/8` Playwright `@live` (`USE_MOCKS=false`).)*

### Batch 2.5F — Queued V1.1 Backlog (`#2, #3, #4, #6, #7, #8, #11, #14, #20, #21, #22, #23, #24, #25, #26`)
- [x] **Items #2, #3, #4, #6, #7, #8, #11, #14, #20, #21, #22, #23, #24, #25, #26:** Implemented & verified on `feat/starsglu-v1` (migration `004_batch25f.sql`, tabular PDF + Excel `.xlsx` exports, standalone `11% PB1 Tax Collected` KPIs, Dashboard `Today`/`Custom` presets, exact IDR Service Charge double confirmation, endpoint-only Admin Orders, safe Table/QR & Staff deletion with audit/invoice preservation, Option Group helper notes, `Add New Category`, `"Available Quota"` label, and mandatory confirmation on every delete action). Passed `15/15` unit tests, `45/45` backend Vitest tests, `46/46` Playwright `@mock` tests, and `8/8` Playwright `@live` tests.

### Batch 2.5G — Queued V1.1 Backlog (`#1`)
- [x] **Item #1 (Free $0 RFC 6238 Google Authenticator TOTP 2FA):** Implemented & verified on `feat/starsglu-v1` (`005_staff_totp_2fa.sql`, `totp.service.ts` + offline QR SVG generator, two-step `/api/v1/auth/login` + `/api/v1/auth/totp/setup-verify` + `/api/v1/auth/totp/verify`, 8 single-use hashed backup recovery codes, Redis 5-attempt lockout, `StaffLoginPage.tsx` QR setup + backup codes confirmation + backup code login toggle, `AdminStaffPage.tsx` `2FA Active` / `2FA Pending Setup` badges + RBAC-guarded `Reset 2FA` modal, and `TOTP_*` audit trail). Passed `19/19` unit tests, `46/46` backend Vitest tests, `48/48` Playwright `@mock` tests, `8/8` Playwright `@live` tests, and `/graphify` zero-cycle/zero-boundary gate.

---

## Epic 3.6 — Stage 2.5: V1.2 Enhancement Backlog (`#1–#19`)

### Batch 2.5H — Login Hygiene, Uniform KPIs, Precision Timestamps, Dynamic QR & Check-Order Polish (`#1, #2, #3, #4, #6, #7, #10, #13, #17, #18, #19`)
- [x] **Item #1 (Clean Staff Login Page):** Remove `"Back to Customer Menu"` link/text from `StaffLoginPage.tsx`.
- [x] **Item #2 (Global Non-Replayable Status URL Rule):** Replace `/login?reason=timeout` with one-time `sessionStorage` flash flag (`starsglu_login_notice`) + clean `/login`, and strip all query params on `/login` in `CanonicalUrl.tsx` so pasted/refreshed URLs never replay transient notices.
- [x] **Item #3 (Dashboard Recent Orders Endpoint Filter):** Filter Dashboard Overview Recent Orders strictly to `COMPLETED` and `CANCELLED` across backend, MSW mocks, and UI.
- [x] **Item #4 (Uniform KPI Row Styling & Standalone PB1 Tax Card):** Apply `Rounding Nominal` KPI card styling uniformly across Dashboard Overview and Sales KPI rows, while giving `11% PB1 Tax Collected` a distinct standalone design.
- [x] **Item #6 (Cashier Coupon Label Cleanup):** Rename Cashier POS coupon headings to `Available Coupons` and `Unavailable Coupons` (removing `"(To Use)"`).
- [x] **Item #10 (Seconds-Precision WIB Timestamps):** Display `HH:MM:SS WIB` ONLY on Cashier `Paid / Queue` cards (`Entered HH:MM:SS WIB`) and Admin `Orders -> Inspect -> History Audit` timeline.
- [x] **Item #13 (Admin Products `"Out of Stock"` Label):** Rename `"Sold Out"` to `"Out of Stock"` in Admin Products (`AdminProductsPage.tsx` + badges/filters).
- [x] **Item #7 (Deployment-Aligned Dynamic QR URLs):** Align Tables & QR and Walk-In QR URLs with `VITE_PUBLIC_APP_URL || window.location.origin` (frontend) and `PUBLIC_APP_URL` or `x-forwarded-proto` + `host` (backend) without hardcoded `localhost` or `127.0.0.1`.
- [x] **Item #17 (Exclude `TAKE_AWAY` & `COUNTER` from Tables & QR):** Exclude `TAKE_AWAY` and `COUNTER` from Admin Tables & QR cards and QR actions while keeping `Take Away` selectable in Cashier POS walk-in orders.
- [x] **Item #18 (Check Order CTA Cleanup):** Remove `"Order Something Else"` CTA from `CheckOrderPage.tsx` when viewing a looked-up order.
- [x] **Item #19 (Check Order Cancelled Copy):** Update `CANCELLED` status text in `CheckOrderPage.tsx` to `"This order was cancelled"`.

*(Verified Batch 2.5H: `19/19` unit tests, `7/7` backend Vitest files / `46/46` tests, `typecheck`/`lint` (`0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `48/48` Playwright `@mock`, and `8/8` Playwright `@live` (`USE_MOCKS=false`).)*

### Batch 2.5I — Final V1.2 Features & Hardening (`#5, #8, #9, #11, #12, #14, #15, #16`)
- [x] **Items #11 & #12 (`full_name` & `actor_full_name` Audit Snapshots):** Added `006_staff_full_name_and_audit_fullname.sql`, required `Full Name` in Create/Edit Staff (`StaffOnboardingModal.tsx`, `AdminStaffPage.tsx`, `PATCH /api/v1/admin/staff/:id`), and added `Full Name` across Order Inspect, Sales History Audit, and Staff History Audit.
- [x] **Items #15 & #5 (Three-Dots `⋮` Menu & Stacked Role Confirmation):** Replaced wide Staff table action buttons with a keyboard-accessible portal `⋮` dropdown menu and stacked two-step Role Change Confirmation (`Step 1` -> `Step 2`: `"Yes, Change Authorization Role"`).
- [x] **Item #16 (Opt-In QR-Only 2FA via Admin Staff):** Switched default `totp_enabled = false` for fresh/seeded accounts, moved QR-only Google Authenticator setup (no raw Base32 secret exposed in UI or API) + 8 backup codes to Admin Staff `Setup / Enable 2FA`, and preserved `Reset / Disable 2FA` + RBAC `403` guard.
- [x] **Item #8 (Developer-Only Filtered & Paginated History Audits):** Enforced `DEVELOPER`-only (`403` + hidden UI for `ADMIN`) on Sales History Audit & Staff History Audit with `All`, `Specific Date` (WIB), `From Date – To Date` (WIB), and pagination (`Previous`/`Next`).
- [x] **Item #9 (Order Inspect Arrow Pagination):** Added compact `<` / `>` (`Page X of Y`) pagination (`4` rows/page) for order line items and History Audit timeline in `AdminOrdersPage.tsx` and `AuditDrawer.tsx`.
- [x] **Item #14 (Demo Seed & Root `README.md`):** Polished idempotent demo data (`seed.ts`, `mocks/db.ts`) and added Quick Start (Local Demo) instructions in `README.md`. Verified: `19/19` unit tests, `46/46` backend Vitest (`7/7` files), `typecheck`/`lint` (`0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `48/48` Playwright `@mock`, `8/8` Playwright `@live` (`USE_MOCKS=false`), and incremental `/graphify` (`914` nodes, `2344` edges, `0` cycles, `0` boundary violations).

---

## Epic 3.7 — Stage 2.5: V1.3 Enhancement Backlog (`#1–#13`)

### Batch 2.5J — Customer Cart Drawer, Menu Pagination, Editable Universal QR & Tables UX (`#2, #8, #10, #11, #12, #13`)
- [x] **Item #2 (Realistic Cafe Demo Seed Data):** Expand idempotent `backend/src/infra/seed.ts` and MSW `frontend/src/mocks/db.ts` with `12+` products across categories, labeled tables `T01–T20`, realistic customer names/customizations/notes, and multi-day orders + human-readable audits.
- [x] **Item #8 (Admin Tables & QR Search & Pagination):** Add search (by table code, label, or status) and client-side pagination (`8` per page, resetting to page `1` on search) in `AdminTablesPage.tsx`.
- [x] **Item #10 (Customer Cart Drawer & Direct Item Editing):** Add accessible Cart trigger with live item count/subtotal badge on `/menu` opening a Customer Cart Drawer supporting quantity adjustment, removal feedback, and pre-populated `ProductDetailDrawer` editing without duplicates (synced with `/checkout`).
- [x] **Item #11 (Customer Menu Pagination):** Add clean client-side pagination (`6` items per page, Previous/Page/Next + `Showing X–Y of Z items`, resetting to page `1` on category/search/filter changes without URL query-param pollution) in `MenuPage.tsx`.
- [x] **Item #12 (Editable Universal In-Café QR Target URL):** Add `007_store_qr_base_url.sql`, `@starsglu/contracts` normalization/validation, `settings`/`tables` API & MSW support, and editable **Save URL** / **Reset to Default Origin** controls in `AdminTablesPage.tsx` driving all `?table=<TABLE_CODE>` QRs.
- [x] **Item #13 (Consolidated Table "More Action" Portal Menu & Table Labels):** Consolidate `QR`, `Edit` (code + label/display name), `Deactivate` / `Activate`, and `Delete` into an accessible portal `More Action` dropdown menu per table card, keeping mandatory confirmation modals on `Delete` and `Deactivate`. *(Verified Batch 2.5J: `21/21` unit tests, `7/7` backend Vitest files / `47/47` tests, `typecheck`/`lint` (`0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `50/50` Playwright `@mock`, and `8/8` Playwright `@live` (`USE_MOCKS=false`).)*

### Batch 2.5K — V1.3 Audit Readability, Multi-Facet Filtering & Admin Table Pagination (`#1, #3, #4, #5, #6, #7, #9`)
- [x] **Item #1 (Human-Readable Product Audit History):** Render human-readable sentences and field-level diffs (`Price`, `Category`, `Availability`, `Option Groups`) with `Actor Username + Full Name`, WIB timestamps, and `Page X of Y` pagination in `AdminProductsPage.tsx` + `AuditDrawer.tsx` without raw JSON blobs.
- [x] **Item #3 (Multi-Criteria Staff History Audit Filtering):** Support `Actor`, `Full Name`, `Action` dropdown, WIB Date Mode (`All`, `Specific Date`, `From Date – To Date`), and `Reset Filters` across `staff.service.ts`, `auditFilters.ts`, MSW handlers, and `AdminStaffPage.tsx` (`DEVELOPER`-only).
- [x] **Item #4 (Multi-Criteria Sales History Audit Filtering):** Support `Full Name`, `Actor`, `Format` (`All Formats`, `PDF (.pdf)`, `Excel (.xlsx)`), WIB Date Mode (`All`, `Specific Date`, `From Date – To Date`), and `Reset Filters` across `sales.service.ts`, `auditFilters.ts`, MSW handlers, and `AdminSalesPage.tsx` (`DEVELOPER`-only).
- [x] **Items #5, #6, #7 (Admin Orders, Coupons & Products Pagination):** Add consistent accessible `Pagination` (`Showing X–Y of Z`, `Page P of T`, Previous / Next) to `AdminOrdersPage.tsx` (`10`/page), `AdminCouponsPage.tsx` (`8`/page), and `AdminProductsPage.tsx` (`8`/page), resetting to page `1` on filter/search changes.
- [x] **Item #9 (Consolidated Unified "Filter" Button on Admin Orders):** Consolidate order status and WIB date-range filtering in `AdminOrdersPage.tsx` into one accessible `"Filter"` button/popover (`OrdersFilterPopover.tsx`) with active count badge, Apply/Reset, and Escape/outside-click dismissal. *(Verified Batch 2.5K: `23/23` unit tests, `7/7` backend Vitest files / `47/47` tests, `typecheck`/`lint` (`0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `50/50` Playwright `@mock`, `8/8` Playwright `@live` (`USE_MOCKS=false`), and incremental `/graphify` (`0` import cycles, `0` boundary violations).)*

---

## Epic 3.8 — Stage 2.5: V1.4 Enhancement Backlog (`#1–#3`)

### Batch 2.5L — Cashier-Only Availability Guard, Daily QRIS Unique Code (`001–199`) & Paid Queue Sort (`#1, #2, #3`)
- [x] **Item #1 (Cashier-Only Availability Confirmation):** Remove `"I have confirmed item availability with the customer"` from Customer `CheckoutPage.tsx` while retaining face-to-face item availability confirmation strictly in Cashier POS (`ReceiptPaymentPanel.tsx` & `verify-payment`).
- [x] **Item #2 (Daily-Resetting 3-Digit QRIS Unique Payment Code `001–199`):** Add `008_qris_unique_payment_code.sql` (`unique_payment_code_idr`, `qris_wib_date`, partial unique index on `QR` non-cancelled orders), allocate random unused `1..199` per WIB day (`0` for `CASH`), preserve subtotal/discount/service charge/`11% PB1`/rounding, add onto `total_payable_idr` (`final_total_idr`) & `PaymentGatewayAdapter.createQrisCharge`, surface `+Rp XXX` + highlighted final 3 digits in `CheckoutSlipModal.tsx`, `WalkInQrModal.tsx`, `CheckOrderPage.tsx`, and `ReceiptPaymentPanel.tsx`, and reconcile separately from `Net Shop Revenue` & `11% PB1 Tax`.
- [x] **Item #3 (Cashier `Paid / Queue` Timestamp Sort):** Add `Oldest First (FIFO)` (default) / `Newest First` sort selector inside `OrderQueuePane.tsx` `Paid / Queue` tab while preserving `Entered HH:MM:SS WIB` on every card. *(Verified Batch 2.5L: `24/24` unit tests, `7/7` backend Vitest files / `48/48` tests, `typecheck`/`lint` (`0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `50/50` Playwright `@mock`, `8/8` Playwright `@live` (`USE_MOCKS=false`), and incremental `/graphify` (`0` import cycles, `0` boundary violations).)*

---

## Epic 3.9 — Stage 2.5: V1.5 Enhancement Backlog (`#1–#7`)

### Batch 2.5M — Landing Promo Carousel, Disabled Validation Tooltips, Coupon Delete + `⋮` Action Menus & Cashier Queue Sort/Pagination (`#1, #2, #3, #4, #5, #6, #7`)
- [x] **Item #1 (Auto-Rotating & Swipeable Advertising Hero Carousel):** Upgrade `MenuPage.tsx` hero into `HeroAdCarousel.tsx` with `4` curated café promo slides, local SVG/brand artwork, category-filter CTA (zero URL query-param pollution), `4.5s` auto-advance pausing on hover/focus/touch/drag (`prefers-reduced-motion` aware), `40px` touch/pointer swipe with wrap-around & drag-click suppression, Prev/Next buttons, `aria-current="true"` dots, Left/Right arrow keys, and WCAG 2.1 AA compliance.
- [x] **Item #2 (Hover & Focus Validation Tooltip on Disabled Submit Buttons):** Add `DisabledReasonTooltip.tsx` (`role="tooltip"`, `aria-describedby` wrapper around disabled buttons) across `AdminStaffPage.tsx` / `StaffOnboardingModal.tsx`, `AdminCouponsPage.tsx`, `AdminProductsPage.tsx` / `ProductFormModal.tsx`, and `AdminTablesPage.tsx`, plus concise inline validation hints for touched/invalid inputs.
- [x] **Item #3 (Admin Coupon Delete & Audit Log):** Add `009_coupon_audit_logs.sql` and `DELETE /api/v1/admin/coupons/:id` (`ADMIN`/`DEVELOPER` RBAC) across `coupons.routes.ts`, `coupons.service.ts`, MSW `handlers.ts`, and `AdminCouponsPage.tsx` with an explicit `"Delete Coupon"` confirmation modal, preserving historical `orders.coupon_code_snapshot` and logging `COUPON_DELETED`.
- [x] **Item #4 (Three-Dots `⋮` Action Menu on Admin Coupons & Products):** Replace wide multi-button `Actions` columns in `AdminCouponsPage.tsx` and `AdminProductsPage.tsx` with `RowActionMenu.tsx` portal `⋮` dropdown menu (`role="menu"`, Escape/outside-click/arrow-key navigation).
- [x] **Item #5 (Cashier `Paid / Queue` Single-Button Sort Dropdown):** Consolidate `Oldest First (FIFO)` / `Newest First` into one compact accessible dropdown button in `OrderQueuePane.tsx`.
- [x] **Item #6 (Cashier Queue Per-Tab Pagination):** Add pagination (`Showing X–Y of Z`, `Page P of T`, `Previous`/`Next`, `5` cards/page) across all 5 Cashier queue tabs (`Waiting Payment`, `Paid / Queue`, `In Progress`, `Ready`, `Completed Today`), resetting to page `1` on tab/search/sort changes while preserving SSE updates.
- [x] **Item #7 (Cashier `In Progress` Sort & `HH:MM:SS WIB` Parity):** Equip `In Progress` in `OrderQueuePane.tsx` with the same single-button sort dropdown (`Oldest First` / `Newest First`) and `Entered HH:MM:SS WIB` timestamp badge as `Paid / Queue`. *(Verified Batch 2.5M: `24/24` unit tests, `8/8` backend Vitest files / `49/49` tests, `typecheck`/`lint` (`0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `52/52` Playwright `@mock`, `8/8` Playwright `@live` (`USE_MOCKS=false`), and incremental `/graphify` (`1006` nodes, `2522` edges, `27` communities, `0` directed cycles, `0` boundary violations).)*

### Batch 2.5N — V1.5 Wave-2: Queue UX, Menu Autocomplete, Dashboard Tooltips, Sales Date & Persistent Admin Sidebar (`#1, #2, #5, #6, #7, #8, #13`)
- [x] **Item #1 (Cashier Queue Sort Label Cleanup):** Remove `"FIFO"` from the sort button and dropdown options on `Paid / Queue` and `In Progress` tabs in `OrderQueuePane.tsx` (`Oldest First` / `Newest First`).
- [x] **Item #2 (Cashier Queue 6-Item Pagination):** Update per-tab pagination page size from `5` to `6` orders per page across all 5 Cashier queue tabs in `OrderQueuePane.tsx`.
- [x] **Item #5 (Admin Dashboard Clean KPI Row):** Remove secondary sub-caption/footer copy from `Net Shop Revenue` and all sibling KPI cards in the top row of `AdminDashboardPage.tsx`.
- [x] **Item #6 (Admin Sales `Net Shop Revenue` `DD MMM YYYY` Date Format):** Format the date range inside `AdminSalesPage.tsx` `Net Shop Revenue` card from `YYYY-MM-DD` to `DD MMM YYYY` (e.g., `10 Dec 2026` WIB).
- [x] **Item #7 (Customer Menu Search Autocomplete):** Add an accessible combobox/listbox autocomplete dropdown to `/menu` search (`MenuPage.tsx`) suggesting matching products (with category pill, formatted IDR price, and stock badge) and categories with keyboard & click support and zero URL pollution.
- [x] **Item #8 (Admin Dashboard Informational Tooltips):** Add accessible hover & keyboard-focus informational tooltips (`role="tooltip"`, `aria-describedby`, info button trigger) to every KPI card, chart, and table in `AdminDashboardPage.tsx`.
- [x] **Item #13 (Persistent Minimized Admin Sidebar):** Persist collapsed/minimized left sidebar state in `localStorage` (`starsglu_admin_sidebar_collapsed`) across `/admin/*` route changes and reloads in `AdminShell.tsx`. *(Verified Batch 2.5N: `25/25` unit tests, `8/8` backend Vitest files / `49/49` tests, `typecheck`/`lint` (`0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `54/54` Playwright `@mock`, `8/8` Playwright `@live` (`USE_MOCKS=false`), and scoped `/graphify` (`121` files, `999` nodes, `2858` edges, `33` communities, `0` directed cycles, `0` boundary violations).)*

### Batch 2.5O — V1.5 Wave-2: Audit Filter Popover, Admin Staff Onboarding & Actionable Error Recovery (`#3, #4, #9, #10, #11, #12`)
- [x] **Item #3 (Unified `"Filter"` Popover for Staff & Sales History Audits):** Replace `AuditFilterBar` in `AdminStaffPage.tsx` and `AdminSalesPage.tsx` with `AuditFilterPopover.tsx` (`"Filter"` button + badge, accessible portal popover, Escape/outside-click close, `Apply` / `Reset Filters`).
- [x] **Item #4 (Admin Staff RBAC Copy Cleanup):** Remove the `"DEVELOPER, ... sessions immediately"` notice copy from `AdminStaffPage.tsx`.
- [x] **Item #9 (Consistent Add Staff Input Icons):** Add matching semantic icons on `Email`, `Phone Number`, `Username`, and `Full Name` inputs in `StaffOnboardingModal.tsx`.
- [x] **Item #10 (Email Verification Explanation Under Email):** Remove `"New staff ... SMTP OTP"` copy and place a concise email verification note directly under `Email` in `StaffOnboardingModal.tsx`.
- [x] **Item #11 (Live Password Strength Signal):** Add a live `Low` / `Medium` / `Strong` meter + status label and `10`-character complexity guidance across `shared/contracts/validation.ts`, `StaffOnboardingModal.tsx`, and `AdminStaffPage.tsx`.
- [x] **Item #12 (Actionable Error Recovery Guidelines):** Create `errorGuidance.ts` and `ActionableErrorBanner.tsx` (integrated with `ErrorBanner.tsx`) displaying headline, explanation, recovery steps, and Retry/Reset actions across Customer, Cashier, and Admin views. *(Verified Batch 2.5O: `27/27` unit tests, `8/8` backend Vitest files / `49/49` tests, `typecheck`/`lint` (`0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `54/54` Playwright `@mock`, `8/8` Playwright `@live` (`USE_MOCKS=false`), and incremental `/graphify` (`123` files, `1028` nodes, `2804` edges, `29` communities, `0` directed cycles, `0` boundary violations).)*

### Batch 2.5P — V1.6 Admin Filter Popovers (`#1, #2`)
- [x] **Item #1 (Admin Orders Payment Method in `"Filter"` Popover):** Move `"All Methods"` (`All Methods`, `QRIS`, `CASH`) from the outer Admin Orders toolbar into `OrdersFilterPopover.tsx` + `ordersFilterState.ts` with active filter badge count, **`Apply`**, and **`Reset Filters`**.
- [x] **Item #2 (Admin Products Unified `"Filter"` Popover):** Replace `"All Categories"` and `"All Stock States"` dropdowns in `AdminProductsPage.tsx` with portal-rendered `ProductsFilterPopover.tsx` + `productsFilterState.ts` (`role="dialog"`, Escape & outside-click close, mobile viewport clamping, active filter badge, **`Apply`**, **`Reset Filters`**, and page `1` reset). *(Verified Batch 2.5P: `27/27` unit tests, `8/8` backend Vitest files / `49/49` tests, `typecheck`/`lint` (`0` errors, `0` warnings)/`build` across `shared/`, `backend/`, `frontend/`, `54/54` Playwright `@mock`, `8/8` Playwright `@live` (`USE_MOCKS=false`), and incremental `/graphify` (`125` files, `1042` nodes, `2804` edges, `28` communities, `0` directed cycles, `0` boundary violations).)*

### Batch 2.5Q — Test Folder Consolidation & Doc Separation *(Queued before Stage 3 — Task 1)*
- [ ] **Test Folder Consolidation & Doc Separation:** Consolidate test directory structure/runner wiring and split enhancement backlog updates cleanly into `stories-updates.md` before Stage 3 (`US-15` / Task 15).