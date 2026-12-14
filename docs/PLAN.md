# StarsGlu Cafe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the complete V1 StarsGlu Cafe platform—Customer QR Ordering (`/`, `/menu`, `/checkout`, `/check-order`), Cashier Split-Pane POS (`/cashier/orders`), and Admin Back-Office (`/admin/*`)—from Stage 1 mocked UI through Stage 2 live Fastify/PostgreSQL/Redis/MinIO/Mailpit integration to Stage 3–4 hardened containers, CI/CD, Kubernetes/Helm, and SRE observability.

**Architecture:** A TypeScript monorepo (`shared/`, `frontend/`, `backend/`, `devops/`) with 100% stateless compute pods (Nginx SPA + Fastify 5 API/SSE), PostgreSQL 16 ACID storage + immutable audit/invoice ledgers, Redis 7 for sessions/rate-limits/hashed OTPs/SSE Pub-Sub/worker locks, MinIO/S3 for `<= 2MB` product media, and SMTP (Mailpit in dev/CI, Secret-injected SMTP in prod) for staff Email-OTP onboarding. Stage 0B (`US-01` & `US-02`) is already complete in `.worktrees/starsglu-v1`; this plan executes `US-03` through `US-17` sequentially across Stages 1–4.

**Tech Stack:** React 19, Vite 6, TypeScript 5.8, Tailwind CSS v4 (`tokens.css`), React Router v7, Recharts, MSW v2, Playwright + `@axe-core/playwright`, Node.js 22, Fastify 5, `pg`, `ioredis`, `argon2`, `zod`, `@aws-sdk/client-s3`, `nodemailer`, `pdfkit`, Vitest, OpenTelemetry, Prometheus (`prom-client`), Grafana, Loki, Alertmanager, Docker, Trivy, Helm, OpenTofu, Argo CD.

**Spec:** `AGENTS.md`, `docs/PASS0-DISCOVERY.md`, `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/stories.md` *(Note: where `docs/PASS0-DISCOVERY.md` predates final naming, `docs/PRD.md §8` and `AGENTS.md` are authoritative: brand is **StarsGlu Cafe**, lookup prefix is **`SGC-XXXXXXXX`**, and universal Cafe QR encodes **`<BASE_URL>/menu`**. Story IDs follow `docs/stories.md`: Stage 1 covers `US-03`–`US-07` plus Stage 1 QA/wireframe/a11y/LCP gates; Stage 2 covers `US-08`–`US-14` starting with `US-08` PostgreSQL migrations; Stages 3–4 cover `US-15`–`US-17`.)*

---

## Global Constraints

Every task implicitly enforces these verbatim specification invariants:

- **Zero Incremental Public IDs:** Primary keys and URL params use UUID v4 (`crypto.randomUUID()`); unpaid slips use `SLIP-XXXX`; paid customer lookup codes use `^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$` (excluding `0/O/1/I`, generated strictly upon `PAID`); invoices use `INV-YYYYMMDD-XXXXXX` (WIB date + 6 random unambiguous chars).
- **Strict Integer IDR Math:** Zero floating-point currency math anywhere; PostgreSQL `INTEGER >= 0`; post-discount `11%` tax `Math.round(Math.max(0, subtotal - discount) * 0.11)`; optional Cash-only `Rp 500` rounding ("Dibuletin" round-UP: `remainder === 0 ? 0 : 500 - remainder`; forced `0` for `QR`).
- **Timezone (`Asia/Jakarta` / WIB `UTC+7`):** Store `TIMESTAMPTZ` in UTC; compute `TODAY` / `WEEKLY` / `MONTHLY` sales boundaries and `INV-YYYYMMDD` date stamps in `Asia/Jakarta`.
- **Three Isolated Surfaces, Two Staff Roles Only:** Customer (`/`—account-free), Cashier (`/cashier/orders`—`CASHIER` or `ADMIN`), Admin (`/admin/*`—`ADMIN` only; `CASHIER` returns `403 Forbidden` on `/api/v1/admin/*`). No Barista role, no Daily Cafe PIN, no customer accounts/OTP, no loyalty/delivery/maps/merchandise/calorie widgets.
- **Visual Contrast & Numerics (`tokens.css`):** Use Storm Green (`#0F282F`), Pure White (`#FFFFFF`), Vivid Cyan (`#02EFF0`), `--color-accent-text: #007A7C`. NEVER place `#FFFFFF` text on `#02EFF0`; ALWAYS pair `#02EFF0` fills with `#0F282F` text. Apply `font-variant-numeric: tabular-nums` on every IDR figure, quantity, denomination chip, KPI, and WIB timestamp.
- **Immutability & Auditability:** Non-`WAITING_PAYMENT` orders reject edits (`409 ORDER_IMMUTABLE`); `WAITING_PAYMENT → IN_PROGRESS` rejects (`409 PAYMENT_REQUIRED`); `invoices` are immutable; all order mutations, product/stock mutations, and PDF exports write immutable audit rows in the same DB transaction.
- **Rounding Nominal Accounting:** Track `Rounding Nominal` both as a standalone KPI (`total_rounding_nominal_idr`) and as its own dedicated category row joined into `Total Revenue` (`net_product_sales_idr + total_tax_11_idr + total_rounding_nominal_idr`) across Dashboard, Sales, and PDF reports.
- **Auth, Password & Email OTP:** Staff passwords require `>= 8` chars, `>= 1` uppercase, `>= 1` lowercase, `>= 1` digit, `>= 1` symbol (`!@#$%^&*()_+-=[]{}|;:,.<>?`), hashed with Argon2id. New staff start `PENDING_EMAIL_VERIFICATION` (`403 EMAIL_NOT_VERIFIED` on login); 6-digit OTP stored as `SHA-256(otp + OTP_PEPPER)` in Redis (`600s` TTL, max `5` attempts, `60s` resend cooldown). Deactivation deletes all Redis sessions immediately; self-deactivation returns `409 CANNOT_SELF_DEACTIVATE`.
- **Anti-Abuse & Media:** Max `2` active `WAITING_PAYMENT` orders per IP/`guest_session_id` (`429`); max `15` failed `/check-order` lookups per `10m` per IP (`429`) with uniform `404` on unpaid/cancelled/unknown IDs; `30-min` unpaid auto-cancel worker acquires Redis lock `SET lock:unpaid-auto-cancel <podId> NX EX 25`. Product images (`JPG/PNG/WebP`, `<= 2MB`, magic-byte verified) stream directly to MinIO/S3 (zero local container disk writes).
- **Runtime & Security Gates:** Non-root UID `1001`, `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, Trivy `0 CRITICAL` CVEs, WCAG 2.1 AA (`0` critical/serious `axe-core`), LCP `< 2.0s`, CLS `< 0.05`, Backend `SIGTERM` `15s` drain, Nginx Ingress SSE `proxy-buffering: "off"` & `proxy-read-timeout: "3600"`.

---

## Review Focus

Five implied failure modes most likely to bite real users—each pinned to a concrete test in the owning task below:

1. **WIB (`UTC+7`) midnight boundary drift on `TODAY` sales & `INV-YYYYMMDD` numbering:** An order paid at `2026-12-07T00:30:00+07:00` (`2026-12-06T17:30:00Z`) must receive invoice prefix `INV-20261207-` and count in `2026-12-07` WIB `TODAY` sales, not the previous UTC day. *(Pinned in Task 1, Task 12, Task 13)*
2. **Corrupt or expired (`> 2h`) `localStorage` guest cart recovery:** Malformed JSON or an expired `expiresAt` timestamp in `starsglu_guest_cart_v1` must reset cleanly to an empty cart without throwing a render crash on `/menu` or `/checkout`, while active interactions extend the sliding `2-hour` window. *(Pinned in Task 3)*
3. **Cashier unpaid edit dropping below coupon `min_subtotal_idr` or emptying the order:** Editing to `0` items must return `400 EMPTY_ORDER_ITEMS`; dropping subtotal below `min_subtotal_idr` must detach the coupon, restore `coupons.used_count - 1` atomically, recompute `11%` tax, and return `coupon_detached_reason` so the Receipt Preview never bills a stale discount. *(Pinned in Task 5, Task 12)*
4. **`Dibuletin` exact-`Rp 500` multiple and unrounded `< Rp 100` change edge cases:** Selecting `Dibuletin: Yes` when `pre_rounding_total_idr` is already divisible by `500` (e.g., `69000`) must set `rounding_adjustment_idr = 0` (never `+500`); selecting `Dibuletin: No` with `68534` and `cash_received_idr = 100000` must display `unbreakable_remainder_idr: 66` clearly in the Cash Denomination Recommender. *(Pinned in Task 1, Task 5, Task 12)*
5. **SSE disconnect resync & multi-replica auto-cancel double-restore race:** When a Cashier tablet disconnects from `/api/v1/cashier/orders/stream`, the UI must show the amber `"Reconnecting live queue..."` banner and re-fetch `GET /api/v1/cashier/orders` on reconnect so missed orders appear immediately; on the backend, two replicas ticking `runUnpaidAutoCancelOnce` concurrently must acquire the Redis NX lock once and never decrement `coupons.used_count` below `0`. *(Pinned in Task 5, Task 11)*

---

## File Structure Map

```text
.worktrees/starsglu-v1/
├── docs/
│   ├── PLAN.md                                 # This execution plan
│   └── wireframes/stage1-wireframes.md         # FigCraft MCP wireframe specs & layout matrices
├── shared/
│   ├── package.json                            # @starsglu/contracts local workspace package
│   ├── tsconfig.json                           # Emits shared/dist/*.js + *.d.ts for backend & frontend
│   └── contracts/
│       ├── index.ts                            # All shared DTOs, enums, error codes, SSE payloads
│       ├── pricing.ts                          # Pure integer IDR tax, coupon, Dibuletin, Rupiah denominations, WIB date math
│       └── validation.ts                       # Password complexity, SGC/table/phone regexes
├── frontend/
│   ├── playwright.config.ts                    # @mock, @live, @a11y, @smoke projects; USE_MOCKS switch
│   ├── nginx.conf                              # Non-root :8080 SPA + SSE proxy config
│   ├── Dockerfile                              # Multi-stage Node 22 -> nginx-unprivileged (UID 1001)
│   ├── src/
│   │   ├── main.tsx, App.tsx                   # Conditional MSW startup & surface routing
│   │   ├── shared/                             # apiClient.ts, idr.ts, components/* (Button, StatusPill, Modal, Drawer, Skeleton, ErrorBanner, EmptyState, shells/*)
│   │   ├── mocks/                              # db.ts, handlers.ts, browser.ts (Stage 1 stateful MSW)
│   │   └── surfaces/
│   │       ├── auth/                           # authContext.tsx, StaffLoginPage.tsx, StaffGuard.tsx
│   │       ├── customer/                       # cartStore.ts, LandingPage.tsx, MenuPage.tsx, ProductDetailDrawer.tsx, StickyCartBar.tsx, OutOfStockPromptModal.tsx, CheckoutPage.tsx, CouponPickerModal.tsx, CheckoutSlipModal.tsx, CheckOrderPage.tsx
│   │       ├── cashier/                        # useOrderStream.ts, CashierOrdersPage.tsx, OrderQueuePane.tsx, PosCatalogPane.tsx, ReceiptPaymentPanel.tsx, ThermalReceiptPrintView.tsx
│   │       └── admin/                          # AdminDashboardPage.tsx, AdminProductsPage.tsx, ProductFormModal.tsx, AuditDrawer.tsx, AdminCouponsPage.tsx, AdminOrdersPage.tsx, AdminSalesPage.tsx, AdminTablesPage.tsx, AdminStaffPage.tsx, StaffOnboardingModal.tsx
│   └── tests/e2e/
│       ├── helpers/                            # mailpit.ts, totp.ts
│       ├── poms/                               # LandingPage.pom.ts, MenuPage.pom.ts, CheckoutPage.pom.ts, CheckOrderPage.pom.ts, StaffLoginPage.pom.ts, CashierOrdersPage.pom.ts, AdminPages.pom.ts
│       └── specs/                              # customer-menu.spec.ts, customer-checkout.spec.ts, cashier-pos.spec.ts, admin-backoffice.spec.ts, a11y-and-vitals.spec.ts, live-journeys.spec.ts, live-concurrency.spec.ts, smoke.spec.ts
├── backend/
│   ├── Dockerfile                              # Multi-stage Node 22 -> node:22-alpine (UID 1001)
│   ├── migrations/001_init.sql                 # Core + Stage 2.5 migrations (001–009)
│   ├── tests/
│   │   ├── unit/                               # idr.test.ts, pricing.test.ts, cartStore.test.ts, totp.test.ts
│   │   └── integration/                        # app.test.ts, migrate.test.ts, auth.test.ts, catalog.test.ts, coupons.test.ts, cashierOrders.test.ts, customerOrders.test.ts, sales.test.ts, authTestHelper.ts
│   └── src/
│       ├── app.ts, server.ts                   # Fastify registration, worker lifecycle, 15s SIGTERM drain
│       ├── infra/                              # db.ts, redis.ts, minio.ts, mailer.ts, errors.ts, readiness.ts, migrate.ts, seed.ts, telemetry.ts, metrics.ts
│       ├── workers/unpaidAutoCancel.ts         # 30-min Redis-locked auto-cancel job
│       └── modules/
│           ├── auth/                           # auth.guard.ts, auth.service.ts, auth.routes.ts, staff.service.ts, staff.routes.ts
│           ├── catalog/                        # catalog.service.ts, catalog.routes.ts
│           ├── tables/                         # tables.routes.ts, tables.service.ts
│           ├── coupons/                        # coupons.service.ts, coupons.routes.ts
│           ├── orders/                         # identifiers.ts, orderEvents.ts, orders.service.ts, customerOrders.routes.ts, cashierOrders.service.ts, cashierOrders.routes.ts, adminOrders.routes.ts
│           ├── settings/                       # settings.service.ts, settings.routes.ts
│           └── sales/                          # sales.service.ts, salesPdf.ts, salesExcel.ts, sales.routes.ts
├── devops/
│   ├── compose.local.yaml                      # Local stack (+ api/web optional profiles)
│   ├── compose.ci.yaml                         # Stage 3 CI-capsulated /playwright-ci stack
│   ├── helm/starsglu-cafe/                     # Chart.yaml, values.yaml, templates/*
│   ├── terraform/                              # versions.tf, variables.tf, main.tf, outputs.tf
│   ├── argocd/                                 # application-staging.yaml, application-prod.yaml
│   ├── observability/                          # prometheus-servicemonitor.yaml, alertmanager-rules.yaml, grafana-dashboard-starsglu.json, loki-pino-config.yaml
│   ├── runbooks/backup-restore-drill.md        # Verified pg_dump/restore SRE runbook
│   └── scripts/verify-backup-restore.sh        # Automated backup/restore checksum script
└── .github/workflows/ci.yml                    # Build, test, Trivy 0-CRITICAL, /playwright-ci, helm lint
```

---

## Stage 1 — Wireframes, Shared Shells, Customer / Cashier / Admin UI, MSW `@mock`, WCAG AA & Vitals (`US-03`–`US-07`)

### Task 1: Shared Domain Contracts, Pure Integer Pricing Engine & FigCraft Wireframes (`US-03`–`US-07` Foundation)

**Files:**
- Create: `docs/wireframes/stage1-wireframes.md`
- Create: `shared/package.json`, `shared/tsconfig.json`
- Modify: `shared/contracts/index.ts:1-22`, `frontend/src/shared/idr.ts:1-71`, `frontend/package.json`, `backend/package.json`
- Create: `shared/contracts/pricing.ts`
- Create: `shared/contracts/validation.ts`
- Test: `tests/unit/pricing.test.ts`

**Interfaces:**
- Consumes: Existing `frontend/src/shared/idr.ts` logic (moved into `@starsglu/contracts` and re-exported from `frontend/src/shared/idr.ts` so `tests/unit/idr.test.ts` remains green and `backend/` never imports from `frontend/`)
- Produces:
  - `@starsglu/contracts` (`shared/package.json` linked via `"@starsglu/contracts": "file:../shared"` in `frontend/package.json` and `backend/package.json`)
  - `shared/contracts/index.ts`: `StaffRole` (`'ADMIN' | 'CASHIER'`), `StaffStatus` (`'PENDING_EMAIL_VERIFICATION' | 'ACTIVE' | 'DEACTIVATED'`), `OrderStatus` (`'WAITING_PAYMENT' | 'PAID' | 'IN_PROGRESS' | 'READY' | 'COMPLETED' | 'CANCELLED'`), `PaymentStatus` (`'UNPAID' | 'PAID'`), `PaymentMethod` (`'QR' | 'CASH'`), `CouponDiscountType` (`'PERCENT' | 'FIXED'`), `SalesPeriod` (`'TODAY' | 'WEEKLY' | 'MONTHLY'`), `MenuResponse`, `ProductDto`, `CategoryDto`, `OptionGroupDto`, `OptionDto`, `CouponDto`, `StockValidationRequest`, `StockValidationResponse`, `CreateOrderRequest`, `OrderDto`, `OrderItemDto`, `InvoiceDto`, `OrderAuditLogDto`, `ProductAuditLogDto`, `VerifyPaymentRequest`, `VerifyPaymentResponse`, `DashboardResponse`, `SalesSummaryResponse`, `SalesExportLogDto`, `StaffUserDto`, `TableDto`, `SseOrderEvent`
  - `shared/contracts/pricing.ts`: `RUPIAH_DENOMINATIONS`, `formatIdr`, `calculateCashChangeDenominations`, `calculateCouponDiscountIdr(subtotalIdr: number, coupon: Pick<CouponDto, 'discount_type' | 'discount_value' | 'min_subtotal_idr' | 'max_discount_idr'> | null): number`, `calculateOrderTotals(subtotalIdr: number, discountIdr: number, paymentMethod: PaymentMethod, applyCashRounding: boolean): { subtotal_idr: number; discount_idr: number; taxable_idr: number; tax_idr: number; pre_rounding_total_idr: number; rounding_adjustment_idr: number; final_total_idr: number }`, `formatWibDateKey(date: Date): string` (`YYYYMMDD` in `Asia/Jakarta`), `formatWibDateTime(isoUtc: string): string`
  - `shared/contracts/validation.ts`: `SGC_CODE_REGEX`, `TABLE_CODE_REGEX`, `PHONE_ID_REGEX`, `USERNAME_REGEX`, `validatePasswordStrength(password: string): { valid: boolean; checks: { minLength: boolean; hasUpper: boolean; hasLower: boolean; hasDigit: boolean; hasSymbol: boolean } }`

- [ ] **Step 1: Generate FigCraft MCP wireframes & lock Stage 1 layout specs**

Use the FigCraft MCP tool (if connected; otherwise author deterministic wireframe blueprints matching `DESIGN.md §1.2, §4.3, §6`) to document frame geometry, breakpoints (`390×844`, `1280×800`, `1440×900`), component anatomy, and forbidden-widget exclusions in `docs/wireframes/stage1-wireframes.md` covering all 3 surfaces: Customer (`/`, `/menu`, `/checkout`, `/check-order`), Cashier POS (`/cashier/orders` `65% / 35%` split-pane + `58mm/80mm` print receipt), and Admin (`/admin/dashboard`–`/admin/staff`).

- [ ] **Step 2: Write failing unit tests for integer pricing, Dibuletin, WIB date key & password validation**

Create `tests/unit/pricing.test.ts`:
```ts
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCouponDiscountIdr,
  calculateOrderTotals,
  formatWibDateKey,
} from '../../shared/contracts/pricing.ts';
import { validatePasswordStrength, SGC_CODE_REGEX } from '../../shared/contracts/validation.ts';

test('post-discount 11% tax and Dibuletin round-UP math match PRD FR-04 and FR-10', () => {
  const disc = calculateCouponDiscountIdr(100_000, {
    discount_type: 'PERCENT',
    discount_value: 20,
    min_subtotal_idr: 50_000,
    max_discount_idr: null,
  });
  assert.equal(disc, 20_000);
  const qrTotals = calculateOrderTotals(100_000, disc, 'QR', true);
  assert.deepEqual(qrTotals, {
    subtotal_idr: 100_000,
    discount_idr: 20_000,
    taxable_idr: 80_000,
    tax_idr: 8_800,
    pre_rounding_total_idr: 88_800,
    rounding_adjustment_idr: 0,
    final_total_idr: 88_800,
  });
  // PRD FR-10: 68534 -> 69000 (+466) when Cash + Dibuletin Yes
  const cashRounded = calculateOrderTotals(61_742, 0, 'CASH', true);
  assert.equal(cashRounded.tax_idr, 6_792);
  assert.equal(cashRounded.pre_rounding_total_idr, 68_534);
  assert.equal(cashRounded.rounding_adjustment_idr, 466);
  assert.equal(cashRounded.final_total_idr, 69_000);
  // Review Focus #4: exact Rp 500 multiple stays +0 when Dibuletin Yes
  const exactMultiple = calculateOrderTotals(50_000, 0, 'CASH', true);
  assert.equal(exactMultiple.pre_rounding_total_idr, 55_500);
  assert.equal(exactMultiple.rounding_adjustment_idr, 0);
  assert.equal(exactMultiple.final_total_idr, 55_500);
});

test('WIB midnight boundary produces WIB calendar date (Review Focus #1)', () => {
  // 2026-12-06T17:30:00Z === 2026-12-07T00:30:00+07:00
  assert.equal(formatWibDateKey(new Date('2026-12-06T17:30:00Z')), '20261207');
});

test('password complexity and SGC lookup regex match PRD FR-06 and FR-07', () => {
  assert.equal(validatePasswordStrength('password123').valid, false);
  assert.equal(validatePasswordStrength('StarsGlu#2026').valid, true);
  assert.equal(SGC_CODE_REGEX.test('SGC-8K4M9P2X'), true);
  assert.equal(SGC_CODE_REGEX.test('SGC-0O1I9P2X'), false);
});
```

- [ ] **Step 3: Run unit test to verify it fails**

Run: `node --experimental-strip-types --test tests/unit/pricing.test.ts`
Expected: FAIL (`Cannot find module '../../shared/contracts/pricing.ts'`)

- [ ] **Step 4: Implement `@starsglu/contracts` (`shared/package.json`, `shared/tsconfig.json`, `shared/contracts/*`) and re-export from `frontend/src/shared/idr.ts`**

- Create `shared/package.json` (`"name": "@starsglu/contracts"`, `"type": "module"`, `"exports"` for `.`, `./pricing`, `./validation`, `"build": "tsc"`) and `shared/tsconfig.json` emitting `shared/dist/` (`declaration: true`), and add `"@starsglu/contracts": "file:../shared"` to `frontend/package.json` and `backend/package.json`.
- Expand `shared/contracts/index.ts` keeping `ApiErrorResponse`, `HealthResponse`, `ReadyResponse` intact and adding every API contract type listed in `Interfaces.Produces` aligned 1:1 with `docs/Architecture.md §2–§3`.
- Move `RUPIAH_DENOMINATIONS`, `formatIdr`, and `calculateCashChangeDenominations` into `shared/contracts/pricing.ts` (re-exporting them from `frontend/src/shared/idr.ts`), and implement `calculateCouponDiscountIdr`, `calculateOrderTotals`, `formatWibDateKey` (using `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' })`), and `formatWibDateTime` using strictly safe integers.
- Implement `SGC_CODE_REGEX = /^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/`, `TABLE_CODE_REGEX = /^[A-Z0-9-]{2,10}$/`, `PHONE_ID_REGEX = /^(\+62|62|0)[0-9]{8,13}$/`, `USERNAME_REGEX = /^[a-zA-Z0-9_]{3,50}$/`, and `validatePasswordStrength` in `shared/contracts/validation.ts`.

- [ ] **Step 5: Build `@starsglu/contracts` and run unit tests to verify they pass**

Run: `npm --prefix shared run build` then `node --experimental-strip-types --test tests/unit/idr.test.ts tests/unit/pricing.test.ts`
Expected: PASS (all tests green)

- [ ] **Step 6: Commit**

```bash
git add docs/wireframes/stage1-wireframes.md shared/ frontend/src/shared/idr.ts frontend/package.json backend/package.json tests/unit/pricing.test.ts
git commit -m "feat(contracts): add @starsglu/contracts DTOs, integer IDR pricing engine, and Stage 1 wireframes"
```

---

### Task 2: Frontend Router, Shared Shells, UI Primitives, MSW Mock Layer & Playwright Harness (`US-03`–`US-07` Foundation)

**Files:**
- Modify: `frontend/package.json`, `frontend/tsconfig.json`, `frontend/src/main.tsx`, `frontend/src/App.tsx`
- Create: `frontend/playwright.config.ts`
- Create: `frontend/src/shared/apiClient.ts`
- Create: `frontend/src/shared/components/Button.tsx`, `StatusPill.tsx`, `Modal.tsx`, `Drawer.tsx`, `Skeleton.tsx`, `ErrorBanner.tsx`, `EmptyState.tsx`
- Create: `frontend/src/shared/shells/CustomerShell.tsx`, `CashierShell.tsx`, `AdminShell.tsx`
- Create: `frontend/src/surfaces/auth/authContext.tsx`, `StaffGuard.tsx`
- Create: `frontend/src/mocks/db.ts`, `frontend/src/mocks/handlers.ts`, `frontend/src/mocks/browser.ts`
- Test: `frontend/tests/e2e/specs/shells-smoke.spec.ts`

**Interfaces:**
- Consumes: `shared/contracts/index.ts`, `shared/contracts/pricing.ts`, `frontend/src/styles/tokens.css`
- Produces:
  - `apiClient.ts`: `apiFetch<T>(path: string, init?: RequestInit): Promise<T>`, `ApiClientError` (with `.status`, `.code`, `.details`)
  - `authContext.tsx`: `AuthProvider`, `useAuth(): { user: StaffUserDto | null; loading: boolean; login(username: string, password: string): Promise<StaffUserDto>; logout(): Promise<void>; refresh(): Promise<void> }`
  - `shells/*`: `CustomerShell`, `CashierShell` (accepts `sseStatus`, `chimeEnabled`, `onToggleChime`, `totalOrders`, `activePane`, `onSwitchPane`), `AdminShell` (240px sidebar nav for Dashboard, Products, Coupons, Orders, Sales, Tables, Staff + 64px top bar)
  - `mocks/db.ts`: stateful in-memory mock store implementing stock toggles, coupon atomic quotas, `UNPAID` edits, `Dibuletin` rounding, `SGC-XXXXXXXX` generation, audit logs, Email-OTP codes (`123456` default in mock mode), and `POST /api/v1/__mock/reset` test hook

- [ ] **Step 1: Install frontend UI, mocking, and Playwright accessibility dependencies**

Run: `npm --prefix frontend install react-router-dom lucide-react recharts qrcode.react && npm --prefix frontend install -D msw @axe-core/playwright && npx --prefix frontend msw init frontend/public --save`
Update `frontend/package.json` scripts to include `"test:e2e:mock": "playwright test --grep @mock"`, `"test:e2e:live": "playwright test --grep @live"`, `"test:e2e:a11y": "playwright test --grep @a11y"`, `"test:e2e:smoke": "playwright test --grep @smoke"`. Update `frontend/tsconfig.json` `include` to cover `../shared/contracts`.

- [ ] **Step 2: Write failing Playwright shell & routing smoke test**

Create `frontend/playwright.config.ts` reading `process.env.USE_MOCKS !== 'false'` (when `true`, starts Vite with `VITE_USE_MOCKS=true` on `http://127.0.0.1:5173`; when `false`, targets `process.env.BASE_URL ?? 'http://127.0.0.1:5173'` against live backend), defining desktop (`1440×900`) and mobile (`390×844`) projects with trace on retry.
Create `frontend/tests/e2e/specs/shells-smoke.spec.ts`:
```ts
import { test, expect } from '@playwright/test';

test('@mock unauthenticated access to /cashier/orders and /admin/dashboard redirects to /login', async ({ page }) => {
  await page.goto('/cashier/orders');
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/\/login/);
});
```

- [ ] **Step 3: Run Playwright test to verify it fails**

Run: `npx --prefix frontend playwright test tests/e2e/specs/shells-smoke.spec.ts`
Expected: FAIL (route `/cashier/orders` does not redirect to `/login`)

- [ ] **Step 4: Implement shared primitives, shells, `StaffGuard`, MSW handlers, and `App.tsx` router**

- `apiClient.ts`: sends `credentials: 'include'`, parses uniform `{ error: { code, message, details } }` into `ApiClientError`.
- `Button.tsx`: variants `primary` (`--color-storm-green` + `#FFFFFF`), `highlight` (`--color-vivid-cyan` + `--text-on-cyan` `#0F282F` + `1px solid #0F282F`), `secondary`, `ghost`, `destructive`, `quick-add` (`36px` circle).
- `StatusPill.tsx`: maps `WAITING_PAYMENT`, `PAID`, `IN_PROGRESS`, `READY`, `COMPLETED`, `CANCELLED`, `In Stock`, `Sold Out`, `Available`, `Need to re-stock` to exact `DESIGN.md §2.1` tokens.
- `Modal.tsx` & `Drawer.tsx`: `role="dialog"`, `aria-modal="true"`, keyboard focus trap, closes on `Escape`, uses `--shadow-modal`.
- `Skeleton.tsx`: fixed-height variants (`product-card` with `aspect-square`, `kpi` `104px`, `chart` `300px`, `table-row` `52px`).
- `CustomerShell.tsx` (`56px` header with StarsGlu Cafe logo, `/menu` & `/check-order` links), `CashierShell.tsx` (`64px` top bar with WIB date, Total Orders pill, SSE dot/banner, audio chime toggle, profile/logout), `AdminShell.tsx` (`240px` fixed sidebar collapsing to `64px` tablet / drawer mobile + `64px` top utility bar).
- `StaffGuard.tsx`: redirects unauthenticated users to `/login`; redirects `CASHIER` away from `/admin/*` with `403` access banner + link to `/cashier/orders`.
- `mocks/db.ts` & `mocks/handlers.ts`: seed realistic StarsGlu Cafe catalog (`Coffee`: `Cappuccino Latte Rp 32.000`, `StarsGlu Signature Latte Rp 30.000`, `Americano Rp 25.000`; `Non-Coffee`: `Matcha Latte Rp 34.000`; `Pastries`: `Butter Croissant Rp 24.000`), structured option groups (Temperature `Hot`/`Iced`, Cup Size `Regular +0`/`Large +6.000`, Sugar Level, Ice Level, Espresso Shot `+5.000`), tables `T01`–`T20`, coupons `STARS20` (`20%`, min `Rp 50.000`) & `FLASH10` (`Rp 10.000`, `max_uses: 1`), and staff accounts (`admin` / `cashier`).
- `main.tsx`: starts MSW worker only when `import.meta.env.VITE_USE_MOCKS === 'true'`.
- `App.tsx`: registers all routes (`/`, `/menu`, `/checkout`, `/check-order`, `/login`, `/cashier/orders`, `/admin/dashboard`, `/admin/products`, `/admin/coupons`, `/admin/orders`, `/admin/sales`, `/admin/tables`, `/admin/staff`).

- [ ] **Step 5: Run Playwright test and typecheck to verify pass**

Run: `npm --prefix frontend run typecheck && npx --prefix frontend playwright test tests/e2e/specs/shells-smoke.spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add frontend/
git commit -m "feat(frontend): add router, design-token shells, UI primitives, and MSW mock layer"
```

---

### Task 3: Customer Storefront (`/`), Sticky QR Menu (`/menu`), Product Detail Drawer & `2-Hour` Cart (`US-03`, `US-04`)

**Files:**
- Create: `frontend/src/surfaces/customer/cartStore.ts`
- Create: `frontend/src/surfaces/customer/LandingPage.tsx`
- Create: `frontend/src/surfaces/customer/MenuPage.tsx`
- Create: `frontend/src/surfaces/customer/ProductDetailDrawer.tsx`
- Create: `frontend/src/surfaces/customer/StickyCartBar.tsx`
- Create: `frontend/src/surfaces/customer/OutOfStockPromptModal.tsx`
- Modify: `frontend/src/App.tsx` (wire Customer routes)
- Create: `frontend/tests/e2e/poms/LandingPage.pom.ts`, `frontend/tests/e2e/poms/MenuPage.pom.ts`
- Test: `tests/unit/cartStore.test.ts`, `frontend/tests/e2e/specs/customer-menu.spec.ts`

**Interfaces:**
- Consumes: `apiFetch`, `formatIdr`, `CustomerShell`, `Drawer`, `Modal`, `StatusPill`, `Skeleton`
- Produces:
  - `cartStore.ts`: `CART_STORAGE_KEY = 'starsglu_guest_cart_v1'`, `CART_TTL_MS = 2 * 60 * 60 * 1000`, `GuestCartState`, `loadGuestCart(storage, nowMs): GuestCartState`, `saveGuestCart(storage, state, nowMs): void`, `useGuestCart()` hook (`addItem`, `updateQuantity`, `removeItem`, `removeUnavailableProducts(productIds: string[])`, `setTableCode`, `setCustomerName`, `setCouponCode`, `clearCart`, `subtotalIdr`, `itemCount`)
  - `MenuPage.pom.ts`: `goto()`, `search(q)`, `selectCategory(name)`, `toggleInStockOnly()`, `selectTag(tag)`, `resetFilters()`, `openProduct(name)`, `configureAndAdd({ options, request, qty })`, `proceedToPayment()`, `expectOutOfStockModal(productNames)`

- [ ] **Step 1: Write failing unit test for `cartStore` (2-hour TTL & corrupt JSON recovery — Review Focus #2) and failing `@mock` Playwright test**

Create `tests/unit/cartStore.test.ts` testing:
1. Valid saved cart within 2 hours restores items, `tableCode`, `customerName`, `couponCode` and extends `expiresAt = now + 7_200_000`.
2. Expired cart (`now > expiresAt`) resets cleanly to empty state.
3. Corrupt JSON string in storage (`"{bad-json"`) resets cleanly without throwing.
4. `removeUnavailableProducts(['prod-croissant'])` removes only sold-out items and keeps valid items intact.

Create `frontend/tests/e2e/specs/customer-menu.spec.ts` (`@mock`):
- Journey 1: Visits `/` (`390×844`), clicks `Order Menu` → `/menu`, verifies Search (`"Latte"`), Category (`Coffee`), and `In Stock Only` evaluate as logical `AND` with `Reset Filters`, opens `Cappuccino Latte` (`Rp 32.000`), picks `Cup Size: Large (+Rp 6.000)`, `Sugar: Less Sugar`, optional request `"Extra hot foam"`, adds to cart (`Rp 38.000`), reloads page, and asserts item + options + optional request persist.
- Journey 2 Stock Prompt: Adds `Butter Croissant`, flips it to `Sold Out` via mock endpoint, clicks `Proceed to Payment` → asserts `POST /api/v1/cart/validate-stock` triggers `OutOfStockPromptModal` naming `"Butter Croissant"`, clicks `Remove Sold-Out Item(s) & Continue`, and asserts navigation to `/checkout` with `Cappuccino Latte` still intact.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --experimental-strip-types --test tests/unit/cartStore.test.ts && npx --prefix frontend playwright test tests/e2e/specs/customer-menu.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement `cartStore.ts` and Customer storefront/menu components**

- `LandingPage.tsx`: Storm Green / Brand Gradient hero, signature highlights from `GET /api/v1/menu`, concise 3-step in-cafe ordering guide, `Order Menu` highlight CTA (`/menu`), `Check Order Status` secondary CTA (`/check-order`). Zero V2 forbidden widgets (no user greeting, loyalty points, delivery toggle, maps, merchandise, or calories).
- `MenuPage.tsx`: Sticky `104px` toolbar (Search debounced `200ms` max `64` chars + Category pills + `In Stock Only`, `Hot`, `Iced` chips + Price sort) above `2-col` mobile / `4-col` desktop product grid with `aspect-square` images, fixed-height skeletons, `Sold Out` danger badge + disabled `+` button, and `"No products match your search/filters"` + `Reset Filters` empty state.
- `ProductDetailDrawer.tsx`: Bottom sheet (`88vh` mobile) / `440px` right drawer desktop; enforces required `SINGLE` groups with inline error if missing, `MULTIPLE` optional add-ons with `+Rp` deltas, `Optional Request` textarea (`maxLength={140}` with char counter), qty stepper, sticky `Add to Cart — Rp XX.XXX`.
- `StickyCartBar.tsx`: `64px` floating bar (`--shadow-sticky`) calling `POST /api/v1/cart/validate-stock` on `Proceed to Payment`; opens `OutOfStockPromptModal.tsx` on `409 ITEM_SOLD_OUT`, otherwise navigates to `/checkout`.

- [ ] **Step 4: Run unit and Playwright `@mock` tests to verify pass**

Run: `node --experimental-strip-types --test tests/unit/cartStore.test.ts && npx --prefix frontend playwright test tests/e2e/specs/customer-menu.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/surfaces/customer/ frontend/src/App.tsx frontend/tests/e2e/ tests/unit/cartStore.test.ts
git commit -m "feat(customer-ui): build landing page, sticky QR menu, 2h cart store, and stock-check prompt"
```

---

### Task 4: Customer Checkout (`/checkout`), Manual Coupon Picker, Checkout Slip & `/check-order` Tracker (`US-05`)

**Files:**
- Create: `frontend/src/surfaces/customer/CheckoutPage.tsx`
- Create: `frontend/src/surfaces/customer/CouponPickerModal.tsx`
- Create: `frontend/src/surfaces/customer/CheckoutSlipModal.tsx`
- Create: `frontend/src/surfaces/customer/CheckOrderPage.tsx`
- Modify: `frontend/src/App.tsx`
- Create: `frontend/tests/e2e/poms/CheckoutPage.pom.ts`, `frontend/tests/e2e/poms/CheckOrderPage.pom.ts`
- Test: `frontend/tests/e2e/specs/customer-checkout.spec.ts`

**Interfaces:**
- Consumes: `useGuestCart`, `apiFetch`, `calculateCouponDiscountIdr`, `calculateOrderTotals`, `formatIdr`, `SGC_CODE_REGEX`
- Produces:
  - `CheckoutPage.pom.ts`: `selectTable(code)`, `fillCustomerName(name)`, `applyCoupon(code)`, `selectPaymentMethod(method)`, `submitOrder()`, `expectSlipVisible()`
  - `CheckOrderPage.pom.ts`: `goto()`, `lookupCode(code)`, `expectStatus(status)`, `expectNotFound()`, `expectRateLimited()`

- [ ] **Step 1: Write failing Playwright `@mock` spec for Checkout & `/check-order`**

Create `frontend/tests/e2e/specs/customer-checkout.spec.ts` (`@mock`):
- Journey 2 Checkout: Cart totaling `Rp 100.000`, visits `/checkout`, verifies inline validation when Table/Name omitted, selects Table `T04`, enters `"Budi"`, opens `Browse Coupons`, applies `STARS20` (`20%` off), asserts live breakdown `Subtotal Rp 100.000`, `Discount -Rp 20.000`, `Tax 11% Rp 8.800`, `Total Rp 88.800`, chooses `CASH`, clicks `Confirm Order` with UUID `Idempotency-Key` → asserts `CheckoutSlipModal` displays `WAITING_PAYMENT`, `"Budi"`, `T04`, `SLIP-XXXX`, and 30-min countdown.
- Journey 4 `/check-order`: Visits `/check-order`, enters invalid format (`"123"`) → inline `SGC-` format hint; enters unknown valid code `SGC-ZZZZZZZZ` → `"Order ID not found"`; enters paid mock code `SGC-8K4M9P2X` → renders 4-step live status stepper (`Paid → In Progress → Ready → Completed`) + itemized IDR bill.

- [ ] **Step 2: Run Playwright test to verify it fails**

Run: `npx --prefix frontend playwright test tests/e2e/specs/customer-checkout.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement `CheckoutPage.tsx`, `CouponPickerModal.tsx`, `CheckoutSlipModal.tsx`, and `CheckOrderPage.tsx`**

- `CheckoutPage.tsx`: Empty-cart state (`"Your cart is empty"` + link to `/menu`), Table selector (`T01`–`T20` from menu tables), free-form Customer Name (`1..60` chars), manual 1-coupon picker (`GET /api/v1/coupons/active`), `QR` (Static QRIS) vs `Cash` selector, live integer IDR breakdown (`tabular-nums`), submits `POST /api/v1/orders` with `Idempotency-Key: crypto.randomUUID()`, handles `409 ITEM_SOLD_OUT` (opens `OutOfStockPromptModal`), `409 COUPON_QUOTA_EXHAUSTED`, and `429` inline without wiping cart; clears cart and opens `CheckoutSlipModal` on `201`.
- `CheckoutSlipModal.tsx`: Shows `WAITING_PAYMENT` pill, Customer Name, Table, monospace `SLIP-XXXX`, exact IDR total, live `MM:SS` 30-minute expiry timer, and instruction to present at counter.
- `CheckOrderPage.tsx`: Auto-uppercases input, validates `SGC_CODE_REGEX`, fetches `GET /api/v1/orders/lookup/:receiptCode`, polls every `5000ms` while status is in `['PAID', 'IN_PROGRESS', 'READY']`, displays clean `404` and `429` cooldown banners.

- [ ] **Step 4: Run Playwright `@mock` test to verify pass**

Run: `npx --prefix frontend playwright test tests/e2e/specs/customer-checkout.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/surfaces/customer/ frontend/src/App.tsx frontend/tests/e2e/
git commit -m "feat(customer-ui): build checkout, manual coupon picker, slip modal, and /check-order tracker"
```

---

### Task 5: Staff Login (`/login`) & Cashier Split-Pane POS Workspace (`/cashier/orders`) + Thermal Receipt (`US-06`)

**Files:**
- Create: `frontend/src/surfaces/auth/StaffLoginPage.tsx`
- Create: `frontend/src/surfaces/cashier/useOrderStream.ts`
- Create: `frontend/src/surfaces/cashier/CashierOrdersPage.tsx`
- Create: `frontend/src/surfaces/cashier/OrderQueuePane.tsx`
- Create: `frontend/src/surfaces/cashier/PosCatalogPane.tsx`
- Create: `frontend/src/surfaces/cashier/ReceiptPaymentPanel.tsx`
- Create: `frontend/src/surfaces/cashier/ThermalReceiptPrintView.tsx`
- Modify: `frontend/src/App.tsx`
- Create: `frontend/tests/e2e/poms/StaffLoginPage.pom.ts`, `frontend/tests/e2e/poms/CashierOrdersPage.pom.ts`
- Test: `frontend/tests/e2e/specs/cashier-pos.spec.ts`

**Interfaces:**
- Consumes: `CashierShell`, `useAuth`, `apiFetch`, `calculateOrderTotals`, `calculateCashChangeDenominations`, `formatIdr`, `StatusPill`, `.thermal-receipt` print classes in `tokens.css`
- Produces:
  - `useOrderStream.ts`: `useOrderStream(onEvent: (ev: SseOrderEvent) => void, onResync: () => void): { status: 'connected' | 'reconnecting' | 'disconnected' }`
  - `StaffLoginPage.pom.ts`: `goto()`, `login(username, password)`
  - `CashierOrdersPage.pom.ts`: `selectQueueTab(tab)`, `selectOrderByCustomer(name)`, `switchToCatalogEdit()`, `addCatalogProduct(name)`, `toggleAvailabilityConfirmed()`, `selectPaymentMethod(method)`, `setDibuletin(yes: boolean)`, `typeCashReceived(amount)`, `verifyPaymentAndPrint()`, `advanceStatus(nextLabel)`

- [ ] **Step 1: Write failing Playwright `@mock` spec for Cashier POS Journey 3 & Review Focus #3/#4/#5**

Create `frontend/tests/e2e/specs/cashier-pos.spec.ts` (`@mock`):
- Logs in as `CASHIER` at `/login` → redirected to `/cashier/orders`.
- Selects an unpaid order (`pre_rounding_total_idr = 68534`), confirms `Verify Payment & Print` is disabled until `"I have confirmed item availability face-to-face with the customer"` is ticked AND manual `cash_received_idr` (starts empty `""`, never pre-filled) is `>= final_total_idr`.
- Toggles `Dibuletin: Yes` → asserts Receipt Preview updates `Pembulatan: +Rp 466`, `Grand Total: Rp 69.000`.
- Types `100000` into manual Cash Received input → asserts `Change Due: Rp 31.000` and exact denomination recommendation chips `1× Rp 20.000`, `1× Rp 10.000`, `1× Rp 1.000`.
- Toggles `Dibuletin: No` with `100000` → asserts `Change Due: Rp 31.466` and explicit `Remainder < Rp 100: Rp 66` indicator (Review Focus #4).
- Switches back to `Dibuletin: Yes`, submits `Verify Payment & Print Receipt` → asserts `ThermalReceiptPrintView` renders `STARSGLU CAFE`, `SGC-XXXXXXXX`, `INV-YYYYMMDD-XXXXXX`, `Pembulatan`, and order locks read-only (`PAID`), then advances `PAID → IN_PROGRESS → READY → COMPLETED`.
- Tests unpaid item edit dropping below coupon `min_subtotal_idr` renders inline coupon-detached alert (Review Focus #3), and simulates SSE disconnect rendering `"Reconnecting live queue..."` banner + resync (Review Focus #5).

- [ ] **Step 2: Run Playwright test to verify it fails**

Run: `npx --prefix frontend playwright test tests/e2e/specs/cashier-pos.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement Staff Login and Cashier Split-Pane POS components**

- `StaffLoginPage.tsx`: Clean Storm Green/White card with `username`/`email` + `password`, inline errors (`Invalid credentials` / `Email OTP verification pending`), redirects `CASHIER` → `/cashier/orders`, `ADMIN` → `/admin/dashboard`.
- `useOrderStream.ts`: Connects `new EventSource('/api/v1/cashier/orders/stream', { withCredentials: true })` (or mock event channel when `VITE_USE_MOCKS=true`); on `onerror`, switches status to `'reconnecting'` and invokes `onResync()` once `onopen` fires again.
- `CashierOrdersPage.tsx`: `65%` fluid left pane + `420px` docked right `ReceiptPaymentPanel` (`DESIGN.md §1.2, §4.3`), strictly using StarsGlu Storm Green/White/Cyan tokens (zero beige palette, zero `Dine In / Take Away` toggle, zero sequential `#27362` IDs).
- `OrderQueuePane.tsx`: Status tabs (`Waiting Payment`, `Paid / Queue`, `In Progress`, `Ready`, `Completed Today`), audio chime toggle (Web Audio API beep on `ORDER_CREATED`), `+ New Walk-In Order` button, and quick `Sold Out` drawer trigger.
- `PosCatalogPane.tsx`: Full-width search, horizontal category cards showing item count + `Available` / `Need to re-stock` pill (active card `--color-storm-green` + white text), `4-col` product grid with `+` add, quantity badge, and quick `In-Stock / Sold Out` toggle (`PATCH /api/v1/cashier/products/:productId/availability`).
- `ReceiptPaymentPanel.tsx`: Monospace `SLIP-XXXX` / `SGC-XXXXXXXX`, editable `Customer Name` & `Table` (`T01`–`T20`/`COUNTER`), scrollable `Order List` (`48×48px` thumbnail, options, optional request tag, `+/-` qty locked read-only once `PAID`), live Receipt Preview with `Subtotal`, `Coupon Discount` (+ detached banner), `Tax 11%`, `Pembulatan`, `Grand Total`, mandatory face-to-face availability checkbox, `QRIS (Exact) | Cash` toggle, `Dibuletin: No | Yes` toggle, empty manual `cash_received_idr` input, live change + Rupiah denomination chips, `Verify Payment & Print Receipt` highlight CTA, `Cancel Unpaid Order` modal requiring `cancel_reason`, and fulfillment status buttons once `PAID`.
- `ThermalReceiptPrintView.tsx`: `.thermal-receipt` (`58mm`/`80mm` selector) displaying boxed `CHECK ORDER ID: SGC-XXXXXXXX`, `/check-order` note, `INV-YYYYMMDD-XXXXXX`, items/options/notes, `Subtotal`, `Discount`, `Tax 11%`, `Pembulatan`, `TOTAL`, Cash Paid/Change or `QRIS PAID`, Cashier name, and WIB timestamp; triggers `window.print()`.

- [ ] **Step 4: Run Playwright `@mock` test to verify pass**

Run: `npx --prefix frontend playwright test tests/e2e/specs/cashier-pos.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/surfaces/auth/ frontend/src/surfaces/cashier/ frontend/src/App.tsx frontend/tests/e2e/
git commit -m "feat(cashier-ui): build staff login, split-pane POS workspace, cash calculator, and thermal receipt"
```

---

### Task 6: Admin Back-Office Surfaces (`/admin/*` + Email-OTP Staff Onboarding) (`US-07`)

**Files:**
- Create: `frontend/src/surfaces/admin/AdminDashboardPage.tsx`
- Create: `frontend/src/surfaces/admin/AdminProductsPage.tsx`, `ProductFormModal.tsx`, `AuditDrawer.tsx`
- Create: `frontend/src/surfaces/admin/AdminCouponsPage.tsx`
- Create: `frontend/src/surfaces/admin/AdminOrdersPage.tsx`
- Create: `frontend/src/surfaces/admin/AdminSalesPage.tsx`
- Create: `frontend/src/surfaces/admin/AdminTablesPage.tsx`
- Create: `frontend/src/surfaces/admin/AdminStaffPage.tsx`, `StaffOnboardingModal.tsx`
- Modify: `frontend/src/App.tsx`
- Create: `frontend/tests/e2e/poms/AdminPages.pom.ts`
- Test: `frontend/tests/e2e/specs/admin-backoffice.spec.ts`

**Interfaces:**
- Consumes: `AdminShell`, `apiFetch`, `formatIdr`, `formatWibDateTime`, `validatePasswordStrength`, `Modal`, `Drawer`, `StatusPill`, `Skeleton`, `recharts`, `qrcode.react`
- Produces:
  - `AdminPages.pom.ts`: POM helpers for Dashboard KPIs + `Rounding Nominal` category check, Product CRUD + Audit drawer, Coupon CRUD, Orders filter + Audit Timeline, Sales `TODAY`/`WEEKLY`/`MONTHLY` + PDF Export + Export History, Tables QR value assertion (`<BASE_URL>/menu`), Staff Create + Password complexity check + 6-digit OTP modal + Deactivation

- [ ] **Step 1: Write failing Playwright `@mock` spec covering Admin Journeys 5, 6, and 7**

Create `frontend/tests/e2e/specs/admin-backoffice.spec.ts` (`@mock`):
- Journey 5: Logs in as `ADMIN` → `/admin/dashboard` asserts 4 KPI cards (`Total Revenue`, standalone `Rounding Nominal`, `Total Products`, `All-Time Completed Orders`), asserts `Rounding Nominal` appears both standalone AND as a row in `Revenue by Category` whose sum reconciles with `Total Revenue`. Visits `/admin/products`, creates product + opens `Product Audit History` drawer. Visits `/admin/orders`, filters by status/search, opens `Order Audit Timeline` drawer showing Cashier edit diff.
- Journey 6: Visits `/admin/sales`, switches `Today` / `Weekly` / `Monthly`, asserts standalone `Rounding Nominal` and `Rounding Nominal` category row inside `Total Revenue`, clicks `Export PDF Report`, asserts new row appears in `PDF Export History`.
- Journey 7: Visits `/admin/tables`, asserts Universal Cafe QR preview encodes `<origin>/menu` (not `/` and no `?table=`). Visits `/admin/staff`, opens `Add Staff`, enters weak password `"password123"` → live checklist blocks submit; enters mismatched `retype_password` → inline mismatch error; enters valid `StarsGlu#2026` + matching retype → Step 2 `6-digit` OTP modal opens with `10:00` countdown & `60s` resend timer → enters `123456` → staff becomes `ACTIVE`; tests self-deactivation warning/guard and `CASHIER` blocked from `/admin/dashboard`.

- [ ] **Step 2: Run Playwright test to verify it fails**

Run: `npx --prefix frontend playwright test tests/e2e/specs/admin-backoffice.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement all 7 Admin pages and supporting modals/drawers**

- `AdminDashboardPage.tsx`: Timeframe selector (`7d | 30d | 12m`), 4-card KPI strip (`Rounding Nominal` highlighted with `--gradient-brand-card` or cyan strip), Recharts `ResponsiveContainer` bar chart (Storm Green `#0F282F` + `#007A7C`, fixed `300px` skeleton), `Revenue by Category` table explicitly listing `Rounding Nominal` row, `Top 5 Product Sales`, `Recent 10 Orders`. Zero V2 widgets (`Upgrade to Premium`, `Marketplace Sync`, `Payment Gateways`, `Dark Mode`).
- `AdminProductsPage.tsx` + `ProductFormModal.tsx` + `AuditDrawer.tsx`: Category/Product/Option Group CRUD, image upload (`JPG/PNG/WebP`, client-side `<= 2MB` guard + `POST /api/v1/admin/products/:id/image`), soft-archive, stock toggle, `480px` slide-over `AuditDrawer` rendering chronological `Before → After` JSON diff cards + actor + WIB timestamp.
- `AdminCouponsPage.tsx`: CRUD + live `used_count / max_uses` quota meter + active toggle.
- `AdminOrdersPage.tsx`: Multi-filter bar (`order_status`, `payment_status`, `payment_method`, `table_code`, WIB `date_from`/`date_to`, `search`), paginated table (`52px` rows), slide-over frozen invoice + chronological `Order Action Audit History` (incl. `SYSTEM` 30m auto-cancel).
- `AdminSalesPage.tsx`: `TODAY | WEEKLY | MONTHLY` WIB tabs, payment method & coupon filters, standalone `Rounding Nominal` KPI + `Rounding Nominal` row inside Revenue Category Breakdown reconciling to `Total Revenue`, `Export PDF Report` (`POST /api/v1/admin/sales/export-pdf` downloading Blob), and `PDF Export History` table.
- `AdminTablesPage.tsx`: Table registry CRUD (`T01`–`T20`), active toggles, and printable Universal Cafe QR card using `QRCodeSVG` encoding `${window.location.origin}/menu`.
- `AdminStaffPage.tsx` + `StaffOnboardingModal.tsx`: Staff table with status/role badges, `Reset Password` modal (enforcing live 5-rule complexity + `retype_password` via `POST /api/v1/admin/staff/:id/reset-password`), `Deactivate` (disabled on self with tooltip), Step 1 form (`email`, `phone_number`, `username`, `role`, `password` with live 5-rule checklist, `retype_password`), Step 2 `6-digit` segmented OTP input with `10:00` countdown & `60s` resend cooldown (`POST /api/v1/admin/staff/:id/verify-otp` & `/resend-otp`).

- [ ] **Step 4: Run Playwright `@mock` test to verify pass**

Run: `npx --prefix frontend playwright test tests/e2e/specs/admin-backoffice.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/surfaces/admin/ frontend/src/App.tsx frontend/tests/e2e/
git commit -m "feat(admin-ui): build dashboard, products, coupons, orders, sales PDF, tables QR, and OTP staff UI"
```

---

### Task 7: Stage 1 Verification Gate — Full `@mock` Suite, `axe-core` WCAG 2.1 AA & LCP/CLS Audit (`US-07` Gate)

**Files:**
- Create: `frontend/tests/e2e/specs/a11y-and-vitals.spec.ts`

**Interfaces:**
- Consumes: All 3 frontend surfaces running with `VITE_USE_MOCKS=true`, `@axe-core/playwright` (`AxeBuilder`)
- Produces: Automated `@mock @a11y` gate verifying WCAG 2.1 AA (`0` critical/serious) and Web Vitals (`LCP < 2000ms`, `CLS < 0.05`)

- [x] **Step 1: Write `a11y-and-vitals.spec.ts`**

Create `frontend/tests/e2e/specs/a11y-and-vitals.spec.ts` tagged `@mock @a11y`:
1. Injects `PerformanceObserver` init script measuring `largest-contentful-paint` and `layout-shift` (`hadRecentInput === false`).
2. Scans public routes (`/`, `/menu`, `/checkout`, `/check-order`, `/login`) at `390×844` and `1440×900`, logs in as `CASHIER` to scan `/cashier/orders` (`1280×800`, `1440×900`), logs in as `ADMIN` to scan `/admin/dashboard`, `/admin/products`, `/admin/coupons`, `/admin/orders`, `/admin/sales`, `/admin/tables`, `/admin/staff` (`1440×900`).
3. Asserts `axeResults.violations.filter(v => ['critical', 'serious'].includes(v.impact ?? ''))` has length `0` on every route, `LCP < 2000`, and `CLS < 0.05`.
4. Verifies `Escape` closes drawers/modals and `:focus-visible` outline is present.

- [x] **Step 2: Run full Stage 1 gate (typecheck + lint + build + `@mock` + `@a11y`)**

Run: `npm --prefix frontend run typecheck && npm --prefix frontend run lint && npm --prefix frontend run build && npx --prefix frontend playwright test --grep "@mock"`
Expected: PASS (`0` critical/serious axe violations, `LCP < 2000ms`, `CLS < 0.05`, all `@mock` journeys green). Fix any contrast/aria/CLS findings inline before advancing.

- [x] **Step 3: Commit Stage 1 completion**

```bash
git add frontend/tests/e2e/specs/a11y-and-vitals.spec.ts frontend/src/
git commit -m "test(stage1): add WCAG 2.1 AA axe-core and LCP/CLS vitals gate across all 3 surfaces"
```

---

## Stage 2 — PostgreSQL Migrations, Fastify TDD Backend, MinIO, Mailpit, Worker & Live Integration (`US-08`–`US-14`)

### Task 8: PostgreSQL Schema Migration (`001_init.sql`), Runner & Deterministic Seed (`US-08`)

**Files:**
- Create: `backend/migrations/001_init.sql`
- Create: `backend/src/infra/db.ts`
- Create: `backend/src/infra/migrate.ts`
- Create: `backend/src/infra/seed.ts`
- Modify: `backend/package.json` (add `"migrate"`, `"seed"` scripts; install `argon2`)
- Test: `backend/src/infra/migrate.test.ts`

**Interfaces:**
- Consumes: `DATABASE_URL` from `.env` / `devops/compose.local.yaml`
- Produces:
  - `backend/src/infra/db.ts`: `createPgPool(connectionString?: string): Pool`, `withTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T>`
  - `backend/src/infra/migrate.ts`: `runMigrations(pool: Pool, migrationsDir?: string): Promise<string[]>` (tracks applied filenames in `schema_migrations`)
  - `backend/src/infra/seed.ts`: `seedDatabase(pool: Pool): Promise<void>` (idempotent `ON CONFLICT DO NOTHING` seeding `T01`–`T20` + `COUNTER`, active `ADMIN` `admin` / `StarsGluAdmin#2026`, active `CASHIER` `cashier` / `StarsGluCashier#2026`, categories `Coffee`/`Non-Coffee`/`Pastries`, sample products + option groups/options, sample coupons `STARS20` & `FLASH10`)

- [x] **Step 1: Install `argon2` and write failing migration & constraint test**

Run: `npm --prefix backend install argon2`
Create `backend/src/infra/migrate.test.ts` (runs against `DATABASE_URL` from `compose.local.yaml`):
1. Runs `runMigrations(pool)` twice (verifying idempotency) and asserts all 13 tables exist in `information_schema.tables`: `staff_users`, `cafe_tables`, `categories`, `products`, `product_option_groups`, `product_options`, `coupons`, `orders`, `order_items`, `invoices`, `order_audit_logs`, `product_audit_logs`, `sales_report_export_logs`.
2. Asserts `products.price_idr < 1000`, `coupons.used_count < 0`, and `order_items.quantity = 21` are rejected by PostgreSQL `CHECK` constraints.
3. Runs `seedDatabase(pool)` twice and asserts `cafe_tables` has `21` rows (`T01`–`T20` + `COUNTER`) and both `admin` and `cashier` exist with `status = 'ACTIVE'` and Argon2id hashes (`$argon2id$`).

- [x] **Step 2: Boot local compose stack and run test to verify it fails**

Run: `docker compose -f devops/compose.local.yaml up -d && npm --prefix backend test -- src/infra/migrate.test.ts`
Expected: FAIL (`Cannot find module './migrate.js'`)

- [x] **Step 3: Implement `001_init.sql`, `db.ts`, `migrate.ts`, and `seed.ts`**

- `backend/migrations/001_init.sql`:
  - `CREATE EXTENSION IF NOT EXISTS pgcrypto;`
  - ENUM types: `staff_role`, `staff_status`, `option_selection_type`, `coupon_discount_type`, `order_source`, `order_status`, `payment_status`, `payment_method`, `audit_actor_type`, `sales_period`.
  - All 13 tables matching `docs/Architecture.md §2.1–§2.2` with `UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `TIMESTAMPTZ`, `INTEGER` currency `CHECK (>= 0)` (`products.price_idr CHECK (>= 1000)`), `order_items.quantity CHECK (quantity BETWEEN 1 AND 20)`.
  - Indexes from `docs/Architecture.md §2.3`: `idx_orders_status_expires`, `idx_invoices_issued_at`, `idx_orders_receipt_lookup`, plus FK indexes on `order_audit_logs(order_id, created_at)`, `product_audit_logs(product_id, created_at)`, `orders(created_at DESC)`.
- `db.ts`, `migrate.ts`, `seed.ts`: Clean ESM TypeScript modules with CLI entry guards so `npm --prefix backend run migrate` and `npm --prefix backend run seed` run standalone.

- [x] **Step 4: Run migration test to verify pass**

Run: `npm --prefix backend test -- src/infra/migrate.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add backend/migrations/001_init.sql backend/src/infra/ backend/package.json backend/package-lock.json
git commit -m "feat(db): add 001_init.sql 13-table PostgreSQL schema, migration runner, and seed script"
```

---

### Task 9: Backend Infrastructure, Auth, Two-Role RBAC & Real Email-OTP Staff Module (`US-09`)

**Files:**
- Modify: `backend/package.json`, `backend/tsconfig.json`
- Create: `backend/src/infra/errors.ts`, `backend/src/infra/redis.ts`, `backend/src/infra/mailer.ts`, `backend/src/infra/minio.ts`
- Create: `backend/src/modules/auth/auth.guard.ts`, `auth.service.ts`, `auth.routes.ts`, `staff.service.ts`, `staff.routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/src/modules/auth/auth.test.ts`

**Interfaces:**
- Consumes: `db.ts`, `@starsglu/contracts` (`StaffRole`, `StaffUserDto`, `validatePasswordStrength`, `PHONE_ID_REGEX`, `USERNAME_REGEX`)
- Produces:
  - `errors.ts`: `AppError(statusCode: number, code: string, message: string, details?: Record<string, unknown>)`, `registerErrorHandler(app: FastifyInstance)`
  - `redis.ts`: `createRedisClients(url?: string): { client: Redis; subscriber: Redis; close(): Promise<void> }`
  - `mailer.ts`: `Mailer { sendStaffOtpEmail(to: string, username: string, otp: string): Promise<void> }`, `createSmtpMailer()` (uses `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM`)
  - `minio.ts`: `ObjectStorage { uploadProductImage(buffer: Buffer, mime: string, ext: string): Promise<{ key: string; url: string }> }`, `validateImageMagicBytes(buffer: Buffer): { mime: 'image/jpeg' | 'image/png' | 'image/webp'; ext: 'jpg' | 'png' | 'webp' } | null`
  - `auth.guard.ts`: `requireStaffRole(roles: StaffRole[])` Fastify `preHandler` attaching `request.staffUser` (`401 UNAUTHENTICATED`, `403 FORBIDDEN`)
  - Routes: `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`, `GET/POST /api/v1/admin/staff`, `POST /api/v1/admin/staff/:id/verify-otp`, `POST /api/v1/admin/staff/:id/resend-otp`, `POST /api/v1/admin/staff/:id/reset-password`, `PATCH /api/v1/admin/staff/:id/status`

- [x] **Step 1: Install backend dependencies & write failing Auth + Email-OTP TDD tests**

Run: `npm --prefix backend install @fastify/cookie @fastify/cors @fastify/multipart zod @aws-sdk/client-s3 nodemailer pdfkit prom-client` and `npm --prefix backend install -D @types/nodemailer @types/pdfkit` (linking `@starsglu/contracts` from Task 1).

Create `backend/src/modules/auth/auth.test.ts`:
1. `POST /api/v1/admin/staff` with weak password `"password123"` → `400 WEAK_PASSWORD` (zero SMTP call).
2. `POST /api/v1/admin/staff` with mismatched `retype_password` → `400 PASSWORD_MISMATCH`.
3. `POST /api/v1/admin/staff` with valid fields → `201` with `status: 'PENDING_EMAIL_VERIFICATION'`, hashed OTP stored in Redis `staff:otp:<userId>` (not plaintext), SMTP receives 6-digit OTP; `POST /api/v1/auth/login` before OTP returns `403 EMAIL_NOT_VERIFIED`.
4. `POST /api/v1/admin/staff/:id/verify-otp` rejects wrong OTP (increments `staff:otp:attempts:<userId>`, locks after 5 attempts) and activates user on correct OTP (`status: 'ACTIVE'`); resend enforces `60s` cooldown (`429 OTP_RESEND_COOLDOWN`).
5. Logged-in `CASHIER` calling `GET /api/v1/admin/staff` returns `403 FORBIDDEN`.
6. `PATCH /api/v1/admin/staff/:id/status` deactivating a logged-in Cashier deletes all Redis sessions so Cashier's next `GET /api/v1/auth/me` returns `401`; Admin deactivating self returns `409 CANNOT_SELF_DEACTIVATE`; `POST /api/v1/admin/staff/:id/reset-password` enforces password complexity + `retype_password` match, updates Argon2id hash, and revokes existing sessions.

- [x] **Step 2: Run test to verify it fails**

Run: `npm --prefix backend test -- src/modules/auth/auth.test.ts`
Expected: FAIL

- [x] **Step 3: Implement `infra/*` and `modules/auth/*`**

- Session storage in Redis: `staff:session:<sessionId>` (`EX 43200`, refreshed on every authenticated request) + user session index set `staff:user-sessions:<userId>` so deactivation revokes all sessions in `O(sessions)`. Cookie `starsglu_staff_sid` (`httpOnly: true`, `sameSite: 'lax'`, `secure: process.env.NODE_ENV === 'production'`).
- OTP hash: `crypto.createHash('sha256').update(otp + otpPepper).digest('hex')` compared with `crypto.timingSafeEqual`.
- `validateImageMagicBytes`: checks JPEG (`FF D8 FF`), PNG (`89 50 4E 47 0D 0A 1A 0A`), WebP (`RIFF....WEBP`) headers; rejects SVG/HTML/anything else.

- [x] **Step 4: Run Auth TDD tests to verify pass**

Run: `npm --prefix backend test -- src/modules/auth/auth.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add backend/src/infra/ backend/src/modules/auth/ backend/src/app.ts backend/package.json backend/package-lock.json backend/tsconfig.json
git commit -m "feat(auth): implement Argon2id Redis sessions, two-role RBAC, and SMTP Email-OTP staff onboarding"
```

---

### Task 10: Catalog CRUD, Tables Registry, MinIO Image Upload (`<= 2MB`) & Product Audit History (`US-10`)

**Files:**
- Create: `backend/src/modules/catalog/catalog.service.ts`, `catalog.routes.ts`
- Create: `backend/src/modules/tables/tables.routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/src/modules/catalog/catalog.test.ts`

**Interfaces:**
- Consumes: `db.ts`, `minio.ts`, `auth.guard.ts`, `errors.ts`
- Produces:
  - Public: `GET /api/v1/menu` (issues/refreshes `guest_session_id` `httpOnly; SameSite=Lax` cookie + `2h` Redis sliding key `guest:session:<id>`, supports `?q=&category=&inStock=&tag=&sort=`)
  - Cashier/Admin: `PATCH /api/v1/cashier/products/:productId/availability`
  - Admin only: `GET/POST/PUT/DELETE /api/v1/admin/products` (+ categories), `POST /api/v1/admin/products/:id/image`, `GET /api/v1/admin/products/:id/audit`, `GET/POST/PATCH /api/v1/admin/tables`

- [x] **Step 1: Write failing Catalog, MinIO Upload & Product Audit TDD tests**

Create `backend/src/modules/catalog/catalog.test.ts`:
1. `GET /api/v1/menu` issues `guest_session_id` cookie and filters by `q`, `category`, `inStock=true`, `tag=Iced`, `sort=price_asc`.
2. `POST /api/v1/admin/products` creates product + option groups/options and writes `PRODUCT_CREATED` in `product_audit_logs`; `DELETE` soft-archives (`archived_at IS NOT NULL`, hidden from `/api/v1/menu`) and writes `PRODUCT_ARCHIVED`.
3. `POST /api/v1/admin/products/:id/image` accepts valid `<= 2MB` PNG/JPEG/WebP, uploads to MinIO with UUID key (zero local disk writes), updates `products.image_key`/`image_url`, and writes `PRODUCT_IMAGE_UPDATED`; rejects `> 2MB` or `.svg` payload with `400 INVALID_IMAGE_FILE`.
4. `PATCH /api/v1/cashier/products/:productId/availability` by `CASHIER` toggles `is_available` and records `PRODUCT_AVAILABILITY_TOGGLED` with `actor_role = 'CASHIER'` and before/after JSON snapshots.
5. `GET /api/v1/admin/tables` returns `T01`–`T20` and `universal_qr_url` ending in `/menu`.

- [x] **Step 2: Run test to verify it fails**

Run: `npm --prefix backend test -- src/modules/catalog/catalog.test.ts`
Expected: FAIL

- [x] **Step 3: Implement `catalog.service.ts`, `catalog.routes.ts`, and `tables.routes.ts`**

- Wrap every product/option/image/availability mutation with an atomic `INSERT INTO product_audit_logs` inside `withTransaction`.
- Configure `@fastify/multipart` with `limits: { fileSize: 2 * 1024 * 1024, files: 1 }`; validate magic bytes via `validateImageMagicBytes` before streaming to MinIO/S3.

- [x] **Step 4: Run Catalog tests to verify pass**

Run: `npm --prefix backend test -- src/modules/catalog/catalog.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add backend/src/modules/catalog/ backend/src/modules/tables/ backend/src/app.ts
git commit -m "feat(catalog): add menu search/filter, MinIO image uploads, product audit logs, and tables QR API"
```

---

### Task 11: Coupons, Customer Ordering, Stock Check, `/check-order` & 30-Min Auto-Cancel Worker (`US-11`)

**Files:**
- Create: `backend/src/modules/coupons/coupons.service.ts`, `coupons.routes.ts`
- Create: `backend/src/modules/orders/identifiers.ts`, `orderEvents.ts`, `orders.service.ts`, `customerOrders.routes.ts`
- Create: `backend/src/workers/unpaidAutoCancel.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/src/modules/orders/customerOrders.test.ts`

**Interfaces:**
- Consumes: `db.ts`, `redis.ts`, `shared/contracts/pricing.ts`, `shared/contracts/validation.ts`
- Produces:
  - `identifiers.ts`: `generateSlipCode(): string` (`SLIP-XXXX`), `generateReceiptLookupCode(): string` (`SGC-XXXXXXXX` unambiguous 8 chars), `generateInvoiceNumber(now?: Date): string` (`INV-YYYYMMDD-XXXXXX` using `formatWibDateKey`)
  - `orderEvents.ts`: `publishOrderEvent(redis: Redis, event: SseOrderEvent): Promise<void>`, `ORDERS_EVENTS_CHANNEL = 'orders:events'`
  - `coupons.service.ts`: `consumeCouponQuota(client: PoolClient, couponId: string): Promise<void>` (`409 COUPON_QUOTA_EXHAUSTED`), `restoreCouponQuota(client: PoolClient, couponId: string): Promise<void>` (`GREATEST(0, used_count - 1)`)
  - `unpaidAutoCancel.ts`: `runUnpaidAutoCancelOnce(pool: Pool, redis: Redis, podId: string): Promise<number>`, `startUnpaidAutoCancelWorker(pool: Pool, redis: Redis, podId: string, intervalMs?: number): { stop(): void }`
  - Routes: `GET /api/v1/coupons/active`, `GET/POST/PUT/PATCH /api/v1/admin/coupons`, `POST /api/v1/cart/validate-stock`, `POST /api/v1/orders`, `GET /api/v1/orders/lookup/:receiptCode`

- [x] **Step 1: Write failing Customer Ordering, Coupon Concurrency, Rate Limit & Auto-Cancel TDD tests**

Create `backend/src/modules/orders/customerOrders.test.ts`:
1. `POST /api/v1/cart/validate-stock` returns `200 { valid: true }` when available, and `409 ITEM_SOLD_OUT` listing `unavailable_items[]` when a product or option has `is_available = false`.
2. `POST /api/v1/orders` recomputes integer IDR prices + post-discount `11%` tax from PostgreSQL, returns `201` with UUID v4 `id`, `order_status: 'WAITING_PAYMENT'`, `slip_code`, `receipt_lookup_code: null`, `expires_at = created_at + 30m`, and honors `Idempotency-Key` retries without duplicating orders.
3. **Concurrency:** Two simultaneous `POST /api/v1/orders` using `FLASH10` (`max_uses = 1, used_count = 0`) yield exactly one `201` and one `409 COUPON_QUOTA_EXHAUSTED`.
4. **Anti-abuse:** Submitting a 3rd active `WAITING_PAYMENT` order from the same IP/`guest_session_id` returns `429 TOO_MANY_ACTIVE_UNPAID_ORDERS`.
5. `/check-order`: `GET /api/v1/orders/lookup/:receiptCode` returns uniform `404 ORDER_NOT_FOUND` for unknown/unpaid/cancelled codes, and `429` on the 16th failed lookup within 10 minutes from the same IP.
6. **30-Min Auto-Cancel Worker & Multi-Replica Lock (Review Focus #5):** Backdating an unpaid order's `expires_at` past `NOW()` and invoking `Promise.all([runUnpaidAutoCancelOnce(pool, redis, 'pod-a'), runUnpaidAutoCancelOnce(pool, redis, 'pod-b')])` cancels the order once (`CANCELLED`, `AUTO_CANCELLED_UNPAID_30M`), restores coupon `used_count` exactly once (never `< 0`), writes 1 `SYSTEM` row in `order_audit_logs`, and publishes `ORDER_AUTO_CANCELLED`.

- [x] **Step 2: Run test to verify it fails**

Run: `npm --prefix backend test -- src/modules/orders/customerOrders.test.ts`
Expected: FAIL

- [x] **Step 3: Implement Coupons, Customer Ordering, Identifiers, Event Publisher, and Auto-Cancel Worker**

- `identifiers.ts`: Uses `crypto.randomBytes` with rejection sampling over alphabet `'23456789ABCDEFGHJKLMNPQRSTUVWXYZ'`.
- `orders.service.ts`: Authoritatively fetches products & options from PostgreSQL, enforces `is_available`, enforces active `WAITING_PAYMENT` count `< 2` per IP/guest session, atomically runs `UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 AND (max_uses IS NULL OR used_count < max_uses)`, inserts `orders` + `order_items` + `order_audit_logs` (`ORDER_CREATED`) in one transaction, then publishes `ORDER_CREATED` to Redis `orders:events`.
- `unpaidAutoCancel.ts`: Acquires `SET lock:unpaid-auto-cancel <podId> NX EX 25`; if not acquired returns `0`; selects expired `WAITING_PAYMENT` rows `FOR UPDATE SKIP LOCKED`, updates status, restores coupon quotas, inserts `SYSTEM` audit logs, publishes `ORDER_AUTO_CANCELLED`.

- [x] **Step 4: Run Customer Ordering tests to verify pass**

Run: `npm --prefix backend test -- src/modules/orders/customerOrders.test.ts`
Expected: PASS (`7/7` in `customerOrders.test.ts`, `24/24` total across `backend/`)

- [x] **Step 5: Commit**

```bash
git add backend/src/modules/coupons/ backend/src/modules/orders/ backend/src/workers/unpaidAutoCancel.ts backend/src/app.ts
git commit -m "feat(orders): add coupons, stock check, customer ordering, /check-order, and 30m auto-cancel worker"
```

---

### Task 12: Cashier SSE Stream, Live Unpaid Edit, Availability Guard, `Dibuletin` Rounding & Immutable Invoicing (`US-12`)

**Files:**
- Create: `backend/src/modules/orders/cashierOrders.service.ts`, `cashierOrders.routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/src/modules/orders/cashierOrders.test.ts`

**Interfaces:**
- Consumes: `db.ts`, `redis.ts`, `auth.guard.ts`, `coupons.service.ts`, `identifiers.ts`, `orderEvents.ts`, `@starsglu/contracts` (`calculateOrderTotals`, `calculateCashChangeDenominations`)
- Produces:
  - Routes (`CASHIER` & `ADMIN`):
    - `GET /api/v1/cashier/orders`
    - `GET /api/v1/cashier/orders/stream` (SSE with `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`, `20s` heartbeat comment, Redis Pub/Sub `orders:events` fan-out)
    - `POST /api/v1/cashier/orders/walk-in`
    - `PUT /api/v1/cashier/orders/:orderId/items`
    - `POST /api/v1/cashier/orders/:orderId/verify-payment`
    - `PATCH /api/v1/cashier/orders/:orderId/status`

- [x] **Step 1: Write failing Cashier POS & Concurrency TDD tests**

Create `backend/src/modules/orders/cashierOrders.test.ts`:
1. **Unpaid Edit & Coupon Detachment (Review Focus #3):** `PUT /items` with `[]` returns `400 EMPTY_ORDER_ITEMS`. Editing an unpaid order with `STARS20` (min `50.000`) down to `Rp 32.000` detaches `STARS20`, restores `coupons.used_count - 1`, recalculates `11%` tax (`3520`), returns `coupon_detached_reason`, and writes `ORDER_EDITED_BY_CASHIER` with exact `before_snapshot_json` & `after_snapshot_json`. Calling `PUT /items` on a `PAID` order returns `409 ORDER_IMMUTABLE`.
2. **Pay-First Guard:** `PATCH /status` from `WAITING_PAYMENT` → `IN_PROGRESS` returns `409 PAYMENT_REQUIRED`; `WAITING_PAYMENT` → `CANCELLED` without `cancel_reason` returns `400`, and with `cancel_reason` restores coupon quota.
3. **Verify Payment, `Dibuletin`, Denomination Breakdown & WIB Date Stamp (Review Focus #1 & #4):**
   - `availability_confirmed: false` → `400 AVAILABILITY_CONFIRMATION_REQUIRED`.
   - `CASH` with `cash_received_idr < final_total_idr` → `400 INSUFFICIENT_CASH`.
   - `pre_rounding_total_idr = 68534`, `CASH`, `apply_cash_rounding: true`, `cash_received_idr: 100000` → `rounding_adjustment_idr: 466`, `final_total_idr: 69000`, `cash_change_idr: 31000`, `denominations: [{20000,1},{10000,1},{1000,1}]`, generates `SGC-XXXXXXXX` and WIB `INV-YYYYMMDD-XXXXXX`, creates immutable `invoices` row, and makes `GET /api/v1/orders/lookup/:SGC` return `200`.
   - `QR` with `apply_cash_rounding: true` forces `rounding_adjustment_idr: 0`.
   - Exact `Rp 500` multiple (`55500`) with `apply_cash_rounding: true` produces `rounding_adjustment_idr: 0`.
4. **Concurrency:** Two simultaneous `POST /verify-payment` on the same order yield exactly one `200` and one `409 ALREADY_PAID`.
5. **Fulfillment & SSE:** `PAID → IN_PROGRESS → READY → COMPLETED` succeeds and emits SSE events on `/api/v1/cashier/orders/stream`.

- [x] **Step 2: Run test to verify it fails**

Run: `npm --prefix backend test -- src/modules/orders/cashierOrders.test.ts`
Expected: FAIL

- [x] **Step 3: Implement `cashierOrders.service.ts` and `cashierOrders.routes.ts`**

- Every mutation acquires `SELECT ... FROM orders WHERE id = $1 FOR UPDATE`.
- `verifyPayment` checks `order_status === 'WAITING_PAYMENT'` (else `409 ALREADY_PAID` / `409 ORDER_NOT_PAYABLE`), computes `calculateOrderTotals`, generates unique `SGC-XXXXXXXX` and `INV-YYYYMMDD-XXXXXX` (retry on rare unique constraint collision), updates `orders`, inserts `invoices` with frozen `items_snapshot_json`, inserts `order_audit_logs` (`PAYMENT_VERIFIED`), and publishes `ORDER_PAID` over Redis Pub/Sub.
- `GET /api/v1/cashier/orders/stream` subscribes to `orders:events` via shared Redis subscriber event emitter, tracks active count for Prometheus, sends `: heartbeat\n\n` every `20s`, and cleans up listeners on `request.raw.on('close')`.

- [x] **Step 4: Run Cashier POS tests to verify pass**

Run: `npm --prefix backend test -- src/modules/orders/cashierOrders.test.ts`
Expected: PASS (`6/6` in `cashierOrders.test.ts`, `30/30` total across `backend/`)

- [x] **Step 5: Commit**

```bash
git add backend/src/modules/orders/cashierOrders.service.ts backend/src/modules/orders/cashierOrders.routes.ts backend/src/modules/orders/cashierOrders.test.ts backend/src/app.ts
git commit -m "feat(cashier-api): add SSE stream, unpaid edit with coupon revalidation, Dibuletin, and immutable invoicing"
```

---

### Task 13: Admin Dashboard, All-Orders Audit Timeline & Sales PDF Export + Export History (`US-13`)

**Files:**
- Create: `backend/src/modules/orders/adminOrders.routes.ts`
- Create: `backend/src/modules/sales/sales.service.ts`, `salesPdf.ts`, `sales.routes.ts`
- Modify: `backend/src/app.ts`, `backend/src/server.ts` (start/stop 30m auto-cancel worker cleanly on `SIGTERM`)
- Test: `backend/src/modules/sales/sales.test.ts`

**Interfaces:**
- Consumes: `db.ts`, `auth.guard.ts`, `pdfkit`, `shared/contracts/pricing.ts`
- Produces:
  - Routes (`ADMIN` strictly; `CASHIER` → `403`):
    - `GET /api/v1/admin/orders` & `GET /api/v1/admin/orders/:id/audit`
    - `GET /api/v1/admin/dashboard?range=7d|30d|12m`
    - `GET /api/v1/admin/sales?period=TODAY|WEEKLY|MONTHLY&reference_date=&payment_method=&coupon_code=`
    - `POST /api/v1/admin/sales/export-pdf` (returns `application/pdf` buffer + inserts `sales_report_export_logs`)
    - `GET /api/v1/admin/sales/export-history`

- [x] **Step 1: Write failing Dashboard, WIB Sales Reconciliation & PDF Export TDD tests**

Create `backend/src/modules/sales/sales.test.ts`:
1. **PRD FR-14 Reconciliation & WIB Midnight Boundary (Review Focus #1):** Inserts 1 `QR` invoice (`net: 30000`, `tax: 3300`, `rounding: 0`, `total: 33300`) and 1 `CASH` invoice (`net: 61742`, `tax: 6792`, `rounding: 466`, `total: 69000`) with `issued_at = '2026-12-06T17:30:00Z'` (`2026-12-07 00:30 WIB`). Queries `GET /api/v1/admin/sales?period=TODAY&reference_date=2026-12-07` and asserts:
   - `total_rounding_nominal_idr === 466`
   - `total_revenue_idr === 102300` (`net_product_sales_idr + total_tax_11_idr + total_rounding_nominal_idr`)
   - `revenue_by_category` contains a dedicated `{ category_name: 'Rounding Nominal', amount_idr: 466 }` entry.
2. `GET /api/v1/admin/dashboard?range=30d` returns standalone `total_rounding_nominal_idr`, `revenue_by_category` containing `Rounding Nominal`, `total_products`, `all_time_completed_orders`, `top_products`, and `recent_orders`.
3. `POST /api/v1/admin/sales/export-pdf` returns `200`, `content-type: application/pdf`, binary starting with `%PDF-`, and `GET /api/v1/admin/sales/export-history` immediately contains the new export log with exact `total_revenue_idr` and `total_rounding_nominal_idr`.
4. `GET /api/v1/admin/orders/:id/audit` returns chronological order timeline including Cashier diffs and `SYSTEM` auto-cancel events.
5. `CASHIER` calling any `/api/v1/admin/sales*` or `/api/v1/admin/dashboard` endpoint receives `403 FORBIDDEN`.

- [x] **Step 2: Run test to verify it fails**

Run: `npm --prefix backend test -- src/modules/sales/sales.test.ts`
Expected: FAIL

- [x] **Step 3: Implement `sales.service.ts`, `salesPdf.ts`, `sales.routes.ts`, `adminOrders.routes.ts`, and wire worker in `server.ts`**

- Compute WIB period bounds using SQL `AT TIME ZONE 'Asia/Jakarta'` (`date_trunc('day'|'week'|'month', ...)`).
- Category aggregation extracts `items_snapshot_json` line net shares per `category_name_snapshot`, appends `Tax 11%` (or net + tax metadata per spec) and appends `{ category_name: 'Rounding Nominal', amount_idr: total_rounding_nominal_idr }` so Dashboard, Sales, and PDF reports reconcile 100% identically to `SUM(invoices.final_total_idr)`.
- `salesPdf.ts` renders clean monochrome/brand PDF via `pdfkit` (`STARSGLU CAFE SALES REPORT`, period & WIB timestamp, KPI summary, Revenue Category table incl. `Rounding Nominal`, Payment Split `QR` vs `Cash`, and invoice table).
- `server.ts` starts `startUnpaidAutoCancelWorker` after `app.listen` and calls `worker.stop()` inside `shutdown()` before `app.close()`.

- [x] **Step 4: Run full backend test suite to verify pass**

Run: `npm --prefix backend run typecheck && npm --prefix backend run lint && npm --prefix backend test`
Expected: PASS (`35/35` backend integration tests across 7 files + `12/12` shared unit tests + `0` typecheck/lint/build errors across `shared/`, `backend/`, `frontend/`)

- [x] **Step 5: Commit**

```bash
git add backend/src/modules/sales/ backend/src/modules/orders/adminOrders.routes.ts backend/src/app.ts backend/src/server.ts
git commit -m "feat(admin-api): add WIB dashboard, sales rounding category, PDF export audit, and order audit routes"
```

---

### Task 14: Stage 2 Local Live Integration (`USE_MOCKS=false`), Concurrency Tests & Architecture/Debt Audits (`US-14`)

**Files:**
- Create: `frontend/tests/e2e/helpers/mailpit.ts`
- Create: `frontend/tests/e2e/specs/live-journeys.spec.ts`
- Create: `frontend/tests/e2e/specs/live-concurrency.spec.ts`
- Modify: `Makefile` (add `migrate`, `seed`, `e2e-mock`, `e2e-live` targets)

**Interfaces:**
- Consumes: Live `devops/compose.local.yaml` (PG, Redis, MinIO, Mailpit), running backend (`:3000`), running frontend (`:5173` with `VITE_USE_MOCKS=false`), Playwright POMs from Tasks 3–6
- Produces:
  - `mailpit.ts`: `fetchLatestOtpForEmail(email: string, mailpitBaseUrl?: string): Promise<string>` (polls `GET http://localhost:8025/api/v1/messages`, extracts 6-digit OTP regex `\b(\d{6})\b`)
  - Full `@live` Playwright E2E verification across all 7 PRD journeys + concurrency suite

- [x] **Step 1: Implement `mailpit.ts` and write `@live` E2E & concurrency specs**

- `live-journeys.spec.ts` (`@live`): Executes all 7 core journeys end-to-end with zero mocks:
  1. `/` → `/menu` search/category/filter + product customization + reload persistence.
  2. Live Cashier `Sold Out` toggle → Customer clicks `Proceed to Payment` → `OutOfStockPromptModal` → remove sold-out item → `/checkout` with `STARS20` → `WAITING_PAYMENT` slip.
  3. Cashier SSE receives order `< 2s` → edits item → ticks availability confirmation → `Dibuletin: Yes` → manual cash `100000` → verifies denomination breakdown → verifies payment & opens thermal print preview (`SGC-XXXXXXXX`).
  4. Fresh browser context visits `/check-order` with real `SGC-XXXXXXXX`, observes Cashier advancing `PAID → IN_PROGRESS → READY → COMPLETED`.
  5. Admin Dashboard verifies standalone + categorized `Rounding Nominal`, uploads real PNG product image to MinIO (verifies HTTP `200` from MinIO URL), checks `Product Audit History` and `Order Audit Timeline`.
  6. Admin Sales exports live `application/pdf` (`> 1KB`, `%PDF-`) and verifies new `PDF Export History` row.
  7. Admin creates new `CASHIER` account, fetches real 6-digit OTP from Mailpit via `fetchLatestOtpForEmail`, verifies OTP, logs in as new Cashier (confirms `/admin/*` blocked `403`), then Admin deactivates account and confirms Cashier's active session immediately gets `401`.
- `live-concurrency.spec.ts` (`@live`): Fires 2 parallel `POST /api/v1/orders` with single-use `FLASH10` (asserts 1× `201`, 1× `409 COUPON_QUOTA_EXHAUSTED`) and 2 parallel `POST /api/v1/cashier/orders/:id/verify-payment` (asserts 1× `200`, 1× `409 ALREADY_PAID`).

- [x] **Step 2: Run migrations, seed, start live backend + frontend (`VITE_USE_MOCKS=false`), and execute `@live` suite**

Run: `docker compose -f devops/compose.local.yaml up -d --wait && npm --prefix backend run migrate && npm --prefix backend run seed`
Then with live API (`:3000`) and live Vite (`VITE_USE_MOCKS=false`, `:5173`) running:
Run: `$env:USE_MOCKS='false'; .\node_modules\.bin\playwright.cmd test --grep "@live"` (from `frontend/`)
Verified: PASS (`8/8` tests green across `desktop-chromium` and `mobile-chromium` in `26.3s` with zero mocks; `@mock` regression `38/38` tests passing; `35/35` backend integration tests + `12/12` unit tests + `0` typecheck/lint/build errors across `shared/`, `backend/`, `frontend/`).

- [x] **Step 3: Run dependency graph (`/graphify`) and technical-debt (`ponytail-debt`) audits**

- Verified `/graphify` AST across `shared/contracts`, `backend/src`, `frontend/src` (`661` nodes, `1906` edges, `directed_cycles=0`) plus file-level import check across `84` files (`file_cycles=0`, `boundary_violations=0`).
- Scanned for `shortcut:` / `ponytail:` / `TODO` / `FIXME` (`0` markers), and ran `npm audit --omit=dev --audit-level=critical` (`0` critical production vulnerabilities across `shared/`, `backend/`, `frontend/`; full `backend` audit reports `vitest`/`tinypool` devDependency only).

- [x] **Step 4: Commit Stage 2 completion**

```bash
git add frontend/tests/e2e/ Makefile docs/PLAN.md docs/stories.md frontend/vite.config.ts frontend/src/ backend/src/modules/tables/tables.routes.ts
git commit -m "test(stage2): pass live @live Playwright suite, concurrency checks, and architecture audit"
```

---

## Stage 3 & Stage 4 — Hardened Containers, CI `/playwright-ci`, Kubernetes/Helm/OpenTofu/Argo CD & SRE Cutover (`US-15`–`US-17`)

### Task 15: Non-Root Dockerfiles, Nginx Config, Production Smoke (`Task 1`) & CI Pipeline (`Task 2`) (`US-15`)

**Files:**
- Create (Task 1): `.dockerignore`, `devops/Dockerfile.backend`, `devops/Dockerfile.frontend`, `devops/nginx.conf`, `devops/compose.prod-smoke.yaml`
- Create (Task 2): `devops/compose.ci.yaml`, `.github/workflows/ci.yml`
- Test: Container smoke + Trivy scan + CI compose verification commands

**Interfaces:**
- Consumes: Built `frontend/dist`, built `backend/dist` + `backend/migrations` (`001`–`010`), `devops/compose.local.yaml` parity
- Produces:
  - Hardened non-root images (`starsglu-backend:prod-smoke` running as `node`, `starsglu-frontend:prod-smoke` running as `nginx` on `:8080`) compatible with `read_only: true` + `tmpfs: [/tmp]`
  - `devops/compose.prod-smoke.yaml` for isolated production-mode container smoke verification
  - `devops/compose.ci.yaml` & `.github/workflows/ci.yml` (Stage 3 — Task 2)

- [x] **Stage 3 — Task 1: Multi-stage production Dockerfiles, `.dockerignore`, Nginx edge config, Trivy CVE gate & production smoke**

  - Created `.dockerignore` excluding `.git`, `.worktrees`, `**/node_modules`, `**/tests`, `**/dist`, `**/build`, `**/coverage`, `playwright-report`, `test-results`, `graphify-out`, `docs`, `.env*`, and `*.log`.
  - Created `devops/Dockerfile.backend` (`node:20-alpine` multi-stage compiling `shared/` + `backend/` via `tsconfig.build.json`, installing `--omit=dev` deps, upgrading OS packages and stripping bundled `npm`/package managers in runtime, running as `USER node` on `:3000` with `HEALTHCHECK` against `/healthz`) and `devops/Dockerfile.frontend` (`node:20-alpine` build with `VITE_USE_MOCKS=false` -> `nginxinc/nginx-unprivileged:alpine` running as `USER nginx` on `:8080` with `devops/nginx.conf` SPA routing, `/api/` + SSE reverse proxy, and strict CSP/security headers).
  - Verified via `aquasec/trivy:latest image --severity CRITICAL,HIGH --ignore-unfixed` (`0` fixable `CRITICAL` and `HIGH` CVEs on both images), booted `devops/compose.prod-smoke.yaml` (with `read_only: true`, authenticated Redis `--requirepass`, `NODE_ENV=production`, and `TRUST_PROXY=1`), ran migrations `001`–`010` + seed, verified non-root `whoami` (`node` / `nginx`), verified `200` + security headers on `/healthz`, `/readyz`, `/api/v1/menu`, and `/`, verified untrusted `Origin` receives no `Access-Control-Allow-Origin`, tore down cleanly, and restored `compose.local.yaml` + `typecheck` + `lint --max-warnings=0`.

- [x] **Stage 3 — Task 2: GitHub Actions CI Pipeline (`.github/workflows/ci.yml`) & Production Helm Chart (`devops/helm/starsglu-cafe/`) (`US-15` Step 2 & `US-16` Step 1)**

  - Created `.github/workflows/ci.yml` with `permissions: { contents: read }`, concurrency cancellation, SHA-pinned actions, and Node 20 npm caching:
    1. `verify-app`: runs `npm ci`, `typecheck`, `lint --max-warnings=0`, and `build` across `shared/`, `backend/`, and `frontend/`, `npm --prefix backend run test:unit`, and `migrate` + `test:integration` against PostgreSQL 16, Redis 7 (`--requirepass`), MinIO, and Mailpit with explicit non-placeholder CI env vars.
    2. `container-security-and-helm`: builds `starsglu-backend:ci` and `starsglu-frontend:ci`, scans both with Trivy (`CRITICAL,HIGH`, `--ignore-unfixed`, `exit-code: 1`), and runs `helm lint` + `helm template` checks on `devops/helm/starsglu-cafe`.
  - Created `devops/helm/starsglu-cafe/` (`Chart.yaml`, `values.yaml`, `templates/_helpers.tpl`, `configmap.yaml`, `secret.yaml` with `existingSecret` support and `required` fail-fast guards, `backend-deployment.yaml` & `backend-service.yaml`, `frontend-deployment.yaml` & `frontend-service.yaml`, `ingress.yaml` with TLS + canonical host/forwarded-header overwrite + edge rate-limiting excluding SSE + `proxy-buffering: "off"` / `proxy-read-timeout: "3600"`, `migration-job.yaml`, `networkpolicy.yaml`, `backup-cronjob.yaml`, `hpa.yaml`, and `pdb.yaml`).
  - Validated `.github/workflows/ci.yml` YAML syntax and ran `helm lint` + `helm template` (`0` errors, fail-fast on missing secrets, `runAsNonRoot: true`, `readOnlyRootFilesystem: true`, zero wildcard CORS or placeholder defaults). *(Remaining `compose.ci.yaml`, `devops/terraform/`, and `devops/argocd/` stay pending for subsequent Stage 3/4 tasks.)*

- [x] **Stage 3 — Hardening Batch 2 (DevOps & Seam Security Remediation):**

  - **Ingress & Proxy Hardening:** Removed `nginx.ingress.kubernetes.io/configuration-snippet` and invalid per-Ingress `use-forwarded-headers` from `devops/helm/starsglu-cafe/templates/ingress.yaml`, added `nginx.ingress.kubernetes.io/upstream-vhost`, added optional `ingress-nginx-controller-config.yaml` (`ingressControllerConfig.create: false` by default), split edge rate limits (`/api` at `limit-rps: "25"`, `/` and `/media/products` at `"100"`), and added `/media/products(/|$)(.*)` rewrite routing to `minio:9000` (with matching `GET`/`HEAD`-only `/media/products/` proxy and same-origin `img-src` CSP in `devops/nginx.conf`).
  - **Backup Image, Read-Only RootFS & Secret Isolation:** Added `devops/Dockerfile.backup` (`alpine:3.21`, `postgresql16-client`, `openssl`, `minio-client` symlinked as `mc`, non-root `USER 1000:1000`) built and Trivy-scanned (`CRITICAL,HIGH`, `--ignore-unfixed`, `exit-code: "1"`) in `.github/workflows/ci.yml`; isolated `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, and `BACKUP_ENCRYPTION_PASSPHRASE` into `starsglu-cafe-backup-secret` (`templates/backup-secret.yaml`, `backup.existingSecret`); updated `backup-cronjob.yaml` to set `HOME=/tmp`, `mc --config-dir /tmp/.mc`, POSIX `/bin/sh -eu`, and `openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt` + `.sha256` upload.
  - **Redis Auth, Least-Privilege Workloads & NetworkPolicy Scoping:** Enforced non-empty `REDIS_URL` password credentials in production (`validateProductionRedisUrl` in `backend/src/infra/config.ts` and `templates/secret.yaml`), enabled `--requirepass` Redis auth and scoped MinIO `products` download policy in `devops/compose.local.yaml` / `.env.example`, replaced `envFrom` in `migration-job.yaml` with `NODE_ENV` + `DATABASE_URL` only, added `automountServiceAccountToken: false` across all 4 Helm PodSpecs, and parameterized `dataStores.{postgres,redis,minio}` + scoped DNS/data-store/SMTP egress and `ingressNamespace` MinIO ingress in `networkpolicy.yaml`.
  - **Verification:** Passed `shared`/`backend`/`frontend` `typecheck` + `lint --max-warnings=0`, `37/37` backend unit tests, `helm lint` + `helm template` security assertions, `.github/workflows/ci.yml` YAML validation, `starsglu-backup:ci` Docker build + `aquasec/trivy:0.58.1` scan (`0` `HIGH`, `0` `CRITICAL` CVEs), and `devops/compose.local.yaml` recreate with `GET http://127.0.0.1:3000/readyz` returning `200` (`postgres: true, redis: true, minio: true`). *(Stopped cleanly before Stage 4.)*

- [x] **Stage 4 — Task 1: Production Values Overlay, SRE Observability & Alerting, Smoke Tag Pinning & Deployment Runbook:**

  - **Smoke Tag Pinning (`devops/compose.prod-smoke.yaml`):** Replaced `docker.io/pgsty/silo:latest` and `docker.io/pgsty/mc:latest` with pinned `RELEASE.2026-12-07T07-00-00Z` tags so all local smoke images are deterministic.
  - **Production Helm Overlay & SRE Alerts (`devops/helm/starsglu-cafe/`):**
    - Created `values-prod.yaml` referencing pre-created `starsglu-cafe-secret` and `starsglu-cafe-backup-secret`, pinned production image tags (`pullPolicy: IfNotPresent`), narrowed `networkPolicy.smtpEgressCidr` (`203.0.113.25/32` template) and `dataStores.{postgres,redis,minio}` label selectors, and documented `ingressControllerConfig` settings (`useForwardedHeaders`, `proxyRealIpCidr`, `allowSnippetAnnotations: "false"`, HSTS).
    - Created `templates/prometheus-rules.yaml` gated by `monitoring.prometheusRule.create` (`false` by default in `values.yaml` & `values-prod.yaml` so clusters without Prometheus Operator CRDs lint/install cleanly) defining `StarsGluBackendDown`, `StarsGluBackendReadinessDegraded`, `StarsGluHigh5xxRate`, `StarsGluOrderLookupFailureSpike`, `StarsGluHighUnpaidAutoCancelAnomaly`, and `StarsGluBackupCronJobFailed`.
  - **Deployment, Cutover & Rollback Runbook (`docs/RUNBOOK.md`):** Documented pre-flight secret generation (`OTP_PEPPER`, `TOTP_ENCRYPTION_KEY`, `REDIS_URL`, `DATABASE_URL`, `BACKUP_ENCRYPTION_PASSPHRASE`) and isolated Kubernetes Secrets, Cert-Manager TLS & `ingress-nginx` controller ConfigMap setup, `helm upgrade --install` + pre-upgrade migration hook verification, post-deploy smoke checks (`/healthz`, `/readyz`, `/media/products/`, SSE `/api/v1/cashier/orders/stream`, CORS/security headers, SMTP Email-OTP), encrypted backup/restore drill (`openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000`), and `helm rollback` recovery procedures.
  - **Verification:** Passed `helm lint` and `helm template` in both default mode (with required `--set-string` secrets, zero `PrometheusRule` rendered) and `-f values-prod.yaml --set monitoring.prometheusRule.create=true` mode (`0` lint/render errors, `0` placeholder secrets, all 6 alerts & isolated `existingSecret` refs verified). *(Stopped cleanly before live cluster cutover.)*

- [x] **Stage 4 — Task 2: Backend Prometheus `/metrics` Instrumentation & Telemetry Smoke Verification:**

  - **Prometheus Metrics Module (`backend/src/infra/metrics.ts`):** Initialized a dedicated `prom-client` `Registry` (`metricsRegistry`) with `collectDefaultMetrics`, `http_request_duration_seconds` Histogram (`method`, `route`, `status_code` labels, normalizing unmatched routes to `'unmatched'` to prevent label cardinality explosion), `orders_auto_cancelled_total` Counter, and `order_lookup_failures_total` Counter matching `devops/helm/starsglu-cafe/templates/prometheus-rules.yaml`.
  - **Route & Instrumentation Wiring:** Registered rate-limit-exempt `GET /metrics` and `onRequest`/`onResponse` timing hooks in `backend/src/app.ts`, incremented `orders_auto_cancelled_total` on expired order auto-cancellations in `backend/src/workers/unpaidAutoCancel.ts`, and incremented `order_lookup_failures_total` on `404` receipt lookups in `backend/src/modules/orders/orders.service.ts`.
  - **Verification:** Added `backend/tests/unit/metrics.test.ts` (appended to `backend/package.json` `test:unit`) and integration test in `backend/tests/integration/app.test.ts`. Passed `40/40` backend unit tests, `59/59` backend integration tests (`8/8` files against `devops/compose.local.yaml`), `typecheck` + `lint --max-warnings=0` + `build` across `shared/`, `backend/`, and `frontend/`, rebuilt `starsglu-backend:prod-smoke` (`aquasec/trivy:0.58.1` `CRITICAL,HIGH`: `0` CVEs), verified `HTTP 200` on `/readyz` and `/metrics` in `devops/compose.prod-smoke.yaml`, tore down `-v`, and restored `devops/compose.local.yaml`. *(Stopped cleanly before Stage 4 — Task 3 live cluster cutover.)*

- [x] **Stage 4 — Task 3: Kubernetes Local Cutover Overlay (`values-windows.yaml`) & Frontend Nginx ConfigMap:**

  - Added `devops/helm/starsglu-cafe/values-windows.yaml` (`cafe.starsglu.local` overlay referencing `starsglu-cafe-secret` and `starsglu-cafe-backup-secret`), `devops/helm/starsglu-cafe/templates/frontend-nginx-configmap.yaml`, and mounted the K8s Nginx config in `devops/helm/starsglu-cafe/templates/frontend-deployment.yaml`, plus referenced the overlay in `docs/RUNBOOK.md`.

- [x] **Stage 4 — Task 4: Public GitHub Credential Hygiene, Beginner-Friendly `README.md` & Push Readiness *(Stage 4 Complete)*:**

  - **Credential & `.gitignore` Hygiene:** Updated `.gitignore` to exclude `*.pem`, `*.key`, `*.p12`, and local kubeconfig/secret files alongside `.env`, `.env.*` (`!.env.example`), and local sensitive/internal docs. Audited the working tree and full Git history (`git log -p`) confirming zero real credentials, private keys, or non-example secrets; verified `.env.example`, `devops/compose.local.yaml`, `devops/compose.prod-smoke.yaml`, and `devops/helm/starsglu-cafe/values*.yaml` contain only safe local/example values.
  - **Root `README.md`:** Replaced `README.md` with a comprehensive from-scratch guide covering features, tech stack, prerequisites, Option A (local Docker Compose setup with `.env.example`, migrations, seed, live dev servers, URLs, and demo accounts), Option B (`compose.prod-smoke.yaml`), Option C (Kubernetes + Helm out-of-band secrets, TLS, rollout, `/healthz`/`/readyz`, encrypted backups referencing `docs/RUNBOOK.md`), and all automated test suites (`test:unit`, `test:integration`, Playwright `@mock`/`@a11y`/`@live`).

---

### Task 16: Kubernetes Helm Chart, OpenTofu IaC & Argo CD GitOps Manifests (`US-16`)

**Files:**
- Create: `devops/helm/starsglu-cafe/Chart.yaml`, `values.yaml`
- Create: `devops/helm/starsglu-cafe/templates/_helpers.tpl`, `configmap.yaml`, `secret-template.yaml`, `frontend-deployment.yaml`, `backend-deployment.yaml`, `services.yaml`, `hpa.yaml`, `pdb.yaml`, `ingress.yaml`, `migration-job.yaml`, `backup-cronjob.yaml`
- Create: `devops/terraform/versions.tf`, `variables.tf`, `main.tf`, `outputs.tf`
- Create: `devops/argocd/application-staging.yaml`, `application-prod.yaml`

**Interfaces:**
- Consumes: `starsglu-frontend` & `starsglu-backend` container images, `/healthz`, `/readyz`, `/metrics`, `backend/src/infra/migrate.ts`
- Produces: Declarative Helm chart, OpenTofu IaC modules, and Argo CD Applications ready for staging/production GitOps sync

- [ ] **Step 1: Author Helm chart `devops/helm/starsglu-cafe/`**

Ensure rendered manifests strictly enforce `Architecture.md §5.2` & `.agents/rules/devops-k8s.md`:
- `frontend-deployment.yaml`: `replicas: 2`, `runAsNonRoot: true`, `runAsUser: 1001`, `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]`, `emptyDir` mounted on `/tmp`.
- `backend-deployment.yaml`: `replicas: 2`, identical Pod/Container securityContext, `livenessProbe` on `/healthz`, `readinessProbe` on `/readyz`, `terminationGracePeriodSeconds: 20` (exceeding 15s app drain), env from `ConfigMap` & external `Secret` (zero hardcoded credentials in `values.yaml`).
- `hpa.yaml`: frontend (`min: 2, max: 6`, CPU `70%`), backend (`min: 2, max: 8`, CPU `70%`).
- `pdb.yaml`: `minAvailable: 1` for both `frontend` and `backend`.
- `ingress.yaml`: Nginx Ingress + Cert-Manager (`cert-manager.io/cluster-issuer: letsencrypt-prod`), dedicated path rule for `/api/v1/cashier/orders/stream` with `nginx.ingress.kubernetes.io/proxy-buffering: "off"` and `nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"`, plus `/api/v1` → backend and `/` → frontend.
- `migration-job.yaml`: Helm `pre-upgrade,pre-install` hook Job running `node dist/infra/migrate.js`.
- `backup-cronjob.yaml`: Daily `02:00 WIB` (`19:00 UTC`) `CronJob` executing `pg_dump | gzip | openssl enc -aes-256-cbc` upload to S3/MinIO backup bucket.

- [ ] **Step 2: Author OpenTofu IaC (`devops/terraform/`) and Argo CD manifests (`devops/argocd/`)**

- `devops/terraform/`: Parameterized providers/resources for Kubernetes cluster namespace, managed PostgreSQL 16, Redis 7, S3/MinIO media + encrypted backup buckets, and secret bindings (zero inline secrets).
- `devops/argocd/`: `application-staging.yaml` (automated sync + prune + selfHeal) and `application-prod.yaml` (manual sync window for controlled cutover) pointing to `devops/helm/starsglu-cafe`.

- [ ] **Step 3: Validate Helm chart and OpenTofu templates**

Run: `helm lint devops/helm/starsglu-cafe` and render via `helm template starsglu devops/helm/starsglu-cafe`.
Verify rendered output contains `runAsUser: 1001`, `readOnlyRootFilesystem: true`, `minAvailable: 1`, `proxy-buffering: "off"`, `proxy-read-timeout: "3600"`, and zero plaintext passwords. Run `tofu fmt -check devops/terraform` / `tofu validate` if `tofu` is installed.

- [ ] **Step 4: Commit**

```bash
git add devops/helm/ devops/terraform/ devops/argocd/
git commit -m "feat(k8s): add Helm chart with HPA/PDB/SSE Ingress, OpenTofu IaC, and Argo CD manifests"
```

---

### Task 17: SRE Observability Stack (OTel, Prometheus, Grafana, Loki, Alertmanager), Backup Restore Drill & `@smoke` Cutover (`US-17`)

**Files:**
- Create: `backend/src/infra/telemetry.ts`, `backend/src/infra/metrics.ts`
- Modify: `backend/package.json`, `backend/src/app.ts`, `backend/src/server.ts`, `backend/src/modules/orders/orders.service.ts`, `backend/src/workers/unpaidAutoCancel.ts`, `backend/src/modules/orders/cashierOrders.routes.ts`, `backend/src/modules/auth/staff.service.ts`
- Create: `devops/observability/prometheus-servicemonitor.yaml`, `alertmanager-rules.yaml`, `grafana-dashboard-starsglu.json`, `loki-pino-config.yaml`
- Create: `devops/runbooks/backup-restore-drill.md`, `devops/scripts/verify-backup-restore.sh`
- Create: `frontend/tests/e2e/specs/smoke.spec.ts`
- Test: `backend/src/infra/metrics.test.ts`, `frontend/tests/e2e/specs/smoke.spec.ts`

**Interfaces:**
- Consumes: `prom-client`, `@opentelemetry/sdk-node`, `@opentelemetry/auto-instrumentations-node`, `@opentelemetry/exporter-trace-otlp-http`, Fastify hooks
- Produces:
  - `metrics.ts`: `metricsRegistry`, `httpRequestDurationHistogram`, `ordersCreatedCounter` (`orders_created_total`), `ordersAutoCancelledCounter` (`orders_auto_cancelled_total`), `sseActiveConnectionsGauge` (`sse_active_connections`), `otpEmailsSentCounter` (`otp_emails_sent_total`), `GET /metrics` route
  - `telemetry.ts`: `initTelemetry(): NodeSDK | null` (activates when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, flushes cleanly on `SIGTERM`)
  - `smoke.spec.ts` (`@smoke`): Read-only production cutover verification

- [ ] **Step 1: Install OTel packages & write failing `/metrics` test**

Run: `npm --prefix backend install @opentelemetry/sdk-node @opentelemetry/auto-instrumentations-node @opentelemetry/exporter-trace-otlp-http`
Create `backend/src/infra/metrics.test.ts`:
- Calls `GET /healthz`, increments counters/gauges, calls `GET /metrics` → asserts `200`, Prometheus text format containing `http_request_duration_seconds`, `orders_created_total`, `orders_auto_cancelled_total`, `sse_active_connections`, and `otp_emails_sent_total`.

- [ ] **Step 2: Run metrics test to verify it fails**

Run: `npm --prefix backend test -- src/infra/metrics.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `metrics.ts`, `telemetry.ts`, wire instrumentation, observability manifests, backup restore drill, and `@smoke` spec**

- Wire `metrics.ts` into `app.ts` (`onResponse` hook recording `http_request_duration_seconds` by route/method/status), `orders.service.ts` (`orders_created_total`), `unpaidAutoCancel.ts` (`orders_auto_cancelled_total`), `cashierOrders.routes.ts` (`sse_active_connections` inc/dec), and `staff.service.ts` (`otp_emails_sent_total`).
- `devops/observability/prometheus-servicemonitor.yaml`: Scrapes `starsglu-backend` `/metrics` every `15s`.
- `devops/observability/alertmanager-rules.yaml`: Alerts on `High5xxErrorRate` (`> 2%` over `5m`), `BackendNotReady` (`/readyz` down `> 1m`), `DatabaseOrRedisDown`, and `HighUnpaidAutoCancelAnomaly` (`> 20` auto-cancels in `15m`).
- `devops/observability/grafana-dashboard-starsglu.json`: Panels for API p95 latency, HTTP 5xx rate, `sse_active_connections`, `orders_created_total` rate, `orders_auto_cancelled_total`, and `otp_emails_sent_total`.
- `devops/observability/loki-pino-config.yaml`: Promtail/Loki JSON pipeline extracting `level`, `reqId`, `route`, `statusCode`, `msg` from Fastify Pino logs.
- `devops/scripts/verify-backup-restore.sh` & `devops/runbooks/backup-restore-drill.md`: Dumps `starsglu` PostgreSQL DB, compresses/encrypts, restores into isolated `starsglu_restore_verify` DB, compares `COUNT(*)` and `SUM(final_total_idr)` across `invoices`, `order_audit_logs`, `product_audit_logs`, and `sales_report_export_logs`, then drops the temporary verification DB.
- `frontend/tests/e2e/specs/smoke.spec.ts` (`@smoke`): Verifies `/healthz` (`200`), `/readyz` (`200`, `postgres: true, redis: true, minio: true`), `/metrics` (`200`), `/`, `/menu`, `/check-order` render with zero console/page errors, plus staging SMTP OTP verification checklist in runbook.

- [ ] **Step 4: Run metrics test, backup-restore verification against local Postgres, and `@smoke` cutover test**

Run:
1. `npm --prefix backend test -- src/infra/metrics.test.ts` → Expected: PASS
2. Execute `devops/scripts/verify-backup-restore.sh` against local `compose.local.yaml` PostgreSQL → Expected: `100%` invoice & audit checksum match.
3. `$env:USE_MOCKS='false'; npx --prefix frontend playwright test --grep "@smoke"` → Expected: PASS

- [ ] **Step 5: Final full-branch verification & commit**

Run: `npm --prefix frontend run typecheck && npm --prefix frontend run lint && npm --prefix frontend run build && npm --prefix backend run typecheck && npm --prefix backend run lint && npm --prefix backend test`
```bash
git add backend/ devops/observability/ devops/runbooks/ devops/scripts/ frontend/tests/e2e/specs/smoke.spec.ts
git commit -m "feat(sre): add OTel/Prometheus/Grafana/Loki observability, backup-restore drill, and @smoke cutover"
```

---

## Stage 2.5 — V1.1 Stabilization & Delta (`Batches 2.5A–2.5D`)

Locked V1.1 business rules shared across all Stage 2.5 batches:
- **A1 (Unified 6-Char Code):** Single `SGC-XXXXXX` (excluding `0/O/1/I`) generated at order creation, usable immediately on `/check-order` (`WAITING_PAYMENT`–`COMPLETED`). *(Batch 2.5C)*
- **B1 (Service Charge + Tax Separation):** Admin-editable `service_charge_idr` (default `Rp 2.000` on Table/Counter/`TAKE_AWAY`). `11%` PB1 Tax on `(Discounted Subtotal + Service Charge)` tracked separately as Government Tax Payable — NOT included in Net Shop Revenue (`Net Product Sales + Service Charge + Cash Rounding`). *(Batch 2.5B)*
- **C1 (3-Tier RBAC):** `CASHIER` (`/cashier/*` only), `ADMIN` (`/admin/*` only; blocked from `/cashier/*` and editing `DEVELOPER`), `DEVELOPER` (full access + surface switcher). *(Batch 2.5A)*
- **D1 (Strict URL/Param Canonicalization):** Strip invalid/custom query params via `replace` navigation back to canonical route (keeping allowlisted `?table=T01..T20`), reset search/filters on refresh. *(Batch 2.5C)*
- **E1 (Inactivity Auto-Logout & Non-Replayable Status URL):** Role-aware sliding idle timeout in Redis (`60m` Cashier, `15m` Admin/Developer) + frontend 60s countdown modal -> one-time `sessionStorage` flash notice + clean `/login` (never replayable query params). *(Batch 2.5A -> 2.5E -> 2.5H #2)*

### Batch 2.5A — Foundation, Schema, 3-Tier RBAC, Idle Timeout & Rich Seed Data
- [x] **1.** Graphify baseline & `.gitignore` hygiene (`graphify-out/` ignored)
- [x] **2.** Lock V1.1 delta specs (`A1`–`E1`) in `PRD.md`, `Architecture.md`, `stories.md`, `PLAN.md`
- [x] **3.** Upgrade `zod` to `>= 4.6.7` (`0` high/critical prod vulnerabilities)
- [x] **4.** Additive migration `002_stage25_delta.sql` (`DEVELOPER` role, `store_settings`, `service_charge_idr`, `TAKE_AWAY`, `coupons` T&C fields, 6/8-char `SGC-` code support)
- [x] **5.** Implement 3-Tier RBAC (`C1`) across `@starsglu/contracts`, backend, MSW mocks, and frontend
- [x] **6.** Implement 15-min idle auto-logout (`E1`) + rich idempotent seed data (3 staff users, 10 products + SVGs, 4 coupons, 10 dummy orders/invoices)

### Batch 2.5B — Service Charge, Tax Separation & Coupon T&C Engine *(Complete)*
- [x] **7.** Apply `service_charge_idr` across Table, Counter & Take Away orders (`B1`)
- [x] **8.** Calculate `11%` PB1 Tax on `(Discounted Subtotal + Service Charge)` & separate Government Tax Payable (`B1`)
- [x] **9.** Admin Store Settings API & UI for `service_charge_idr`
- [x] **10.** Structured Coupon T&C Engine (`terms_description` & `conditions_json` min-qty rules)

### Batch 2.5C — Unified 6-Char Code, URL Canonicalization & Customer/POS UX *(Complete)*
- [x] **11.** Unified 6-char `SGC-XXXXXX` generated on order creation & live on `/check-order` (`A1`)
- [x] **12.** Strict URL/param canonicalization & filter reset on refresh (`D1`)
- [x] **13.** Customer `TAKE_AWAY` / table & unified tracker UX polish
- [x] **14.** Cashier POS & thermal receipt Service Charge, Tax Payable & `SGC-XXXXXX` updates
- [x] **QA Batch 2.5C Items (`#1, #2, #3, #4, #13, #17`):** Walk-in `Take Away` (`TAKE_AWAY`) destination, unified 6-char `SGC-XXXXXX` code, Paid-only simplified thermal receipt, right-pane reset on tab/view switch, removal of redundant `+ Walk-In` detail button, and strict canonical URL guard + search reset on refresh

### Batch 2.5D — Admin Financial Reports, Audit Polish & Regression Gate *(Complete)*
- [x] **Item #10 & #11 (Carryover from 2.5B):** Admin Tables delete/remove (`DELETE /api/v1/admin/tables/:id`, `409 TABLE_HAS_ORDERS`) + auto per-table QR (`/menu?table=<code>`) on Add Table
- [x] **15.** Admin Dashboard & Sales Net Shop Revenue vs Government Tax Payable reconciliation (plus Admin Reset Password focus-jump fix `#15`, Add Option Group blank placeholder & validation `#5`, and human-readable Order Audit formatting `#16`)
- [x] **16.** Admin Sales PDF export reconciliation updates
- [x] **17.** `DEVELOPER` audit/system view polish & staff edit audit coverage (`003_staff_audit_logs.sql`, `GET /api/v1/admin/staff/audit`, `0` console `404`s)
- [x] **18.** Full Stage 2.5 Playwright `@live` (`8/8`) + `@mock` (`44/44`) + `axe-core` WCAG 2.1 AA + incremental `/graphify` zero-cycle gate (`0` cycles, `0` boundary violations) + `/ponytail-audit` & `AGENTS.md` sync

### Batch 2.5E — V1.1 Enhancement Backlog (`#5, #9, #10, #12, #13, #15, #16, #17, #18, #19, #27`)
- [x] **#5.** Tab-isolated guest cart store (`sessionStorage` + cleanup stale `localStorage` cart key on mount)
- [x] **#9.** Remove redundant gear/settings icon button next to `+` in Cashier `Edit / Walk-in Catalog`
- [x] **#10.** Remove `Counter` (`COUNTER`) from selectable walk-in/table destination options in Cashier POS and MSW/backend selectable lists (keep legacy display fallback)
- [x] **#12.** Display `Entered HH:MM WIB` on every `Paid / Queue` order card and enforce strict FIFO ordering (`paid_at ASC, created_at ASC`)
- [x] **#13.** Allow clicking any order in `Ready` and `Completed Today` to inspect full read-only details (items, options, customer notes, destination, `SGC-XXXXXX`, totals) while restricting `"View / Print Thermal Receipt"` to `Paid / Queue`
- [x] **#15.** Remove `K` shortcut badge inside the `Edit / Walk-in Catalog` search bar
- [x] **#16.** Split coupons into `Available Coupons (To Use)` and `Unavailable Coupons (To Use)` with clear unmet-reason badges in Customer Checkout & Cashier POS
- [x] **#17.** Add backend `PaymentGatewayAdapter` (`createQrisCharge`) with local V1 QRIS generator and Walk-In Customer QR Modal/Panel (QRIS Payment QR + Live Order Status QR)
- [x] **#18.** Authorize `CASHIER`, `ADMIN`, and `DEVELOPER` to cancel/remove `WAITING_PAYMENT` orders only (`409 ORDER_IMMUTABLE` for paid/active/completed), with confirmation dialog, atomic coupon quota restore, and audit logging
- [x] **#19.** Update `CheckoutPage` confirmation checkbox text to `"I have confirmed item availability with the customer"` inside a high-contrast WCAG AA red notice box
- [x] **#27.** Make sliding idle timeout role-aware: `60 minutes` (`3600s`, warn at `59m`) for `CASHIER`, `15 minutes` (`900s`, warn at `14m`) for `ADMIN` & `DEVELOPER`

*(Verified Batch 2.5E: `15/15` unit tests, `7/7` backend Vitest files / `43/43` tests, `typecheck`/`lint`/`build` across `shared/`, `backend/`, `frontend/`, `46/46` Playwright `@mock`, and `8/8` Playwright `@live` (`USE_MOCKS=false`).)*

### Batch 2.5F — Queued V1.1 Enhancement Backlog (`#2, #3, #4, #6, #7, #8, #11, #14, #20, #21, #22, #23, #24, #25, #26`)
- [x] **#2, #3, #4, #6, #7, #8, #11, #14, #20, #21, #22, #23, #24, #25, #26.** Completed & verified on `feat/starsglu-v1`: Dashboard Overview Service Charge removal + `Today`/`Custom` WIB presets + standalone `11% PB1 Tax Collected` KPI (`AdminDashboardPage.tsx`, `AdminSalesPage.tsx`); Sales search box removal + exact manual integer IDR Service Charge with double-confirmation modal; date-filtered tabular PDF (`.pdf`) & Excel (`.xlsx` via `write-excel-file`) report export with audit logging (`salesPdf.ts`, `salesExcel.ts`, `sales.service.ts`); Admin Orders restricted to `COMPLETED` & `CANCELLED` endpoint orders; safe table/QR deletion preserving historical receipts & audit logs (`tables.service.ts`); Option Group inline helper notes + `Add New Category` (`ProductFormModal.tsx`, `AdminProductsPage.tsx`); `"Available Quota"` coupon label (`AdminCouponsPage.tsx`); Staff Delete (`DELETE /api/v1/admin/staff/:id`) preserving audit/invoice snapshots via `004_batch25f.sql`; mandatory confirmation dialogs across every delete action. Verified: `shared`/`backend`/`frontend` typecheck+lint+build, unit (`15/15`), backend Vitest (`45/45` across `7` files), Playwright `@mock` (`46/46`), Playwright `@live` (`8/8`).

### Batch 2.5G — Queued V1.1 Enhancement Backlog (`#1`)
- [x] **#1.** Implemented & verified on `feat/starsglu-v1`: Free $0 offline RFC 6238 Google Authenticator TOTP 2FA across `CASHIER`, `ADMIN`, and `DEVELOPER` (`005_staff_totp_2fa.sql` on `staff_users`, `totp.service.ts` + offline SVG QR generator, two-step `/api/v1/auth/login` -> `/api/v1/auth/totp/setup-verify` / `/api/v1/auth/totp/verify`, 8 hashed single-use backup recovery codes, Redis 5-attempt lockout, `StaffLoginPage.tsx` QR setup + backup codes confirmation + 2FA verification, `AdminStaffPage.tsx` `2FA Active` / `2FA Pending Setup` badges + `POST /api/v1/admin/staff/:id/reset-2fa` RBAC-protected modal, and `TOTP_ENROLLED`/`TOTP_VERIFIED`/`TOTP_BACKUP_USED`/`TOTP_RESET_BY_ADMIN` audit logging). Verified: `shared`/`backend`/`frontend` typecheck+lint (`0` warnings)+build, unit (`19/19`), backend Vitest (`46/46` across `7` files), Playwright `@mock` (`48/48`), Playwright `@live` (`8/8`), and incremental `/graphify` (`106` files, `870` nodes, `2455` edges, `0` cycles, `0` boundary violations).


---

## Stage 2.5 V1.2 — Enhancement Backlog (`#1–#19`)

### Batch 2.5H — Login Hygiene, Uniform KPIs, Precision Timestamps, Dynamic QR & Check-Order Polish (`#1, #2, #3, #4, #6, #7, #10, #13, #17, #18, #19`)
- [x] **#1.** Remove `"Back to Customer Menu"` link/text from `StaffLoginPage.tsx`.
- [x] **#2.** Global Non-Replayable Status URL Rule: replace `/login?reason=timeout` with one-time `sessionStorage` flash (`starsglu_login_notice`) + clean `/login`, and strip all query params on `/login` in `CanonicalUrl.tsx`.
- [x] **#3.** Filter Admin Dashboard Overview **Recent Orders** strictly to `COMPLETED` and `CANCELLED` orders only across `sales.service.ts`, MSW mocks, and `AdminDashboardPage.tsx`.
- [x] **#4.** Apply `Rounding Nominal` KPI card styling uniformly across KPI rows on `AdminDashboardPage.tsx` and `AdminSalesPage.tsx`, while giving `11% PB1 Tax Collected` a distinct standalone visual design.
- [x] **#6.** Remove `"(To Use)"` from Cashier POS coupon group headings (`ReceiptPaymentPanel.tsx`) -> `Available Coupons` and `Unavailable Coupons`.
- [x] **#10.** Add seconds-precision WIB timestamps (`HH:MM:SS WIB`) ONLY on Cashier `Paid / Queue` cards (`Entered HH:MM:SS WIB`) and Admin `Orders -> Inspect -> History Audit` timeline.
- [x] **#13.** Rename `"Sold Out"` to `"Out of Stock"` in Admin Products (`AdminProductsPage.tsx` and status badges/filters).
- [x] **#7.** Align all generated QR URLs in Admin Tables & QR (`AdminTablesPage.tsx`, `tables.routes.ts` / `tables.service.ts`) and Cashier Walk-In QR (`WalkInQrModal.tsx`) dynamically with `VITE_PUBLIC_APP_URL || window.location.origin` (frontend) and `PUBLIC_APP_URL` or `x-forwarded-proto` + `host` (backend), never hardcoded `localhost` or `127.0.0.1`.
- [x] **#17.** Exclude `TAKE_AWAY` and `COUNTER` from Admin Tables & QR cards and QR actions while keeping `Take Away` selectable in Cashier POS walk-in orders.
- [x] **#18.** Remove `"Order Something Else"` CTA from `CheckOrderPage.tsx` when viewing an order result.
- [x] **#19.** Change `CANCELLED` status description text in `CheckOrderPage.tsx` from `"This order was cancelled and will not be prepared"` to `"This order was cancelled"`.

*(Verified Batch 2.5H: `shared`/`backend`/`frontend` typecheck + lint (`0` warnings) + build, unit (`19/19`), backend Vitest (`46/46` across `7` files), Playwright `@mock` (`48/48`), and Playwright `@live` (`8/8`).)*

### Batch 2.5I — Final V1.2 Features & Hardening (`#5, #8, #9, #11, #12, #14, #15, #16`)
- [x] **#11 & #12.** Migration `006_staff_full_name_and_audit_fullname.sql` enforcing `staff_users.full_name` and adding immutable `actor_full_name` snapshots across `order_audit_logs`, `sales_report_export_logs`, and `staff_audit_logs`; require `Full Name` on Create/Edit Staff and display `Full Name` in Staff directory and Order/Sales/Staff History Audits.
- [x] **#15 & #5.** Replace wide row action buttons in `AdminStaffPage.tsx` with a compact portal-positioned three-dots (`⋮`) dropdown menu (`Edit Account / Role`, `Reset Password`, `Setup / Enable 2FA` / `Reset / Disable 2FA`, `Activate / Deactivate`, `Delete`, Escape/outside-click/keyboard-accessible), and require a stacked two-step Role Change Confirmation (`Step 1` impact summary -> `Step 2` explicit `"Yes, Change Authorization Role"`).
- [x] **#16.** Convert Google Authenticator 2FA to opt-in via Admin Staff (`totp_enabled = false` default on boot/onboarding; direct login when disabled, `TOTP_REQUIRED` + 5-attempt Redis lockout when enabled); **Connect Google Authenticator** modal exposes ONLY the scannable QR image (zero raw Base32 secret text/Copy Key in API or UI), activates on 6-digit verification, displays 8 single-use backup codes, and preserves RBAC-guarded `Reset / Disable 2FA`.
- [x] **#8.** Restrict `Sales History Audit` (`GET /api/v1/admin/sales/export-history`) and `Staff History Audit` (`GET /api/v1/admin/staff/audit`) strictly to `DEVELOPER` (`403 FORBIDDEN` + hidden UI sections for `ADMIN`), with WIB calendar date filtering (`All`, `Specific Date`, `From Date – To Date`) and server pagination (`page`, `page_size=10`, `Previous`/`Next`), while keeping Admin Orders Inspect accessible to `ADMIN` and `DEVELOPER`.
- [x] **#9.** Add compact `<` / `>` arrow pagination (`Page X of Y`, `4` rows per page) inside Admin Order Details Inspect (`AdminOrdersPage.tsx` line items & `AuditDrawer.tsx` timeline).
- [x] **#14.** Polish idempotent `backend/src/infra/seed.ts`, MSW `frontend/src/mocks/db.ts` (Indonesian/cafe staff full names, 10 products, 4 coupons, `COMPLETED`/`CANCELLED`/`PAID`/`WAITING_PAYMENT` orders, audit entries), and root `README.md` Quick Start guide.

*(Verified Batch 2.5I: `shared`/`backend`/`frontend` typecheck + lint (`0` warnings) + build, unit (`19/19`), backend Vitest (`7/7` files, `46/46` tests), Playwright `@mock` (`48/48`), Playwright `@live` (`8/8`), and incremental `/graphify` (`914` nodes, `2344` edges, `25` communities, `0` directed cycles, `0` boundary violations). Stopped cleanly before Stage 3 DevOps.)*

---

## Stage 2.5 V1.3 — Enhancement Backlog (`#1–#13`)

### Batch 2.5J — Customer Cart Drawer, Menu Pagination, Editable Universal QR & Tables UX (`#2, #8, #10, #11, #12, #13`)
- [x] **#2.** Upgrade idempotent `backend/src/infra/seed.ts` and MSW `frontend/src/mocks/db.ts` with `12+` products across categories, labeled tables (`T01–T20`), realistic Indonesian customer names, drink/pastry customizations & notes, and multi-day `COMPLETED`/`CANCELLED`/`PAID`/`WAITING_PAYMENT` orders with human-readable audit logs.
- [x] **#8.** Add Search (table code, label, status) and client-side Pagination (`8` tables/page, Previous/Next + page indicator, resetting to page `1` on search change) to `AdminTablesPage.tsx`.
- [x] **#10.** Add accessible Cart trigger (with live count & subtotal badge) on `/menu` opening a dedicated Customer Cart Drawer (`CustomerCartDrawer.tsx`) with quantity controls, removal feedback, and direct **Edit** (re-opening `ProductDetailDrawer.tsx` pre-populated with existing options, quantity, and note and updating the exact cart entry without duplicates via `cartStore.ts`), synced with `/checkout`.
- [x] **#11.** Add clean client-side pagination (`6` products/page, Previous / Page Number / Next + `Showing X–Y of Z items`, resetting to page `1` on category/search/filter changes with zero URL query-param pollution) to `MenuPage.tsx`.
- [x] **#12.** Add `007_store_qr_base_url.sql` (`store_settings.qr_base_url TEXT NULL`, plus `cafe_tables.label TEXT NULL`), `@starsglu/contracts` URL validation/normalization, `settings`/`tables` API & MSW support, and editable **Save URL** / **Reset to Default Origin** controls on `/admin/tables` so all per-table QRs (`?table=<TABLE_CODE>`) derive directly from the saved Universal QR target.
- [x] **#13.** Consolidate `QR`, `Edit` (code + label/display name), `Deactivate` / `Activate`, and `Delete` into an accessible portal **"More Action"** (`⋮`) dropdown menu per table card in `AdminTablesPage.tsx`, keeping mandatory confirmation modals on **Delete** and **Deactivate**.

*(Verified Batch 2.5J: `shared`/`backend`/`frontend` typecheck + lint (`0` warnings) + build, unit (`21/21`), backend Vitest (`7/7` files, `47/47` tests), Playwright `@mock` (`50/50`), and Playwright `@live` (`8/8`, `USE_MOCKS=false`). Stopped cleanly before Batch 2.5K.)*

### Batch 2.5K — V1.3 Audit Readability, Multi-Facet Filtering & Admin Table Pagination (`#1, #3, #4, #5, #6, #7, #9`)
- [x] **#1.** Add `@starsglu/contracts` `formatProductAuditHuman` + `actor_full_name` (`catalog.service.ts` / MSW) and upgrade `AdminProductsPage.tsx` + `AuditDrawer.tsx` so Product Audit History renders human-readable sentences and field-level diffs (Price, Category, Availability, Option Groups) with `Actor Username + Full Name`, WIB timestamps, and pagination (`Page X of Y`, Previous / Next) with zero raw JSON blobs.
- [x] **#3.** Keep `DEVELOPER`-only authorization (`403` / hidden for `ADMIN`) and pagination intact on `AdminStaffPage.tsx` + `GET /api/v1/admin/staff/audit`, adding multi-facet filtering (`Actor`, `Full Name`, `Action` dropdown covering all 9 staff actions, `All` / `Specific Date` / `From Date – To Date` WIB date modes, and **Reset Filters**).
- [x] **#4.** Keep `DEVELOPER`-only authorization (`403` / hidden for `ADMIN`) and pagination intact on `AdminSalesPage.tsx` + `GET /api/v1/admin/sales/export-history`, adding multi-facet filtering (`Full Name`, `Actor`, `Format` dropdown for `All Formats` / `PDF (.pdf)` / `Excel (.xlsx)`, `All` / `Specific Date` / `From Date – To Date` WIB date modes, and **Reset Filters**).
- [x] **#5, #6, #7.** Add shared `Pagination` (`Showing X–Y of Z`, `Page P of T`, Previous / Next) across `AdminOrdersPage.tsx` (`10`/page), `AdminCouponsPage.tsx` (`8`/page, plus search/status filters), and `AdminProductsPage.tsx` (`8`/page), resetting cleanly to page `1` whenever filters or search change.
- [x] **#9.** Consolidate status and date-range filtering on `AdminOrdersPage.tsx` into one unified `"Filter"` button/popover (`OrdersFilterPopover.tsx`) with active filter badge, Order Status (`All`, `Completed`, `Cancelled`), Date Range Mode (`All Dates`, `Specific Date`, `From Date – To Date` WIB), **Apply Filters** / **Reset**, and clean Escape / outside-click dismissal.

*(Verified Batch 2.5K: `shared`/`backend`/`frontend` typecheck + lint (`0` warnings) + build, unit (`23/23`), backend Vitest (`7/7` files, `47/47` tests), Playwright `@mock` (`50/50`), Playwright `@live` (`8/8`, `USE_MOCKS=false`), and incremental `/graphify` (`0` import cycles, `0` boundary violations). Stopped cleanly before Stage 3 DevOps.)*

---

## Stage 2.5 V1.4 — Enhancement Backlog (`#1–#3`)

### Batch 2.5L — Cashier-Only Availability Guard, Daily QRIS Unique Code (`001–199`) & Paid Queue Sort (`#1, #2, #3`)
- [x] **#1.** Remove `"I have confirmed item availability with the customer"` checkbox and red notice requirement from Customer `CheckoutPage.tsx` while keeping face-to-face item availability confirmation strictly on Cashier `ReceiptPaymentPanel.tsx` / `verify-payment`.
- [x] **#2.** Add migration `008_qris_unique_payment_code.sql` (`orders.unique_payment_code_idr`, `orders.qris_wib_date`, partial unique index on `(qris_wib_date, unique_payment_code_idr)` for active `QR` orders, plus `invoices.unique_payment_code_idr`), allocate daily-resetting random unused `1..199` codes per WIB date (`0` for `CASH`) across `orders.service.ts` / `cashierOrders.service.ts` / MSW `db.ts`, keep subtotal/discount/service charge/`11% PB1`/rounding unaffected, add onto `total_payable_idr` (`final_total_idr`) & `PaymentGatewayAdapter.createQrisCharge(order)`, surface `+Rp XXX` + highlighted final 3 digits in `CheckoutSlipModal.tsx`, `WalkInQrModal.tsx`, `CheckOrderPage.tsx`, and `ReceiptPaymentPanel.tsx`, and separate `Unique Payment Code` from `Net Shop Revenue` and `11% PB1 Tax` in Admin Dashboard/Sales/PDF/XLSX reconciliation.
- [x] **#3.** Add `Oldest First (FIFO)` (default — `paid_at ASC, created_at ASC`) / `Newest First` (`paid_at DESC, created_at DESC`) sort selector inside Cashier POS `OrderQueuePane.tsx` `Paid / Queue` tab while preserving the `Entered HH:MM:SS WIB` badge on every `Paid / Queue` card.

*(Verified Batch 2.5L: `shared`/`backend`/`frontend` typecheck + lint (`0` warnings) + build, unit (`24/24`), backend Vitest (`7/7` files, `48/48` tests), Playwright `@mock` (`50/50`), Playwright `@live` (`8/8`, `USE_MOCKS=false`), and incremental `/graphify` (`0` import cycles, `0` boundary violations). Stopped cleanly before Stage 3 DevOps.)*

---

## Stage 2.5 V1.5 — Enhancement Backlog (`#1–#7`)

### Batch 2.5M — Landing Promo Carousel, Disabled Validation Tooltips, Coupon Delete + `⋮` Action Menus & Cashier Queue Sort/Pagination (`#1, #2, #3, #4, #5, #6, #7`)
- [x] **#1.** Upgrade `MenuPage.tsx` hero into `HeroAdCarousel.tsx`: `4` curated café promo slides with local SVG/brand artwork, promo badge, headline, subtitle, optional category-filter CTA (no URL query-param pollution), `4.5s` (`4500ms`) auto-advance pausing on hover/focus-within/touch/drag (`prefers-reduced-motion` aware), `40px` touch/pointer swipe with wrap-around & drag-click suppression, Prev/Next buttons, `aria-current="true"` dots, Left/Right arrow keys, and `axe-core` WCAG 2.1 AA compliance.
- [x] **#2.** Create reusable `DisabledReasonTooltip.tsx` (`role="tooltip"`, `aria-describedby` wrapper around disabled submit buttons) and apply to `StaffOnboardingModal.tsx` / `AdminStaffPage.tsx`, `AdminCouponsPage.tsx`, `ProductFormModal.tsx` / `AdminProductsPage.tsx`, and `AdminTablesPage.tsx` forms, dynamically listing exact unmet validation reasons on hover/focus plus concise inline hints for touched/invalid fields.
- [x] **#3.** Add `009_coupon_audit_logs.sql` and `DELETE /api/v1/admin/coupons/:id` (`ADMIN` / `DEVELOPER` RBAC) across `coupons.routes.ts`, `coupons.service.ts`, MSW `handlers.ts`, and `AdminCouponsPage.tsx` with explicit `"Delete Coupon"` confirmation modal, preserving historical `orders.coupon_code_snapshot` and logging `COUPON_DELETED`.
- [x] **#4.** Replace wide multi-button `Actions` columns in `AdminCouponsPage.tsx` and `AdminProductsPage.tsx` with reusable portal-positioned `RowActionMenu.tsx` three-dots (`⋮`) dropdown menu (`role="menu"`, Escape/outside-click/arrow-key navigation, zero table overflow clipping).
- [x] **#5.** Consolidate `Oldest First (FIFO)` and `Newest First` on Cashier `Paid / Queue` (`OrderQueuePane.tsx`) into a single compact accessible dropdown button (`role="menu"` / `menuitemradio`, Escape/outside-click dismissal).
- [x] **#6.** Add per-tab pagination (`Showing X–Y of Z`, `Page P of T`, `Previous` / `Next`, `5` order cards/page) across all 5 Cashier queue tabs (`Waiting Payment`, `Paid / Queue`, `In Progress`, `Ready`, `Completed Today`) in `OrderQueuePane.tsx`, resetting to page `1` on tab/search/sort changes while preserving live SSE updates.
- [x] **#7.** Equip Cashier `In Progress` (`OrderQueuePane.tsx`) with the same single-button sort dropdown (`Oldest First` / `Newest First`) and `Entered HH:MM:SS WIB` seconds-precision timestamp badge as `Paid / Queue`.

*(Verified Batch 2.5M: `shared`/`backend`/`frontend` typecheck + lint (`0` warnings) + build, unit (`24/24`), backend Vitest (`8/8` files, `49/49` tests), Playwright `@mock` (`52/52`), Playwright `@live` (`8/8`, `USE_MOCKS=false`), and incremental `/graphify` (`1006` nodes, `2522` edges, `27` communities, `0` directed cycles, `0` boundary violations). Stopped cleanly before Stage 3 DevOps.)*

---

## Stage 2.5 V1.5 Wave-2 — Enhancement Backlog (`#1–#13`)

### Batch 2.5N — Cashier Queue UX, Menu Autocomplete, Dashboard Tooltips, Sales Date Format & Persistent Admin Sidebar (`#1, #2, #5, #6, #7, #8, #13`)
- [x] **#1.** Remove `"FIFO"` from the sort button and dropdown options on both `Paid / Queue` and `In Progress` tabs in `OrderQueuePane.tsx` so labels read `Oldest First` and `Newest First`.
- [x] **#2.** Update per-tab pagination page size from `5` to `6` orders per page across all 5 Cashier queue tabs (`Waiting Payment`, `Paid / Queue`, `In Progress`, `Ready`, `Completed Today`) in `OrderQueuePane.tsx`.
- [x] **#5.** Remove secondary sub-caption/footer copy (e.g., `"All-time & settled orders"`) from `Net Shop Revenue` and all sibling KPI cards in the top KPI row on `AdminDashboardPage.tsx`.
- [x] **#6.** Format the WIB date range inside the `Net Shop Revenue` KPI card on `AdminSalesPage.tsx` from ISO `YYYY-MM-DD` to `DD MMM YYYY` style (e.g., `10 Dec 2026`).
- [x] **#7.** Add an accessible autocomplete dropdown (`role="combobox"`, `aria-expanded`, `aria-controls`, `role="listbox"`, `role="option"`, `ArrowDown`/`ArrowUp`/`Enter`/`Escape`, outside-click close) to the `/menu` search input in `MenuPage.tsx` suggesting matching products (name, category pill, formatted IDR price, stock badge) and matching categories without polluting the browser URL with transient search params.
- [x] **#8.** Add accessible hover & keyboard-focus informational tooltips (`role="tooltip"`, `aria-describedby`, keyboard-focusable info trigger button) to every KPI card, every chart, and every table on `AdminDashboardPage.tsx`, explaining metric formulas, WIB time windows, or table inclusion/ranking rules.
- [x] **#13.** Persist the Admin left sidebar collapsed/minimized state in `localStorage` (`starsglu_admin_sidebar_collapsed`) in `AdminShell.tsx` so navigating across `/admin/*` routes and reloading preserves the minimized sidebar until explicitly expanded.

*(Verified Batch 2.5N: `shared`/`backend`/`frontend` typecheck + lint (`0` warnings) + build, unit (`25/25`), backend Vitest (`8/8` files, `49/49` tests), Playwright `@mock` (`54/54`), Playwright `@live` (`8/8`, `USE_MOCKS=false`), and scoped `/graphify` (`121` files, `999` nodes, `2858` edges, `33` communities, `0` directed cycles, `0` boundary violations). Stopped cleanly before Batch 2.5O.)*

### Batch 2.5O — Audit Filter Popover, Admin Staff Onboarding & Actionable Error Recovery (`#3, #4, #9, #10, #11, #12`)
- [x] **#3.** Replace the inline `AuditFilterBar` strip on both **Staff History Audit** (`AdminStaffPage.tsx`) and **Sales History Audit** (`AdminSalesPage.tsx`) with unified portal-anchored `AuditFilterPopover.tsx` (`"Filter"` button + active count badge, `role="dialog"`, Escape & outside-click dismissal, responsive positioning, `Actor`/`Full Name`/`Action` or `Format`/WIB Date Mode, **`Apply`** and **`Reset Filters`**).
- [x] **#4.** Remove the `"DEVELOPER, ... sessions immediately"` notice banner/copy from `AdminStaffPage.tsx`.
- [x] **#9.** Add matching leading icons inside **`Email`**, **`Phone Number`**, **`Username`**, and **`Full Name`** inputs in `StaffOnboardingModal.tsx` (`Add Staff`).
- [x] **#10.** Remove `"New staff ... SMTP OTP"` copy from `StaffOnboardingModal.tsx` and place a clear email-verification explanation directly under the **`Email`** input (`before first sign-in and optional 2FA setup`).
- [x] **#11.** Add a live **Password Strength Signal** indicator (`Low`, `Medium`, `Strong` 3-segment meter + `aria-live="polite"` status label via `getPasswordStrengthSignal`) paired with minimum `10`-character complexity guidance across `shared/contracts/validation.ts`, `schemas.ts`, `staff.service.ts`, `StaffOnboardingModal.tsx`, and `AdminStaffPage.tsx`.
- [x] **#12.** Create `errorGuidance.ts` and `ActionableErrorBanner.tsx` (wrapping `ErrorBanner.tsx`) so API, network, validation, auth/2FA, coupon, and order errors across Customer, Cashier, and Admin views render a plain-language headline, explanation, step-by-step recovery guidelines, and Retry/Reset/Dismiss actions while keeping `role="alert"` and `aria-live="polite"` intact.

*(Verified Batch 2.5O: `shared`/`backend`/`frontend` typecheck + lint (`0` errors, `0` warnings) + build, unit (`27/27`), backend Vitest (`8/8` files, `49/49` tests), Playwright `@mock` (`54/54`), Playwright `@live` (`8/8`, `USE_MOCKS=false`), and incremental `/graphify` (`123` files, `1028` nodes, `2804` edges, `29` communities, `0` directed cycles, `0` boundary violations). Stopped cleanly before Batch 2.5P and Stage 3 DevOps.)*

---

## Stage 2.5 V1.6 — Enhancement Backlog (`#1–#2`)

### Batch 2.5P — Admin Orders & Admin Products Unified `"Filter"` Popovers (`#1, #2`)
- [x] **#1.** Move the standalone `"All Methods"` payment dropdown out of `AdminOrdersPage.tsx` toolbar into `OrdersFilterPopover.tsx` and `ordersFilterState.ts` (**Payment Method**: `All Methods`, `QRIS`, `CASH`) alongside order status and WIB date filters, incrementing the `"Filter"` button active count badge when non-default, applying on **`Apply`**, and resetting back to `"All Methods"` on **`Reset Filters`**.
- [x] **#2.** Replace the two standalone toolbar dropdowns (`"All Categories"` and `"All Stock States"`) in `AdminProductsPage.tsx` with a single compact **`"Filter"`** button + portal-rendered `ProductsFilterPopover.tsx` + `productsFilterState.ts` (`role="dialog"`, Escape & outside-click close, mobile viewport clamping) grouping **Category** (`All Categories` + active product categories) and **Stock State** (`All Stock States`, `In Stock`, `Out of Stock`) with **`Apply`**, **`Reset Filters`**, active count badge, and pagination reset to page `1`.

*(Verified Batch 2.5P: `shared`/`backend`/`frontend` typecheck + lint (`0` errors, `0` warnings) + build, unit (`27/27`), backend Vitest (`8/8` files, `49/49` tests), Playwright `@mock` (`54/54`), Playwright `@live` (`8/8`, `USE_MOCKS=false`), and incremental `/graphify` (`125` files, `1042` nodes, `2804` edges, `28` communities, `0` directed cycles, `0` boundary violations). Stopped cleanly before Batch 2.5Q and Stage 3 DevOps.)*

### Batch 2.5Q — Unified Test Folders *(Complete before Stage 3 — Task 1)*
- [x] **1.** Consolidated all unit tests (`idr.test.ts`, `pricing.test.ts`, `cartStore.test.ts`, `totp.test.ts`) into `backend/tests/unit/`, all Vitest integration tests (`app.test.ts`, `migrate.test.ts`, `auth.test.ts`, `catalog.test.ts`, `coupons.test.ts`, `cashierOrders.test.ts`, `customerOrders.test.ts`, `sales.test.ts`, plus `authTestHelper.ts`) into `backend/tests/integration/`, removed the root `tests/` folder, confirmed 100% of frontend specs live in `frontend/tests/e2e/specs/`, and updated `backend/package.json`, `backend/tsconfig.json`, `backend/tsconfig.build.json`, `backend/vitest.config.ts`, `frontend/tsconfig.json`, and `Makefile`.
- [x] **2.** Synced `docs/Architecture.md`, `docs/PLAN.md`, and `AGENTS.md` with the unified test folder layout.

*(Verified Batch 2.5Q: `shared`/`backend`/`frontend` typecheck + lint (`0` errors, `0` warnings) + build, unit (`27/27`), backend Vitest integration (`8/8` files, `49/49` tests), Playwright `@mock` (`54/54`), Playwright `@live` (`8/8`, `USE_MOCKS=false`), and incremental `/graphify` (`116` files, `1022` nodes, `2671` edges, `32` communities, `0` import cycles, `0` boundary violations). Stopped cleanly before Stage 3 — Task 1.)*