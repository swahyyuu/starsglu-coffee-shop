# StarsGlu Cafe

In-Store QR Ordering, Split-Pane Cashier POS, and Admin Back-Office platform built with React 19, Vite, Fastify 5, PostgreSQL 16, Redis 7, MinIO, and Mailpit.

## Quick Start (Local Demo)

### 1. Start Infrastructure Services

```powershell
docker compose -f devops/compose.local.yaml up -d --wait
```

This starts PostgreSQL 16 (`:5432`), Redis 7 (`:6379`), MinIO (`:9000` / console `:9001`), and Mailpit (`:1025` SMTP / `:8025` web UI).

### 2. Install Dependencies, Build Contracts, Migrate & Seed

```powershell
npm --prefix shared ci; npm --prefix shared run build
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix backend run migrate
npm --prefix backend run seed
```

### 3. Start Backend & Frontend (Live Mode)

```powershell
# Terminal 1: Fastify API on http://127.0.0.1:3000
npm --prefix backend run dev

# Terminal 2: Vite Frontend on http://127.0.0.1:5173
$env:VITE_USE_MOCKS = 'false'
npm --prefix frontend run dev
```

Open:
- **Customer Menu (Universal QR Target):** `http://127.0.0.1:5173/menu`
- **Customer Order Tracker:** `http://127.0.0.1:5173/check-order`
- **Staff Login (Cashier / Admin / Developer):** `http://127.0.0.1:5173/login`
- **Mailpit Inbox (Staff Email-OTP):** `http://127.0.0.1:8025`

### 4. Demo Login Accounts (Dev-Only)

> **Note:** These accounts are seeded for local demo/development only (`NODE_ENV !== 'production'`). All seeded accounts boot with 2FA disabled (`totp_enabled = false`) for immediate access; opt-in Google Authenticator QR 2FA can be enabled anytime via **Admin -> Staff -> `⋮` -> Setup / Enable 2FA**.

| Role | Username | Email | Password |
| :--- | :--- | :--- | :--- |
| `DEVELOPER` | `developer` | `developer@starsglu.id` | `StarsGluDev#2026` |
| `ADMIN` | `admin` | `admin@starsglu.id` | `StarsGluAdmin#2026` |
| `CASHIER` | `cashier` | `cashier@starsglu.id` | `StarsGluCashier#2026` |

## Verification Commands

```powershell
# Shared unit tests
.\backend\node_modules\.bin\tsx.cmd --test tests/unit/idr.test.ts tests/unit/pricing.test.ts tests/unit/cartStore.test.ts tests/unit/totp.test.ts

# Backend integration tests (requires compose.local.yaml running)
npm --prefix backend test

# Typecheck, lint, and build
npm --prefix shared run build
npm --prefix backend run typecheck; npm --prefix backend run lint; npm --prefix backend run build
npm --prefix frontend run typecheck; npm --prefix frontend run lint; npm --prefix frontend run build
```
