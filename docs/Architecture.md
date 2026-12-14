# System Architecture & Runtime Specification (Architecture.md): StarsGlu Cafe

- **Status:** Locked for V1 Build
- **Version:** 1.0.0
- **Brand:** StarsGlu Cafe (`Asia/Jakarta` WIB `UTC+7` | Integer IDR `Rp`)
- **Linked Specs:** `docs/PASS0-DISCOVERY.md` | `docs/PRD.md` | `docs/DESIGN.md` | `docs/stories.md` | `AGENTS.md`
- **Target Pipeline:** Stage 0A (Specs) → Stage 0B (AntiGravity Init) → Stage 1 (UI + Mocked Playwright `@mock`) → Stage 2 (Backend, DB, Local Live Integration + `/graphify`) → Stage 3 (Kubernetes/Helm, CI/CD-Capsulated `/playwright-ci`, Trivy) → Stage 4 (Production Cutover, Failover & SRE Observability)

---

## 1. High-Level System Architecture & Monorepo Topology

### 1.1 Architectural Principles
1. **100% Stateless Compute Pods:** Frontend (Nginx) and Backend (Fastify) containers hold zero local disk state. All sessions, rate limits, OTPs, and SSE fan-out live in **Redis**; all transactional/audit data lives in **PostgreSQL**; all uploaded product images (`<= 2MB`) live in **MinIO / S3-compatible Object Storage**.
2. **Zero Incremental Public IDs:** Every entity route parameter uses cryptographically random **UUID v4** (`crypto.randomUUID()`). Customer-facing receipt lookups use an 8-character unambiguous random code (`SGC-XXXXXXXX`); invoices use `INV-YYYYMMDD-XXXXXX` with a random 6-character suffix.
3. **Strict Integer IDR Math:** Zero floating-point currency math anywhere in JavaScript/TypeScript or PostgreSQL. All monetary columns use `INTEGER` (`>= 0`).
4. **Two-Role RBAC Surface Isolation:** Only `ADMIN` and `CASHIER` staff roles exist (no Barista role, no customer accounts).

### 1.2 Runtime Request & Event Flow
```text
[Customer Mobile / Desktop]          [Cashier POS Tablet/Desktop]          [Admin Back-Office]
   /, /menu, /checkout, /check-order          /cashier/orders                 /admin/*
                 \                                  |                               /
                  +------------------------+--------+------------------------------+
                                           v
                        [Nginx Ingress + Cert-Manager TLS]
                          ├── /*                  -> Frontend Pod (Nginx Static SPA, replicas: 2+)
                          ├── /api/v1/*           -> Backend Pod (Fastify API + SSE, replicas: 2+)
                          └── /media/products/*   -> MinIO / S3 Public Read Prefix (GET/HEAD Product Images)
                                                    |
               +--------------------+---------------+------------------+------------------+
               v                    v                                  v                  v
        [PostgreSQL 16]         [Redis 7]                         [MinIO / S3]     [SMTP Relay]
        - ACID Orders/Invoices  - Staff & Guest Sessions          - Product Images (Prod: Gmail/SMTP)
        - Row-Locked Quotas     - Per-IP Rate Limits                (JPG/PNG/WebP) (Dev/CI: Mailpit)
        - Immutable Audit Logs  - Hashed Email OTPs (10m TTL)
                                - Pub/Sub SSE Fan-Out
                                - Distributed Lock (30m Auto-Cancel Worker)
```

### 1.3 Monorepo Directory Structure
```text
starsglu-cafe/
├── docs/
│   ├── PASS0-DISCOVERY.md
│   ├── PRD.md
│   ├── DESIGN.md
│   ├── Architecture.md
│   ├── RUNBOOK.md                    # Production deployment, cutover, backup/restore drill & rollback runbook
│   └── stories.md
├── frontend/                     # React 19 + Vite + TypeScript + Tailwind/CSS Tokens
│   ├── src/
│   │   ├── styles/tokens.css     # Seeded from docs/DESIGN.md
│   │   ├── surfaces/
│   │   │   ├── customer/         # /, /menu, /checkout, /check-order
│   │   │   ├── cashier/          # /cashier/orders (65%/35% Split-Pane POS + Thermal Print)
│   │   │   └── admin/            # /admin/dashboard, products, coupons, orders, sales, tables, staff
│   │   ├── shared/               # API client, IDR formatters, Rupiah denomination recommender
│   │   └── mocks/                # MSW handlers for Stage 1 @mock Playwright suite
│   ├── tests/
│   │   └── e2e/                  # Playwright POMs, helpers & specs (@mock, @live, @a11y)
├── backend/                      # Node.js 20/22 + Fastify 5 + TypeScript + pg
│   ├── src/
│   │   ├── modules/
│   │   │   ├── auth/             # Login, Redis sessions, RBAC guards, Email-OTP & TOTP 2FA
│   │   │   ├── catalog/          # Categories, Products, Options, MinIO upload, Product Audit
│   │   │   ├── coupons/          # Active coupons, atomic quota consume/restore
│   │   │   ├── orders/           # Stock check, order submit, /check-order, Cashier edit/verify
│   │   │   ├── sales/            # Dashboard KPIs, Rounding Nominal category, PDF/XLSX export + logs
│   │   │   ├── settings/         # Store settings (service charge, universal QR base URL)
│   │   │   └── tables/           # Table registry (T01-T20) & universal /menu QR metadata
│   │   ├── workers/
│   │   │   └── unpaidAutoCancel.ts  # 30-min unpaid expiry worker (Redis distributed lock)
│   │   ├── infra/                # pg pool, redis client, minio/s3 client, smtp mailer, metrics (prom-client)
│   │   └── app.ts, server.ts     # /healthz, /readyz, /metrics, SIGTERM 15s drain
│   ├── tests/
│   │   ├── unit/                 # Node tsx unit tests (idr, pricing, cartStore, totp)
│   │   └── integration/          # Vitest live integration tests (app, migrate, modules/*)
│   └── migrations/               # Versioned SQL migrations (001–010)
├── devops/
│   ├── Dockerfile.backend        # Multi-stage TypeScript build -> non-root Node Alpine (node)
│   ├── Dockerfile.frontend       # Multi-stage Vite build -> unprivileged Nginx Alpine (nginx)
│   ├── Dockerfile.backup         # Pinned Alpine backup image (pg_dump, openssl, mc, UID 1000)
│   ├── nginx.conf                # :8080 SPA fallback, /api/, /media/products/, & SSE proxy, strict CSP/security headers
│   ├── compose.local.yaml        # Stage 2 local stack (PG, Redis --requirepass, MinIO products-only policy, Mailpit)
│   ├── compose.prod-smoke.yaml   # Stage 3 Task 1 isolated production container smoke stack (pinned image tags)
│   ├── compose.ci.yaml           # Stage 3 CI-capsulated /playwright-ci stack
│   ├── helm/starsglu-cafe/       # Helm chart (values-prod.yaml overlay, Deployments, Services, HPA, PDB, snippet-free Ingress, NetworkPolicy, isolated Backup Secret, Migration Job, Backup CronJob, gated PrometheusRule alerts)
│   ├── terraform/                # OpenTofu/Terraform cluster & managed DB/S3 IaC
│   ├── argocd/                   # GitOps Application manifests
│   └── observability/            # Prometheus, Grafana dashboards, Loki, Alertmanager rules
├── .github/workflows/ci.yml      # GitHub Actions CI (verify-app, Trivy container scan, Helm lint/template)
├── .dockerignore
└── AGENTS.md
```

---

## 2. Database Schema Design (PostgreSQL 16)

All primary keys use `UUID DEFAULT gen_random_uuid()`. All timestamps use `TIMESTAMPTZ` (stored in UTC, converted to `Asia/Jakarta` WIB for daily/weekly/monthly reporting). All currency fields use `INTEGER`.

### 2.1 Core Tables

| Table | Key Columns & Constraints | Purpose |
| :--- | :--- | :--- |
| **`staff_users`** | `id (UUID PK)`, `username (TEXT UNIQUE)`, `email (TEXT UNIQUE)`, `phone_number (TEXT)`, `full_name (TEXT)`, `role (ENUM 'ADMIN','CASHIER')`, `password_hash (TEXT Argon2id)`, `status (ENUM 'PENDING_EMAIL_VERIFICATION','ACTIVE','DEACTIVATED')`, `email_verified_at (TIMESTAMPTZ)`, `created_at`, `updated_at` | Authenticated staff accounts; Email-OTP verified before login. |
| **`cafe_tables`** | `id (UUID PK)`, `table_code (TEXT UNIQUE)`, `is_active (BOOLEAN DEFAULT TRUE)`, `created_at` | Seeded `T01`–`T20` (plus `COUNTER` for walk-ins). Metadata only. |
| **`categories`** | `id (UUID PK)`, `name (TEXT UNIQUE)`, `slug (TEXT UNIQUE)`, `display_order (INT)`, `is_active (BOOLEAN)`, `created_at` | Menu categories (`Coffee`, `Non-Coffee`, `Pastries`, etc.). |
| **`products`** | `id (UUID PK)`, `category_id (UUID FK -> categories)`, `name (TEXT)`, `description (TEXT)`, `price_idr (INT CHECK >= 1000)`, `image_key (TEXT)`, `image_url (TEXT)`, `is_available (BOOLEAN DEFAULT TRUE)`, `archived_at (TIMESTAMPTZ NULL)`, `created_at`, `updated_at` | Catalog items with MinIO object key and soft-archive support. |
| **`product_option_groups`** | `id (UUID PK)`, `product_id (UUID FK -> products)`, `name (TEXT)`, `selection_type (ENUM 'SINGLE','MULTIPLE')`, `is_required (BOOLEAN)`, `display_order (INT)` | Structured groups (Temperature, Cup Size, Sugar, Ice, Add-ons). |
| **`product_options`** | `id (UUID PK)`, `group_id (UUID FK -> product_option_groups)`, `name (TEXT)`, `price_delta_idr (INT CHECK >= 0)`, `is_available (BOOLEAN DEFAULT TRUE)`, `display_order (INT)` | Individual modifier choices and integer IDR price deltas. |
| **`coupons`** | `id (UUID PK)`, `code (TEXT UNIQUE)`, `discount_type (ENUM 'PERCENT','FIXED')`, `discount_value (INT CHECK > 0)`, `min_subtotal_idr (INT DEFAULT 0)`, `max_discount_idr (INT NULL)`, `max_uses (INT NULL)`, `used_count (INT DEFAULT 0 CHECK >= 0)`, `starts_at (TIMESTAMPTZ)`, `expires_at (TIMESTAMPTZ)`, `is_active (BOOLEAN DEFAULT TRUE)`, `created_at` | Manual discount coupons with atomic global usage quota. |
| **`orders`** | `id (UUID PK)`, `slip_code (TEXT UNIQUE)`, `receipt_lookup_code (TEXT UNIQUE NULL)`, `source (ENUM 'CUSTOMER_QR','CASHIER_WALK_IN')`, `table_code (TEXT)`, `customer_name (TEXT)`, `order_status (ENUM 'WAITING_PAYMENT','PAID','IN_PROGRESS','READY','COMPLETED','CANCELLED')`, `payment_status (ENUM 'UNPAID','PAID')`, `payment_method (ENUM 'QR','CASH')`, `coupon_id (UUID FK NULL)`, `coupon_code_snapshot (TEXT NULL)`, `subtotal_idr (INT)`, `discount_idr (INT)`, `taxable_idr (INT)`, `tax_idr (INT)`, `pre_rounding_total_idr (INT)`, `rounding_adjustment_idr (INT DEFAULT 0)`, `final_total_idr (INT)`, `cancel_reason (TEXT NULL)`, `idempotency_key (UUID UNIQUE NULL)`, `guest_session_id (TEXT NULL)`, `expires_at (TIMESTAMPTZ)`, `paid_at (TIMESTAMPTZ NULL)`, `created_at`, `updated_at` | Live & historical orders; `receipt_lookup_code` (`SGC-XXXXXXXX`) populated ONLY upon `PAID`. |
| **`order_items`** | `id (UUID PK)`, `order_id (UUID FK -> orders ON DELETE CASCADE)`, `product_id (UUID FK -> products)`, `category_name_snapshot (TEXT)`, `product_name_snapshot (TEXT)`, `unit_base_price_idr (INT)`, `options_snapshot_json (JSONB)`, `unit_total_idr (INT)`, `quantity (INT CHECK BETWEEN 1 AND 20)`, `line_subtotal_idr (INT)`, `optional_request (TEXT NULL)` | Line items (editable strictly while `payment_status = 'UNPAID'`). |
| **`invoices`** | `id (UUID PK)`, `order_id (UUID UNIQUE FK -> orders)`, `invoice_number (TEXT UNIQUE)`, `receipt_lookup_code (TEXT UNIQUE)`, `customer_name (TEXT)`, `table_code (TEXT)`, `payment_method (ENUM 'QR','CASH')`, `subtotal_idr (INT)`, `discount_idr (INT)`, `net_product_sales_idr (INT)`, `tax_11_idr (INT)`, `rounding_nominal_idr (INT)`, `final_total_idr (INT)`, `cash_received_idr (INT NULL)`, `cash_change_idr (INT NULL)`, `payment_reference (TEXT NULL)`, `cashier_user_id (UUID FK -> staff_users)`, `items_snapshot_json (JSONB)`, `issued_at (TIMESTAMPTZ)` | **Strictly immutable** financial record powering Dashboard, Sales, and PDF reports. |

### 2.2 Immutable Audit Log Tables
| Table | Key Columns | Purpose |
| :--- | :--- | :--- |
| **`order_audit_logs`** | `id (UUID PK)`, `order_id (UUID FK)`, `actor_type (ENUM 'GUEST','STAFF','SYSTEM')`, `actor_user_id (UUID NULL)`, `actor_role (TEXT NULL)`, `action (TEXT)`, `before_snapshot_json (JSONB NULL)`, `after_snapshot_json (JSONB NULL)`, `metadata_json (JSONB NULL)`, `created_at (TIMESTAMPTZ)` | Logs order creation, Cashier item edits (before/after diff + timestamp), coupon detachment, payment verification, status transitions, and 30-min auto-cancel. |
| **`product_audit_logs`** | `id (UUID PK)`, `product_id (UUID FK)`, `actor_user_id (UUID FK)`, `actor_role (TEXT)`, `action (TEXT)`, `before_snapshot_json (JSONB NULL)`, `after_snapshot_json (JSONB NULL)`, `created_at (TIMESTAMPTZ)` | Logs product create/update/archive, MinIO image change, and `In-Stock / Sold Out` toggles by Admin or Cashier. |
| **`sales_report_export_logs`** | `id (UUID PK)`, `actor_user_id (UUID FK)`, `period (ENUM 'TODAY','WEEKLY','MONTHLY')`, `filter_snapshot_json (JSONB)`, `invoice_count (INT)`, `total_revenue_idr (INT)`, `total_rounding_nominal_idr (INT)`, `exported_at (TIMESTAMPTZ)` | Immutable audit trail of every Sales PDF report export/download. |

### 2.3 Key Indexes & Transactional Invariants
- `CREATE INDEX idx_orders_status_expires ON orders (order_status, expires_at) WHERE order_status = 'WAITING_PAYMENT';` (fast 30-min auto-cancel scan).
- `CREATE INDEX idx_invoices_issued_at ON invoices (issued_at DESC);` (fast WIB Today/Weekly/Monthly sales aggregation).
- `CREATE UNIQUE INDEX idx_orders_receipt_lookup ON orders (receipt_lookup_code) WHERE receipt_lookup_code IS NOT NULL;`
- **Row-Level Locking (`SELECT ... FOR UPDATE`):** Mandatory on `verify-payment`, `PUT /items`, and `UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 AND (max_uses IS NULL OR used_count < max_uses)`.

---

## 3. API Contract Specification (`/api/v1`)

All JSON error responses follow a uniform envelope: `{ "error": { "code": "ERROR_CODE", "message": "Human readable message", "details": {} } }`.

### 3.1 Public Customer Endpoints (Account-Free)
| Method & Path | Auth / Rate Limit | Purpose & Key Responses |
| :--- | :--- | :--- |
| `GET /api/v1/menu` | Public (issues `guest_session_id` cookie, 2h sliding TTL) | Returns active categories, products (with MinIO `image_url`, `is_available`, option groups/options), and active `cafe_tables`. Supports `?q=&category=&inStock=&tag=&sort=`. |
| `GET /api/v1/coupons/active` | Public | Returns active, non-expired, quota-remaining coupons for manual customer inspection. |
| `POST /api/v1/cart/validate-stock` | Public | Live stock check on `Proceed to Payment`. Returns `200 { valid: true }` or `409 ITEM_SOLD_OUT` with `unavailable_items[]`. |
| `POST /api/v1/orders` | Public (`Idempotency-Key` UUID; max 2 active `WAITING_PAYMENT` per IP/session → `429`) | Validates stock, atomically consumes coupon quota, computes post-discount `11%` tax, commits `WAITING_PAYMENT` order (`expires_at = +30m`), broadcasts SSE, returns `201` with UUID `order_id` & `slip_code`. |
| `GET /api/v1/orders/lookup/:receiptCode` | Public (Redis rate limit: 15 failed lookups / 10m per IP → `429`) | Returns `200` ONLY for `PAID`/`IN_PROGRESS`/`READY`/`COMPLETED` orders matching `SGC-XXXXXXXX`. Returns uniform `404 ORDER_NOT_FOUND` for unpaid/cancelled/unknown IDs. |

### 3.2 Staff Authentication & Cashier POS Endpoints (`/cashier/*`)
| Method & Path | Auth / Role | Purpose & Key Responses |
| :--- | :--- | :--- |
| `POST /api/v1/auth/login` | Public (Rate-limited) | Verifies Argon2id password & `status === 'ACTIVE'` (`403 EMAIL_NOT_VERIFIED` if pending OTP), creates Redis session (`12h` sliding TTL), sets `httpOnly; SameSite=Lax` cookie. |
| `POST /api/v1/auth/logout` | `CASHIER`, `ADMIN` | Deletes Redis session and clears cookie. |
| `GET /api/v1/auth/me` | `CASHIER`, `ADMIN` | Returns authenticated staff profile & role. |
| `GET /api/v1/cashier/orders` | `CASHIER`, `ADMIN` | Lists active queue (`WAITING_PAYMENT`, `PAID`, `IN_PROGRESS`, `READY`, `COMPLETED` today WIB). |
| `GET /api/v1/cashier/orders/stream` | `CASHIER`, `ADMIN` | Server-Sent Events (SSE) stream backed by Redis Pub/Sub (`orders:events` channel) delivering new orders, edits, payment confirmations, and auto-cancellations `< 2s`. |
| `POST /api/v1/cashier/orders/walk-in` | `CASHIER`, `ADMIN` | Creates counter walk-in order (`source = 'CASHIER_WALK_IN'`). |
| `PUT /api/v1/cashier/orders/:orderId/items` | `CASHIER`, `ADMIN` | Edits `WAITING_PAYMENT` order items/table/name/coupon (`409 ORDER_IMMUTABLE` if paid). Auto-revalidates coupon min spend (detaches & restores quota if ineligible), recalculates `11%` tax, logs `ORDER_EDITED_BY_CASHIER` diff. |
| `POST /api/v1/cashier/orders/:orderId/verify-payment` | `CASHIER`, `ADMIN` | Requires `availability_confirmed: true`. Applies optional `Rp 500` Cash rounding (`Dibuletin` Yes/No), validates manual `cash_received_idr >= final_total_idr`, generates `SGC-XXXXXXXX` & `INV-YYYYMMDD-XXXXXX`, inserts immutable `invoices` row, locks order as `PAID`. |
| `PATCH /api/v1/cashier/orders/:orderId/status` | `CASHIER`, `ADMIN` | Transitions `PAID → IN_PROGRESS → READY → COMPLETED` (`409 PAYMENT_REQUIRED` if `WAITING_PAYMENT`), or `WAITING_PAYMENT → CANCELLED` (requires `cancel_reason`, restores coupon quota). |
| `PATCH /api/v1/cashier/products/:productId/availability` | `CASHIER`, `ADMIN` | Quick `In-Stock / Sold Out` toggle; logs `PRODUCT_AVAILABILITY_TOGGLED` in `product_audit_logs`. |

### 3.3 Admin Back-Office Endpoints (`/admin/*` — Strictly `ADMIN` Role; `CASHIER` → `403`)
| Method & Path | Purpose |
| :--- | :--- |
| `GET /api/v1/admin/dashboard?range=30d` | Returns `total_revenue_idr`, standalone `total_rounding_nominal_idr`, `total_products`, `all_time_completed_orders`, `revenue_series[]`, `revenue_by_category[]` (including dedicated `Rounding Nominal` category), `top_products[]`, `recent_orders[]`. |
| `GET/POST/PUT/DELETE /api/v1/admin/products` | Full Product, Category & Option Group CRUD + soft-archive; writes `product_audit_logs`. |
| `POST /api/v1/admin/products/:id/image` | `multipart/form-data` upload (`JPG/PNG/WebP`, `<= 2MB`, magic-byte verified) → streams to MinIO/S3 with UUID key. |
| `GET /api/v1/admin/products/:id/audit` | Returns chronological `product_audit_logs`. |
| `GET/POST/PUT/PATCH /api/v1/admin/coupons` | Coupon CRUD + live `used_count / max_uses` tracking. |
| `GET /api/v1/admin/orders` & `GET /api/v1/admin/orders/:id/audit` | Filterable all-status order archive + complete `order_audit_logs` timeline. |
| `GET /api/v1/admin/sales?period=TODAY\|WEEKLY\|MONTHLY` | WIB sales summary with standalone `total_rounding_nominal_idr` AND `Rounding Nominal` category row joined into `total_revenue_idr`. |
| `POST /api/v1/admin/sales/export-pdf` & `GET /api/v1/admin/sales/export-history` | Generates `application/pdf` report (via Playwright/PDFKit) and atomically inserts/reads `sales_report_export_logs`. |
| `GET/POST/PATCH /api/v1/admin/tables` | Manages `T01`–`T20` and returns universal QR target `<BASE_URL>/menu`. |
| `GET/POST /api/v1/admin/staff`, `POST /api/v1/admin/staff/:id/verify-otp`, `POST /api/v1/admin/staff/:id/resend-otp`, `PATCH /api/v1/admin/staff/:id/status` | Staff onboarding with password complexity enforcement, real 6-digit Email OTP via SMTP (hashed in Redis, 10m TTL, max 5 attempts, 60s resend cooldown), and instant Redis session revocation on deactivation (`409 CANNOT_SELF_DEACTIVATE` on self). |

---

## 4. Core Domain Algorithms & Background Workers

### 4.1 Deterministic Rupiah Denomination Change Recommender (Cashier POS)
Executed client-side for instant feedback as the Cashier manually types `cash_received_idr` (and mirrored server-side on invoice response):
- Denominations array: `[100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100]`.
- Greedy algorithm iterates descending: `count = Math.floor(remaining / denom)`; if `count > 0`, push `{ denomination: denom, count }` and `remaining = remaining % denom`.
- If `Dibuletin: No` leaves a `remaining` between `1` and `99` Rupiah, return `unbreakable_remainder_idr: remaining` so the Cashier sees it transparently.

### 4.2 30-Minute Unpaid Auto-Cancellation Worker
- Runs inside the backend process (or dedicated Cron/worker loop) every `30 seconds`.
- Acquires a Redis distributed lock (`SET lock:unpaid-auto-cancel <pod-id> NX EX 25`) so only **1 replica** executes per tick across `replicas: 2+` Kubernetes pods.
- Selects `WAITING_PAYMENT` orders where `expires_at <= NOW()` (`FOR UPDATE SKIP LOCKED`), marks `CANCELLED` (`AUTO_CANCELLED_UNPAID_30M`), restores coupon `used_count - 1`, writes `order_audit_logs` (`actor_type = 'SYSTEM'`), and publishes `ORDER_AUTO_CANCELLED` to Redis Pub/Sub `orders:events`.

---

## 5. Security, Observability & Kubernetes Deployment (`5B`)

### 5.1 Security & Secrets Management
- **Passwords:** Minimum 8 chars with at least 1 uppercase, 1 lowercase, 1 digit, and 1 symbol; hashed with `Argon2id`.
- **OTP Storage:** 6-digit OTPs are never stored in plaintext; stored as `SHA-256(otp + server_pepper)` in Redis key `staff:otp:<userId>` (`EX 600`) with attempt counter `staff:otp:attempts:<userId>` (max `5`).
- **SMTP:** Production injects `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (e.g., Gmail App Password or transactional SMTP) via Kubernetes Secret. Local Stage 2 & CI Stage 3 route SMTP to **Mailpit** (`mailpit:1025`, HTTP API `:8025`) for automated E2E OTP verification.
- **Container & Runtime Hardening:** Non-root UID `1000`/`101`, `automountServiceAccountToken: false` on all Pods, read-only root filesystem, dropped Linux capabilities, production `REDIS_URL` password enforcement (`validateRuntimeConfig()` + Helm `secret.yaml`), and CI **Trivy** scan failing on any `CRITICAL` or fixable `HIGH` CVE across `backend`, `frontend`, and `backup` images.

### 5.2 Kubernetes, Helm & SRE Stack
- **Helm Chart (`devops/helm/starsglu-cafe/`):**
  - `frontend`: `replicas: 2`, HPA (`min: 2, max: 6`, CPU `70%`), `PodDisruptionBudget (minAvailable: 1)`.
  - `backend`: `replicas: 2`, HPA (`min: 2, max: 8`, CPU `70%`), `PodDisruptionBudget (minAvailable: 1)`, liveness `/healthz`, readiness `/readyz` (verifies PG + Redis + MinIO), `SIGTERM` `15s` graceful drain.
  - `Ingress`: Nginx Ingress Controller with **Cert-Manager** TLS (`Let's Encrypt`), snippet-free `upstream-vhost` locking, optional cluster controller `ConfigMap` (`ingressControllerConfig.create: false` by default), split edge rate limits (`25` RPS on `/api`, `100` RPS on `/` and `/media/products`), `/media/products(/|$)(.*)` rewrite to MinIO `:9000`, and SSE proxy buffering disabled (`proxy-buffering: "off"`, `proxy-read-timeout: "3600"` for `/api/v1/cashier/orders/stream`).
  - `NetworkPolicy` & Least-Privilege Workloads: Default-deny + parameterized `dataStores.{postgres,redis,minio}` selectors, scoped DNS (`dnsNamespace`) and SMTP (`smtpEgressCidr`) egress, `ingressNamespace` allowed to MinIO `:9000`, `migration-job` receiving only `NODE_ENV` + `DATABASE_URL`, and `backup-cronjob` (`HOME=/tmp`, `mc --config-dir /tmp/.mc`, `openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt` + `.sha256` checksum) isolated to `starsglu-cafe-backup-secret`.
  - Production Overlay, Alerts & Runbook: `values-prod.yaml` wires `starsglu-cafe-secret` / `starsglu-cafe-backup-secret`, pinned production tags, narrowed `smtpEgressCidr` and `dataStores` selectors, and `ingressControllerConfig` topology docs; `templates/prometheus-rules.yaml` (`monitoring.prometheusRule.create: false` by default) defines `StarsGluBackendDown`, `StarsGluBackendReadinessDegraded`, `StarsGluHigh5xxRate`, `StarsGluOrderLookupFailureSpike`, `StarsGluHighUnpaidAutoCancelAnomaly`, and `StarsGluBackupCronJobFailed`; `docs/RUNBOOK.md` documents pre-flight secret generation, TLS/`ingress-nginx` setup, Helm cutover, post-deploy smoke checks, encrypted restore drill, and `helm rollback`.
- **IaC & GitOps:** **OpenTofu / Terraform** (`devops/terraform/`) provisions cluster/DB/S3 resources; **Argo CD** (`devops/argocd/`) reconciles Helm releases declaratively.
- **Observability & Backups:**
  - **Prometheus `/metrics` (`backend/src/infra/metrics.ts`):** Exposes a dedicated `prom-client` `Registry` at `GET /metrics` (`text/plain; version=0.0.4; charset=utf-8`, rate-limit exempt and unexposed on external Ingress) with default Node.js process metrics, `http_request_duration_seconds` (`method`, `route`, `status_code` labels with unmatched paths normalized to `'unmatched'`), `orders_auto_cancelled_total` (`backend/src/workers/unpaidAutoCancel.ts`), and `order_lookup_failures_total` (`backend/src/modules/orders/orders.service.ts`), aligned with `templates/prometheus-rules.yaml` (`StarsGluHigh5xxRate`, `StarsGluOrderLookupFailureSpike`, `StarsGluHighUnpaidAutoCancelAnomaly`). *(OpenTelemetry tracing remains deferred until collector rollout.)*
  - **Grafana** dashboards + **Loki** structured JSON logs (Pino) + **Alertmanager** (5xx spike, DB/Redis down, high auto-cancel anomaly).
  - **Backups:** Kubernetes `CronJob` running daily `pg_dump` compressed and encrypted to S3/MinIO backup bucket with documented restore verification drill.

---

## 6. Stage 2.5 (V1.1 Stabilization & Delta Architecture)

- **Additive Schema Migration (`002_stage25_delta.sql`):**
  - Extends `staff_role` ENUM with `'DEVELOPER'`.
  - Adds `store_settings` singleton table (`id INTEGER PRIMARY KEY CHECK (id = 1)`, `service_charge_idr INTEGER NOT NULL DEFAULT 2000 CHECK (service_charge_idr >= 0)`, `updated_by`, `updated_at`).
  - Adds `service_charge_idr INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_idr >= 0)` to `orders` and `invoices`.
  - Adds `TAKE_AWAY` to `cafe_tables` (excluded alongside `COUNTER` from guest `/api/v1/menu` table list).
  - Adds `terms_description TEXT` and `conditions_json JSONB NOT NULL DEFAULT '[]'::jsonb` to `coupons` for Batch 2.5B category/product min-qty rules.
- **3-Tier RBAC (`C1` — Implemented in Batch 2.5A):**
  - `CASHIER` → `requireStaffRole(['CASHIER', 'DEVELOPER'])` on `/api/v1/cashier/*`; `ADMIN` → `403 FORBIDDEN`.
  - `ADMIN` → `requireStaffRole(['ADMIN', 'DEVELOPER'])` on `/api/v1/admin/*`; `CASHIER` → `403 FORBIDDEN`; `ADMIN` mutations targeting `DEVELOPER` accounts return `403 FORBIDDEN`.
  - `DEVELOPER` → Full access across `/api/v1/cashier/*`, `/api/v1/admin/*`, and `/api/v1/auth/*`.
- **15-Minute Sliding Idle Timeout (`E1` — Implemented in Batch 2.5A):**
  - Redis stores `lastActivityAt` on each staff session (`staff:session:<sid>`) and `staff:session:idle:<sid>` (or checks `Date.now() - lastActivityAt > idleTimeoutMs`) with `STAFF_IDLE_TIMEOUT_SECONDS` (default `900`).
  - Authenticated non-SSE requests refresh the idle timestamp; expired sessions delete the Redis key, clear `starsglu_staff_sid`, and return `401` (`error.code = 'SESSION_IDLE_TIMEOUT'`).
- **Locked Upcoming Deltas:** `B1` Service Charge + separated Government PB1 Tax Payable (`Batch 2.5B`), `A1` unified 6-char `SGC-XXXXXX` immediate tracking (`Batch 2.5C`), and `D1` strict URL/param canonicalization (`Batch 2.5C`).