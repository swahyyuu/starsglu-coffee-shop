# StarsGlu Cafe

**StarsGlu Cafe** is a full-stack, in-store QR ordering, split-pane Cashier POS, and Admin back-office platform built for Indonesian cafe operations (`Asia/Jakarta` WIB `UTC+7` and strict integer IDR `Rp` pricing).

---

## Project Overview & Features

- **Customer QR Menu & Order Tracking (`/`, `/menu`, `/checkout`, `/check-order`):**
  - 100% account-free guest ordering via a universal Cafe QR or table QR (`/menu?table=T01`).
  - Search with accessible autocomplete, category filters, stock-only/temperature chips, 6-per-page pagination, and customizable option drawers (temperature, cup size, sugar, ice, add-ons, and customer notes).
  - Tab-isolated 2-hour guest cart (`sessionStorage`), live stock validation before checkout, manual coupon picker with unmet-condition explanations, and daily-resetting QRIS unique payment codes (`+Rp 001–199`).
  - Unified `SGC-XXXXXX` tracking code minted at order creation for real-time order status polling from `WAITING_PAYMENT` through `COMPLETED`.
- **Cashier Live POS & SSE Order Board (`/cashier/orders`):**
  - Split-pane workspace (`65%` queue/catalog + `420px` docked receipt & payment panel) synced in `< 2s` via Server-Sent Events (SSE) backed by Redis Pub/Sub.
  - Edit `WAITING_PAYMENT` orders (items, table/take-away destination, customer name, coupons with automatic minimum-spend revalidation), cancel unpaid orders with quota restoration, and toggle product availability (`In Stock` / `Out of Stock`).
  - Face-to-face availability confirmation gate, `QRIS` vs `Cash` payment verification, optional `Rp 500` round-up cash rounding (**"Dibuletin"**), deterministic Rupiah denomination change recommender, and `58mm`/`80mm` thermal receipt printing.
  - Background worker (`30s` tick with Redis distributed lock) automatically cancels unpaid orders older than `30 minutes` and restores coupon quotas.
- **Admin Catalog, Coupons, Sales & Tables (`/admin/*`):**
  - **Dashboard:** WIB revenue analytics separating **Net Shop Revenue** (`Net Product Sales + Service Charge + Rounding Nominal`), **11% PB1 Government Tax Payable**, and **QRIS Unique Payment Codes**.
  - **Products & Categories:** Full product/option-group CRUD, magic-byte-verified image uploads (`<= 2MB` JPG/PNG/WebP) streamed straight to MinIO/S3, and human-readable product audit history.
  - **Coupons & Tables:** Percentage/fixed coupons with structured T&C rules and atomic row-locked quotas; table registry (`T01`–`T20`) with editable Universal QR base URL and per-table QR generation.
  - **Orders & Sales Reports:** Completed/cancelled order archive with diff audit timelines, date-filtered **PDF** (`.pdf`) and **Excel** (`.xlsx`) sales exports, and manual Service Charge configuration.
- **Developer RBAC, 2FA & Audit Logs (`/admin/staff`, `/admin/sales`):**
  - Three-tier RBAC (`DEVELOPER`, `ADMIN`, `CASHIER`) with Argon2id password hashing and role-aware sliding inactivity auto-logout (`60 min` Cashier, `15 min` Admin/Developer).
  - Staff onboarding via 6-digit **Email OTP** (Mailpit locally, SMTP in production) stored as `SHA-256(otp + OTP_PEPPER)` in Redis.
  - Opt-in **RFC 6238 Google Authenticator TOTP 2FA** (AES-256-GCM encrypted secrets at rest + 8 hashed single-use backup codes).
  - `DEVELOPER`-restricted Sales Export History Audit and Staff Security Audit trails with multi-facet WIB date filtering, plus immutable Order, Product, and Coupon audit logs.
- **Observability & Operations (`/healthz`, `/readyz`, `/metrics`):**
  - Liveness (`/healthz`), dependency readiness (`/readyz` checking PostgreSQL, Redis, and MinIO), and Prometheus `/metrics` (`http_request_duration_seconds`, `orders_auto_cancelled_total`, `order_lookup_failures_total`, plus Node.js process metrics).

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Shared Contracts** | TypeScript 5.8, Zod 4 (`@starsglu/contracts` — DTOs, schemas, integer IDR pricing, WIB dates, TOTP/QR SVG helpers) |
| **Frontend** | React 19, Vite 6, TypeScript 5.8, Tailwind CSS v4 (`tokens.css`), React Router v7, Recharts, Lucide Icons, `qrcode.react`, MSW v2 |
| **Backend** | Node.js 20+, Fastify 5, `pg` (PostgreSQL 16), `ioredis` (Redis 7), `argon2`, `@aws-sdk/client-s3` (MinIO/S3), `nodemailer`, `pdfkit`, `write-excel-file`, `prom-client` |
| **Testing** | Node `--test` (`tsx`), Vitest 3, Playwright + `@axe-core/playwright` (WCAG 2.1 AA) |
| **Containers & K8s** | Docker (multi-stage non-root Alpine & `nginxinc/nginx-unprivileged`), Docker Compose, Kubernetes, Helm v3, Cert-Manager, `ingress-nginx` |

---

## Prerequisites

Install the following tools before running the project:

- **Node.js 20+** (Node 20 LTS or 22 LTS) and **npm**
- **Docker Desktop** (Windows/macOS) or **Docker Engine + Docker Compose v2** (Linux)
- *(Optional, for Option C)* **Kubernetes** cluster (e.g., Docker Desktop Kubernetes, `kind`, or a managed cluster), **Helm v3**, **`kubectl`**, and **`openssl`**

---

## Option A — Quick Start Locally with Docker Compose (Recommended)

This is the fastest way to run the full application locally with live PostgreSQL, Redis, MinIO, Mailpit, hot-reloading backend API, and live frontend.

### Step 1: Clone the Repository & Create `.env`

```bash
git clone <your-repo-url> starsglu-cafe
cd starsglu-cafe
```

Copy `.env.example` to `.env`:

- **macOS / Linux (bash/zsh):**
  ```bash
  cp .env.example .env
  ```
- **Windows (PowerShell):**
  ```powershell
  Copy-Item .env.example .env
  ```

> **Out-of-the-box local defaults:** `.env.example` is pre-configured with local development credentials that match `devops/compose.local.yaml` (`starsglu_dev_password`, `starsglu_redis_dev_password`, `starsglu_minio_dev_password`, Mailpit on `localhost:1025`/`8025`, `OTP_PEPPER`, and a dev fallback when `TOTP_ENCRYPTION_KEY` is blank). You do **not** need any external accounts or private keys to run locally.
>
> If you want to generate your own random `OTP_PEPPER` or 32-byte `TOTP_ENCRYPTION_KEY`:
> ```bash
> openssl rand -hex 32
> # Or with Node.js:
> node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
> ```
> *(In `NODE_ENV=production`, strong non-placeholder values for `OTP_PEPPER`, `TOTP_ENCRYPTION_KEY`, `DATABASE_URL`, `REDIS_URL`, `MINIO_ROOT_PASSWORD`, and `SMTP_*` are strictly enforced at startup.)*

### Step 2: Start PostgreSQL, Redis, MinIO, and Mailpit

```bash
docker compose -f devops/compose.local.yaml up -d
```

This starts and initializes:
- **PostgreSQL 16** on `127.0.0.1:5432`
- **Redis 7** (password-protected) on `127.0.0.1:6379`
- **MinIO (S3-compatible object storage)** on `127.0.0.1:9000` (API) & `127.0.0.1:9001` (Web Console), with `minio-init` creating the `starsglu-media` bucket and public read policy for `products/`
- **Mailpit** on `127.0.0.1:1025` (SMTP) & `127.0.0.1:8025` (Web UI for staff Email-OTP codes)

Wait a few seconds until all containers are healthy (`docker compose -f devops/compose.local.yaml ps`).

### Step 3: Install Dependencies, Build Shared Contracts, Migrate & Seed

Run from the repository root:

```bash
npm --prefix shared ci
npm --prefix backend ci
npm --prefix frontend ci

npm --prefix shared run build
npm --prefix backend run migrate
npm --prefix backend run seed
```

### Step 4: Start Backend & Frontend

Open **two terminal windows** at the repository root:

- **Terminal 1 — Start Backend API (`http://localhost:3000`):**
  ```bash
  npm --prefix backend run dev
  ```
- **Terminal 2 — Start Frontend (`http://localhost:5173`) in Live Mode:**
  - **macOS / Linux (bash/zsh):**
    ```bash
    VITE_USE_MOCKS=false npm --prefix frontend run dev
    ```
  - **Windows (PowerShell):**
    ```powershell
    $env:VITE_USE_MOCKS = 'false'
    npm --prefix frontend run dev
    ```

### Local URLs & Seeded Demo Accounts

Once both servers are running, open these URLs in your browser:

- **Customer Landing & QR Menu:** `http://localhost:5173` and `http://localhost:5173/menu`
- **Customer Order Tracker:** `http://localhost:5173/check-order`
- **Staff Login (Cashier / Admin / Developer):** `http://localhost:5173/login`
- **Backend Health & Readiness:** `http://localhost:3000/healthz` and `http://localhost:3000/readyz`
- **Mailpit Inbox (Staff Email-OTP codes):** `http://127.0.0.1:8025`
- **MinIO Console:** `http://127.0.0.1:9001` (User: `starsglu_minio`, Password: `starsglu_minio_dev_password`)

**Seeded Demo Staff Accounts (Development Only):**

> **Note:** Seeded accounts boot with Google Authenticator 2FA disabled (`totp_enabled = false`) for immediate local login. You can opt-in to 2FA anytime from **Admin → Staff → `⋮` → Setup / Enable 2FA**.

| Role | Username | Email | Password | Access |
| :--- | :--- | :--- | :--- | :--- |
| `DEVELOPER` | `developer` | `developer@starsglu.id` | `StarsGluDev#2026` | Full access (Cashier POS + Admin + Audit Logs) |
| `ADMIN` | `admin` | `admin@starsglu.id` | `StarsGluAdmin#2026` | Admin Back-Office (`/admin/*`) |
| `CASHIER` | `cashier` | `cashier@starsglu.id` | `StarsGluCashier#2026` | Cashier Split-Pane POS (`/cashier/orders`) |

---

## Option B — Full Production-Like Container Smoke Stack (`compose.prod-smoke.yaml`)

Use `devops/compose.prod-smoke.yaml` to build and run the hardened multi-stage containers (`devops/Dockerfile.backend` as non-root `node` and `devops/Dockerfile.frontend` as non-root `nginx` on `:8080`) with `read_only: true`, `cap_drop: ALL`, `NODE_ENV=production`, and Nginx reverse proxying.

> **Port check:** Stop any local stack using port `3000` (`compose.local.yaml` uses `5432`/`6379`/`9000`, while `compose.prod-smoke.yaml` binds `127.0.0.1:3000` and `127.0.0.1:8080`).

1. **Build and start the full container stack:**
   ```bash
   docker compose -f devops/compose.prod-smoke.yaml up -d --build --wait
   ```
2. **Run database migrations (and optional demo seed) inside the backend container:**
   ```bash
   docker compose -f devops/compose.prod-smoke.yaml exec backend node dist/infra/migrate.js
   docker compose -f devops/compose.prod-smoke.yaml exec backend node dist/infra/seed.js
   ```
3. **Verify in your browser or terminal:**
   - App (Frontend + `/api/` + `/media/products/` via Nginx): `http://127.0.0.1:8080`
   - Backend Health & Readiness: `http://127.0.0.1:3000/healthz` and `http://127.0.0.1:3000/readyz`
4. **Stop and clean up volumes when finished:**
   ```bash
   docker compose -f devops/compose.prod-smoke.yaml down -v
   ```

---

## Option C — Deploying to Kubernetes with Helm (`devops/helm/starsglu-cafe`)

The Helm chart enforces non-root containers, read-only root filesystems, dropped capabilities, `NetworkPolicy` isolation, `PodDisruptionBudget`, HPA autoscaling, pre-upgrade DB migration Jobs, SSE-safe Ingress routing, and encrypted PostgreSQL backup CronJobs. For full production cutover, `ingress-nginx` controller tuning, Cert-Manager setup, Prometheus alerts, and rollback procedures, see [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

### Step 1: Create Namespace & Out-of-Band Kubernetes Secrets

Never commit real credentials to `values*.yaml`. Generate strong secrets and create two isolated Kubernetes `Secret` objects (`starsglu-cafe-secret` for the app/migrations and `starsglu-cafe-backup-secret` for the backup CronJob):

```bash
kubectl create namespace starsglu-cafe --dry-run=client -o yaml | kubectl apply -f -
kubectl label namespace starsglu-cafe kubernetes.io/metadata.name=starsglu-cafe --overwrite

export OTP_PEPPER="$(openssl rand -hex 32)"
export TOTP_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export BACKUP_ENCRYPTION_PASSPHRASE="$(openssl rand -base64 32)"

kubectl -n starsglu-cafe create secret generic starsglu-cafe-secret \
  --from-literal=DATABASE_URL="postgresql://<pg_user>:<pg_password>@<pg_host>:5432/starsglu?sslmode=require" \
  --from-literal=REDIS_URL="rediss://:<redis_password>@<redis_host>:6379" \
  --from-literal=OTP_PEPPER="$OTP_PEPPER" \
  --from-literal=TOTP_ENCRYPTION_KEY="$TOTP_ENCRYPTION_KEY" \
  --from-literal=MINIO_ROOT_USER="<minio_app_user>" \
  --from-literal=MINIO_ROOT_PASSWORD="<minio_app_password>" \
  --from-literal=SMTP_USER="<smtp_username>" \
  --from-literal=SMTP_PASS="<smtp_app_password>" \
  --dry-run=client -o yaml | kubectl apply -f -

kubectl -n starsglu-cafe create secret generic starsglu-cafe-backup-secret \
  --from-literal=BACKUP_S3_ACCESS_KEY="<backup_writer_access_key>" \
  --from-literal=BACKUP_S3_SECRET_KEY="<backup_writer_secret_key>" \
  --from-literal=BACKUP_ENCRYPTION_PASSPHRASE="$BACKUP_ENCRYPTION_PASSPHRASE" \
  --dry-run=client -o yaml | kubectl apply -f -
```

### Step 2: Provision TLS Secret

- **Automated TLS (Cert-Manager):** Ensure your `ClusterIssuer` (e.g., `letsencrypt-prod` in `values-prod.yaml`) is ready; Cert-Manager will populate `starsglu-cafe-tls`.
- **Manual / Local TLS Secret:** Create `starsglu-cafe-tls` directly from your certificate/key pair:
  ```bash
  kubectl -n starsglu-cafe create secret tls starsglu-cafe-tls \
    --cert=path/to/tls.crt \
    --key=path/to/tls.key
  ```

### Step 3: Deploy with `helm upgrade --install`

Review `devops/helm/starsglu-cafe/values-prod.yaml` (image tags, domain hostnames, `dataStores` selectors, and `networkPolicy.smtpEgressCidr`), validate with `helm lint`, and deploy:

```bash
helm lint devops/helm/starsglu-cafe -f devops/helm/starsglu-cafe/values-prod.yaml

helm upgrade --install starsglu-cafe devops/helm/starsglu-cafe \
  --namespace starsglu-cafe \
  --create-namespace \
  -f devops/helm/starsglu-cafe/values-prod.yaml \
  --wait \
  --timeout 10m
```

*(For local Docker Desktop Kubernetes evaluation, see `devops/helm/starsglu-cafe/values-windows.yaml`.)*

### Step 4: Verify `/healthz`, `/readyz`, and Encrypted Backups

```bash
# Confirm rollout status
kubectl -n starsglu-cafe rollout status deployment/starsglu-cafe-backend --timeout=5m
kubectl -n starsglu-cafe rollout status deployment/starsglu-cafe-frontend --timeout=5m

# Verify liveness and dependency readiness
kubectl -n starsglu-cafe exec deploy/starsglu-cafe-backend -- \
  node -e "fetch('http://127.0.0.1:3000/healthz').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })"

kubectl -n starsglu-cafe exec deploy/starsglu-cafe-backend -- \
  node -e "fetch('http://127.0.0.1:3000/readyz').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })"

# Trigger an on-demand encrypted PostgreSQL backup (AES-256-CBC + PBKDF2 + SHA-256)
kubectl -n starsglu-cafe create job --from=cronjob/starsglu-cafe-pg-backup starsglu-backup-manual-$(date +%Y%m%d%H%M)
```

See [`docs/RUNBOOK.md`](docs/RUNBOOK.md) for the complete encrypted backup download, checksum verification, decryption, and isolated restore verification drill.

---

## Running Automated Tests

### 1. Typecheck, Lint & Build

```bash
npm --prefix shared run typecheck && npm --prefix shared run lint -- --max-warnings=0 && npm --prefix shared run build
npm --prefix backend run typecheck && npm --prefix backend run lint -- --max-warnings=0 && npm --prefix backend run build
npm --prefix frontend run typecheck && npm --prefix frontend run lint -- --max-warnings=0 && npm --prefix frontend run build
```

### 2. Backend Unit Tests (`test:unit`)

Runs pure unit tests (IDR math, pricing, cart store, TOTP, runtime config security, and Prometheus metrics) with no external services required:

```bash
npm --prefix backend run test:unit
```

### 3. Backend Integration Tests (`test:integration`)

Requires `devops/compose.local.yaml` running and migrations applied (`npm --prefix backend run migrate`):

```bash
npm --prefix backend run test:integration
```

### 4. Frontend Playwright E2E — Mocked (`@mock`) & Accessibility (`@a11y`)

Uses built-in MSW mocks (no backend or Docker required; first install Playwright browsers if needed via `npx --prefix frontend playwright install chromium`):

```bash
npm --prefix frontend run test:e2e:mock
npm --prefix frontend run test:e2e:a11y
```

### 5. Frontend Playwright E2E — Full Live Stack (`@live`)

Runs end-to-end journeys and concurrency tests against real PostgreSQL, Redis, MinIO, Mailpit, the Fastify backend (`:3000`), and Vite (`VITE_USE_MOCKS=false` on `:5173`).

With `devops/compose.local.yaml`, `npm --prefix backend run dev`, and `VITE_USE_MOCKS=false npm --prefix frontend run dev` running:

- **macOS / Linux (bash/zsh):**
  ```bash
  USE_MOCKS=false npm --prefix frontend run test:e2e:live
  ```
- **Windows (PowerShell):**
  ```powershell
  $env:USE_MOCKS = 'false'
  npm --prefix frontend run test:e2e:live
  ```

## Engineering & Development Workflow

This project was built using **Google Antigravity** through a structured, spec-driven AI-assisted engineering workflow:

- **Spec-First Architecture:** Locked product requirements, system contracts, UI design system, and agent rules (`docs/`, `AGENTS.md`) before implementation.
- **Test-Verified Delivery:** Validated across backend unit/integration tests, mocked and live Playwright end-to-end suites, and GitHub Actions CI.
- **Security & DevOps Hardening:** Audited across multiple static security passes, Trivy container CVE gates, RBAC + 2FA controls, Helm deployment manifests, and encrypted backup/restore drills.