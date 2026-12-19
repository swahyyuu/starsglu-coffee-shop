# StarsGlu Cafe

**StarsGlu Cafe** is a full-stack, in-store QR ordering, split-pane Cashier POS, and Admin back-office platform built for Indonesian cafe operations (`Asia/Jakarta` WIB `UTC+7` and strict integer IDR `Rp` pricing).

---

## 1. Project Overview & Tech Stack

### Core Capabilities

- **Customer QR Menu & Order Tracking (`/`, `/menu`, `/checkout`, `/check-order`):**
  - 100% account-free guest ordering via a universal Cafe QR or table QR (`/menu?table=T01`).
  - Search with accessible autocomplete, category filters, stock-only/temperature chips, pagination, and customizable option drawers (temperature, cup size, sugar, ice, add-ons, and notes).
  - Tab-isolated 2-hour guest cart (`sessionStorage`), live stock checks before checkout, manual coupon picker with unmet-condition feedback, and daily-resetting QRIS unique payment codes (`+Rp 001–199`).
  - Unified `SGC-XXXXXX` tracking code minted at order creation for live status polling from `WAITING_PAYMENT` through `COMPLETED`.
- **Cashier Live POS & SSE Order Board (`/cashier/orders`):**
  - Split-pane workspace (`65%` queue/catalog + `420px` docked receipt & payment panel) synced in `< 2s` via Server-Sent Events (SSE) backed by Redis Pub/Sub.
  - Edit `WAITING_PAYMENT` orders, cancel unpaid orders with coupon quota restoration, and toggle product availability (`In Stock` / `Out of Stock`).
  - `QRIS` vs `Cash` payment verification, optional `Rp 500` round-up cash rounding (**"Dibuletin"**), Rupiah denomination change recommender, and `58mm`/`80mm` thermal receipt printing.
  - Background worker (`30s` tick with Redis distributed lock) automatically cancels unpaid orders older than `30 minutes` and restores coupon quotas.
- **Admin Catalog, Coupons, Sales & Tables (`/admin/*`):**
  - **Dashboard:** WIB revenue analytics separating **Net Shop Revenue** (`Net Product Sales + Service Charge + Rounding Nominal`), **11% PB1 Government Tax Payable**, and **QRIS Unique Payment Codes**.
  - **Products & Categories:** Full product/option-group CRUD, magic-byte-verified image uploads (`<= 2MB` JPG/PNG/WebP) streamed directly to MinIO/S3, and product audit history.
  - **Coupons & Tables:** Percentage/fixed coupons with atomic row-locked quotas, table registry (`T01`–`T20`), editable Universal QR base URL, and per-table QR codes.
  - **Orders & Sales Reports:** Completed/cancelled order archive, date-filtered **PDF** (`.pdf`) and **Excel** (`.xlsx`) exports, and manual Service Charge settings.
- **RBAC, 2FA & Audit Logs (`/admin/staff`, `/admin/sales`):**
  - Three-tier RBAC (`DEVELOPER`, `ADMIN`, `CASHIER`) with Argon2id password hashing and role-aware sliding inactivity auto-logout (`60 min` Cashier, `15 min` Admin/Developer).
  - Staff onboarding via 6-digit **Email OTP** (Mailpit locally, SMTP in production) stored as `SHA-256(otp + OTP_PEPPER)` in Redis.
  - Opt-in **RFC 6238 Google Authenticator TOTP 2FA** (AES-256-GCM encrypted secrets at rest + 8 hashed single-use backup codes).
- **Observability & Operations (`/healthz`, `/readyz`, `/metrics`):**
  - Liveness (`/healthz`), dependency readiness (`/readyz` checking PostgreSQL, Redis, and MinIO), and Prometheus `/metrics`.

### Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Shared Contracts** | TypeScript 5.8, Zod 4 (`@starsglu/contracts` — DTOs, schemas, integer IDR pricing, WIB dates, TOTP/QR SVG helpers) |
| **Frontend** | React 19, Vite 6, TypeScript 5.8, Tailwind CSS v4 (`tokens.css`), React Router v7, Recharts, Lucide Icons, `qrcode.react`, MSW v2 |
| **Backend** | Node.js 20, Fastify 5, `pg` (PostgreSQL 16), `ioredis` (Redis 7), `argon2`, `@aws-sdk/client-s3` (MinIO/S3), `nodemailer`, `pdfkit`, `write-excel-file`, `prom-client` |
| **Testing** | Node `--test` (`tsx`), Vitest 3, Playwright + `@axe-core/playwright` (WCAG 2.1 AA) |
| **Containers & K8s** | Docker (multi-stage non-root Alpine & `nginxinc/nginx-unprivileged`), Docker Compose v2, Kubernetes, Helm v3, Cert-Manager, `ingress-nginx` |

---

## 2. Prerequisites

Install these tools before setting up the project locally:

| Tool | Required Version | Purpose |
| :--- | :--- | :--- |
| **Git** | `2.40+` | Cloning the repository |
| **Node.js** | `20.x` LTS (or `22.x` LTS) | Building and running `shared/`, `backend/`, and `frontend/` |
| **npm** | `10.x+` (bundled with Node.js 20) | Installing dependencies and running scripts |
| **Docker Desktop** (Windows/macOS) or **Docker Engine + Compose v2** (Linux) | Docker `24+`, Compose `v2.20+` | Running PostgreSQL 16, Redis 7, MinIO, Mailpit, and smoke builds |
| **OpenSSL** *(optional)* | `3.x` | Generating random secrets (Node.js `crypto` one-liners are also provided below) |
| **kubectl** & **Helm** *(optional)* | `kubectl` matching cluster (`v1.28+`), Helm `v3.15+` | Deploying to local Kubernetes or production clusters |

---

## 3. Step-by-Step Local Setup From Scratch

### Step 1: Clone the Repository

```bash
git clone <your-repo-url> starsglu-cafe
cd starsglu-cafe
```

### Step 2: Create Your Local `.env` File Manually

There is no committed `.env.example` file. Create `.env` at the repository root (it is gitignored — **never commit it**) and generate fresh local secrets using the commands in [Section 4](#4-environment-variable-reference).

Example local `.env` template (replace `<...>` placeholders with generated values or local passwords you choose):

```dotenv
TZ=Asia/Jakarta
NODE_ENV=development
PORT=3000
HOST=0.0.0.0

POSTGRES_DB=starsglu
POSTGRES_USER=starsglu
POSTGRES_PASSWORD=<generate-local-pg-password>
POSTGRES_PORT=5432
DATABASE_URL=postgresql://starsglu:<same-pg-password>@localhost:5432/starsglu

REDIS_PASSWORD=<generate-local-redis-password>
REDIS_PORT=6379
REDIS_URL=redis://:<same-redis-password>@localhost:6379

MINIO_ROOT_USER=<choose-local-minio-user>
MINIO_ROOT_PASSWORD=<generate-local-minio-password>
MINIO_ENDPOINT=http://localhost:9000
MINIO_PUBLIC_URL=http://localhost:9000/starsglu-media
MINIO_BUCKET=starsglu-media
MINIO_API_PORT=9000
MINIO_CONSOLE_PORT=9001

SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@starsglu.local
MAILPIT_SMTP_PORT=1025
MAILPIT_UI_PORT=8025

OTP_PEPPER=<generate-64-hex-chars>
TOTP_ENCRYPTION_KEY=<generate-64-hex-chars>
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
TRUST_PROXY=false
PUBLIC_APP_URL=http://localhost:5173
STAFF_IDLE_TIMEOUT_SECONDS=900
```

> **Note on URL encoding:** If any generated password contains special URL characters (`@`, `:`, `/`, `#`, `%`), use hex values (e.g., `openssl rand -hex 24`) so `DATABASE_URL` and `REDIS_URL` parse cleanly without manual encoding.

### Step 3: Install Dependencies & Build Shared Contracts

Run from the repository root:

```bash
npm --prefix shared ci
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix shared run build
```

### Step 4: Start PostgreSQL, Redis, MinIO, and Mailpit via Docker Compose

Always pass `--env-file .env` because the Compose file lives inside `devops/` while `.env` lives at the repository root:

```bash
docker compose -f devops/compose.local.yaml --env-file .env up -d
docker compose -f devops/compose.local.yaml --env-file .env ps
```

This starts:
- **PostgreSQL 16** on `127.0.0.1:5432`
- **Redis 7** (password-protected with `--requirepass`) on `127.0.0.1:6379`
- **MinIO (S3-compatible storage)** on `127.0.0.1:9000` (API) & `127.0.0.1:9001` (Console); `minio-init` automatically creates the `starsglu-media` bucket with public read access only for `products/`
- **Mailpit** on `127.0.0.1:1025` (SMTP) & `127.0.0.1:8025` (Web inbox for staff Email-OTP codes)

Wait until all services report `healthy` (and `minio-init` exits with code `0`).

### Step 5: Load `.env`, Run Database Migrations & Seed Demo Data

Load `.env` into your current shell so `migrate`, `seed`, and the backend server use the exact credentials you configured:

- **macOS / Linux (bash/zsh):**
  ```bash
  set -a && source .env && set +a
  npm --prefix backend run migrate
  npm --prefix backend run seed
  ```
- **Windows (PowerShell):**
  ```powershell
  Get-Content .env | Where-Object { $_ -match '^[A-Za-z_][A-Za-z0-9_]*=' } | ForEach-Object {
    $k, $v = $_ -split '=', 2
    [System.Environment]::SetEnvironmentVariable($k, $v, 'Process')
  }
  npm --prefix backend run migrate
  npm --prefix backend run seed
  ```

### Step 6: Start the Backend & Frontend Servers

Open **two terminal windows** at the repository root (with `.env` loaded into Terminal 1):

- **Terminal 1 — Backend API (`http://localhost:3000`):**
  ```bash
  # Ensure .env is loaded into this shell first (see Step 5)
  npm --prefix backend run dev
  ```

- **Terminal 2 — Frontend (`http://localhost:5173`) in Live Mode:**
  - **macOS / Linux (bash/zsh):**
    ```bash
    VITE_USE_MOCKS=false npm --prefix frontend run dev
    ```
  - **Windows (PowerShell):**
    ```powershell
    $env:VITE_USE_MOCKS = 'false'
    npm --prefix frontend run dev
    ```

### Step 7: Verify Local URLs & Seeded Demo Accounts

| Service / Surface | URL |
| :--- | :--- |
| Customer Landing & QR Menu | `http://localhost:5173` and `http://localhost:5173/menu` |
| Customer Order Tracker | `http://localhost:5173/check-order` |
| Staff Login (Cashier / Admin / Developer) | `http://localhost:5173/login` |
| Backend Health & Readiness | `http://localhost:3000/healthz` and `http://localhost:3000/readyz` |
| Mailpit Inbox (Staff Email-OTP codes) | `http://127.0.0.1:8025` |
| MinIO Web Console | `http://127.0.0.1:9001` (use `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` from your `.env`) |

**Seeded Development Staff Accounts** (from `backend/src/infra/seed.ts`):

> Seeded accounts start with Google Authenticator 2FA disabled (`totp_enabled = false`) for immediate local login. You can enable 2FA from **Admin → Staff → `⋮` → Setup / Enable 2FA**.

| Role | Username | Email | Password | Access |
| :--- | :--- | :--- | :--- | :--- |
| `DEVELOPER` | `developer` | `developer@starsglu.id` | `StarsGluDev#2026` | Full access (Cashier POS + Admin + Audit Logs) |
| `ADMIN` | `admin` | `admin@starsglu.id` | `StarsGluAdmin#2026` | Admin Back-Office (`/admin/*`) |
| `CASHIER` | `cashier` | `cashier@starsglu.id` | `StarsGluCashier#2026` | Cashier Split-Pane POS (`/cashier/orders`) |

---

## 4. Environment Variable Reference

### Secret Generation One-Liners

Run any of these to generate strong local values for `.env` (or GitHub Secrets / Kubernetes Secrets):

```bash
# Random 32-char hex password (safe for DB, Redis, MinIO URLs)
openssl rand -hex 16
# Node.js equivalent:
node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"

# Random 64-char hex secret (32 bytes — required for OTP_PEPPER & TOTP_ENCRYPTION_KEY)
openssl rand -hex 32
# Node.js equivalent:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Random base64 passphrase (e.g., encrypted PostgreSQL backups)
openssl rand -base64 32
# Node.js equivalent:
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### Complete Key Reference Table

| Key | Classification | Required In | Purpose | Expected Format / Local Example |
| :--- | :--- | :--- | :--- | :--- |
| `TZ` | Variable | All | Store timezone for invoices, reports, and DB | `Asia/Jakarta` |
| `NODE_ENV` | Variable | Backend | Enables strict production secret validation & secure cookies | `development` locally, `production` in prod |
| `PORT` | Variable | Backend | Fastify HTTP listening port | `3000` |
| `HOST` | Variable | Backend | Fastify bind address | `0.0.0.0` |
| `POSTGRES_DB` | Variable | Compose / CI | PostgreSQL database name | `starsglu` (CI: `starsglu_ci`) |
| `POSTGRES_USER` | Variable | Compose / CI | PostgreSQL username | `starsglu` (CI: `starsglu_ci`) |
| `POSTGRES_PASSWORD` | **Secret** | Compose / CI | PostgreSQL password | Random hex (`openssl rand -hex 16`) |
| `POSTGRES_PORT` | Variable | Local Compose | Host port mapping for PostgreSQL | `5432` |
| `DATABASE_URL` | **Secret** | Backend / Prod | Full PostgreSQL connection string | `postgresql://<user>:<pass>@<host>:5432/<db>` (add `?sslmode=require` in prod) |
| `REDIS_PASSWORD` | **Secret** | Compose / CI | Redis `--requirepass` password | Random hex (`openssl rand -hex 16`) |
| `REDIS_PORT` | Variable | Local Compose | Host port mapping for Redis | `6379` |
| `REDIS_URL` | **Secret** | Backend / Prod | Full Redis URL (password required in production) | `redis://:<pass>@<host>:6379` (use `rediss://` in prod) |
| `MINIO_ROOT_USER` | **Secret** | Compose / Backend / CI | MinIO/S3 access key / root username | e.g., `starsglu_minio` or IAM access key |
| `MINIO_ROOT_PASSWORD` | **Secret** | Compose / Backend / CI | MinIO/S3 secret key / root password | Random hex (`openssl rand -hex 16`) |
| `MINIO_ENDPOINT` | Variable | Backend / CI | Internal S3/MinIO endpoint URL | `http://localhost:9000` |
| `MINIO_PUBLIC_URL` | Variable | Backend / CI | Public base URL for serving uploaded product images | `http://localhost:9000/starsglu-media` (prod: `https://<domain>/media`) |
| `MINIO_BUCKET` | Variable | Compose / Backend / CI | Object storage bucket name | `starsglu-media` |
| `MINIO_API_PORT` | Variable | Local Compose | Host port mapping for MinIO API | `9000` |
| `MINIO_CONSOLE_PORT` | Variable | Local Compose | Host port mapping for MinIO Console | `9001` |
| `SMTP_HOST` | Variable | Backend / CI | SMTP server hostname (Mailpit locally) | `localhost` (prod: e.g., `smtp.resend.com`) |
| `SMTP_PORT` | Variable | Backend / CI | SMTP TCP port (`1`–`65535`; `465` enables TLS) | `1025` (prod: `587` or `465`) |
| `SMTP_USER` | **Secret** | Production | SMTP auth username (blank locally for Mailpit) | Provider username |
| `SMTP_PASS` | **Secret** | Production | SMTP auth password / API token (blank locally for Mailpit) | Provider token/password |
| `SMTP_FROM` | Variable | Backend / CI | Sender email address for staff OTP emails | `noreply@starsglu.local` (prod: verified domain) |
| `MAILPIT_SMTP_PORT` | Variable | Local Compose | Host port mapping for Mailpit SMTP | `1025` |
| `MAILPIT_UI_PORT` | Variable | Local Compose | Host port mapping for Mailpit Web UI | `8025` |
| `OTP_PEPPER` | **Secret** | Backend / CI | Pepper for `SHA-256(otp + OTP_PEPPER)` hashing (`>= 32` chars in prod, no placeholders) | `openssl rand -hex 32` (64 hex chars) |
| `TOTP_ENCRYPTION_KEY` | **Secret** | Backend / CI | 32-byte AES-256-GCM key for TOTP secrets at rest (strictly required in prod) | `openssl rand -hex 32` (64 hex chars, or 44-char base64, or 32-byte UTF-8) |
| `CORS_ORIGINS` | Variable | Backend / CI | Comma-separated allowed browser origins (no `*`) | `http://localhost:5173,http://127.0.0.1:5173` |
| `TRUST_PROXY` | Variable | Backend / CI | Bounded Fastify proxy trust (`false`, hop count `0`–`10`, or CIDR list; never `true`) | `false` locally, `1` behind Nginx/Ingress |
| `PUBLIC_APP_URL` | Variable | Backend / CI | Canonical app origin used to generate default Universal QR links | `http://localhost:5173` (prod: `https://cafe.starsglu.id`) |
| `ALLOWED_PUBLIC_HOSTS` | Variable | Backend *(optional)* | Comma-separated allowlist for forwarded Host headers (defaults from `CORS_ORIGINS`) | `cafe.starsglu.id` |
| `STAFF_IDLE_TIMEOUT_SECONDS` | Variable | Backend *(optional)* | Fallback staff session sliding inactivity TTL in seconds | `900` (`15m`) |
| `ADMIN_IDLE_TIMEOUT_SECONDS` | Variable | Backend *(optional)* | Override sliding inactivity TTL for `ADMIN` / `DEVELOPER` | `900` (`15m`) |
| `CASHIER_IDLE_TIMEOUT_SECONDS` | Variable | Backend *(optional)* | Override sliding inactivity TTL for `CASHIER` | `3600` (`60m`) |
| `VITE_USE_MOCKS` | Variable | Frontend | Set `true` for MSW mock mode, `false` for live API | `false` |
| `VITE_PUBLIC_APP_URL` | Variable | Frontend *(optional)* | Override origin displayed in Admin Tables QR generator | `http://localhost:5173` |
| `VITE_STAFF_IDLE_TIMEOUT_SECONDS` | Variable | Frontend *(optional)* | Override frontend idle countdown seconds | Matches backend TTL |
| `VITE_STAFF_IDLE_WARNING_SECONDS` | Variable | Frontend *(optional)* | Seconds before auto-logout to display warning modal | `60` |

> **Production validation rules (`backend/src/infra/config.ts`):** When `NODE_ENV=production`, the backend refuses to start if any required secret is missing, blank, or matches a placeholder pattern (`change-me`, `-dev-`, `_dev_`, `dev_password`), if `OTP_PEPPER` is shorter than 32 characters, if `TOTP_ENCRYPTION_KEY` is not exactly 32 bytes, if `REDIS_URL` lacks a password, or if `TRUST_PROXY=true`.

> **Optional Production-Like Container Smoke Stack:** You can also test hardened non-root containers locally with `docker compose -f devops/compose.prod-smoke.yaml --env-file .env up -d --build --wait` (make sure your `.env` sets production-valid non-placeholder values for `OTP_PEPPER`, `TOTP_ENCRYPTION_KEY`, `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS`, and stop any process already using port `3000`). Stop and clean up with `docker compose -f devops/compose.prod-smoke.yaml down -v`.

---

## 5. Running Automated Tests

### Typecheck, Lint & Build

```bash
npm --prefix shared run typecheck && npm --prefix shared run lint -- --max-warnings=0 && npm --prefix shared run build
npm --prefix backend run typecheck && npm --prefix backend run lint -- --max-warnings=0 && npm --prefix backend run build
npm --prefix frontend run typecheck && npm --prefix frontend run lint -- --max-warnings=0 && npm --prefix frontend run build
```

### Backend Unit Tests (`test:unit`)

Runs pure unit tests (integer IDR math, pricing, cart store, TOTP, runtime security config, hardening, and Prometheus metrics) with no external services required:

```bash
npm --prefix backend run test:unit
```

### Backend Integration Tests (`test:integration`)

Requires `devops/compose.local.yaml` running, `.env` loaded into your shell, and migrations applied (`npm --prefix backend run migrate`):

```bash
npm --prefix backend run test:integration
```

### Frontend Playwright E2E — Mocked (`@mock`) & Accessibility (`@a11y`)

Uses built-in MSW mocks (no backend or Docker required; first install Chromium once via `npx --prefix frontend playwright install chromium`):

```bash
npm --prefix frontend run test:e2e:mock
npm --prefix frontend run test:e2e:a11y
```

### Frontend Playwright E2E — Live Stack (`@live`)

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

---

## 6. GitHub Actions Environments Setup

The CI workflow ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) contains **zero hardcoded credentials**:

- **`Verify App`** is bound to the **`development`** GitHub Environment and validates that every required Secret and Variable is set before running tests.
- **`Container Build, Trivy CVE Scan & Helm Validation`** builds all Docker images, scans them with Trivy (`CRITICAL,HIGH`), and lints the Helm chart using throwaway runtime-generated values so it runs cleanly on every push/PR to `main`.

Configure both environments under **GitHub Repository → Settings → Environments**:

### `development` Environment Secrets

| Secret Name | Value Guidance (CI Only) |
| :--- | :--- |
| `POSTGRES_PASSWORD` | Unique random hex (`openssl rand -hex 16`) |
| `REDIS_PASSWORD` | Unique random hex (`openssl rand -hex 16`) |
| `MINIO_ROOT_USER` | e.g., `starsglu_ci_minio` |
| `MINIO_ROOT_PASSWORD` | Unique random hex (`openssl rand -hex 16`) |
| `OTP_PEPPER` | Unique 64-char hex (`openssl rand -hex 32`) |
| `TOTP_ENCRYPTION_KEY` | Unique 64-char hex (`openssl rand -hex 32`) |

### `development` Environment Variables

| Variable Name | Value |
| :--- | :--- |
| `POSTGRES_DB` | `starsglu_ci` |
| `POSTGRES_USER` | `starsglu_ci` |
| `MINIO_ENDPOINT` | `http://127.0.0.1:9000` |
| `MINIO_BUCKET` | `starsglu-media` |
| `MINIO_PUBLIC_URL` | `http://127.0.0.1:9000/starsglu-media` |
| `SMTP_HOST` | `127.0.0.1` |
| `SMTP_PORT` | `1025` |
| `SMTP_FROM` | `noreply@starsglu.id` |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` |
| `TRUST_PROXY` | `1` |
| `PUBLIC_APP_URL` | `http://127.0.0.1:5173` |

### `production` Environment Secrets & Variables

Never reuse `development` or local values in `production`. Add these under **Settings → Environments → `production`** (and configure required reviewers / branch protection rules for `main`):

- **Secrets:** `DATABASE_URL`, `REDIS_URL`, `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `SMTP_USER`, `SMTP_PASS`, `OTP_PEPPER`, `TOTP_ENCRYPTION_KEY`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, `BACKUP_ENCRYPTION_PASSPHRASE`.
- **Variables:** `PUBLIC_APP_URL`, `CORS_ORIGINS`, `TRUST_PROXY`, `MINIO_ENDPOINT`, `MINIO_BUCKET`, `MINIO_PUBLIC_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`.

---

## 7. Optional: Local Kubernetes & Helm Deployment

The Helm chart in `devops/helm/starsglu-cafe` enforces non-root UIDs, read-only root filesystems, dropped capabilities, `NetworkPolicy` isolation, `PodDisruptionBudget`, HPA autoscaling, pre-upgrade DB migration Jobs, SSE-safe Ingress routing, and encrypted PostgreSQL backup CronJobs. For full production cutover, alerts, and restore drills, see [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

### Step 1: Create Namespace & Out-of-Band Secrets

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

Use Cert-Manager (`letsencrypt-prod`) in production, or supply a certificate/key pair manually:

```bash
kubectl -n starsglu-cafe create secret tls starsglu-cafe-tls \
  --cert=path/to/tls.crt \
  --key=path/to/tls.key
```

### Step 3: Lint & Deploy with Helm

For local Docker Desktop Kubernetes evaluation, use `values-windows.yaml`; for production clusters, review and use `values-prod.yaml`:

```bash
# Validate chart
helm lint devops/helm/starsglu-cafe -f devops/helm/starsglu-cafe/values-windows.yaml

# Deploy (swap values-windows.yaml -> values-prod.yaml for production)
helm upgrade --install starsglu-cafe devops/helm/starsglu-cafe \
  --namespace starsglu-cafe \
  --create-namespace \
  -f devops/helm/starsglu-cafe/values-windows.yaml \
  --wait \
  --timeout 10m
```

### Step 4: Verify Rollout & Health Probes

```bash
kubectl -n starsglu-cafe rollout status deployment/starsglu-cafe-backend --timeout=5m
kubectl -n starsglu-cafe rollout status deployment/starsglu-cafe-frontend --timeout=5m

kubectl -n starsglu-cafe exec deploy/starsglu-cafe-backend -- \
  node -e "fetch('http://127.0.0.1:3000/healthz').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })"

kubectl -n starsglu-cafe exec deploy/starsglu-cafe-backend -- \
  node -e "fetch('http://127.0.0.1:3000/readyz').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })"
```
