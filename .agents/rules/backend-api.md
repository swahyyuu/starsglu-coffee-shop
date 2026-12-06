---
description: Enforces Fastify API contracts, integer IDR math, UUID v4 IDs, RBAC, Email OTP, MinIO uploads, and PostgreSQL transactional invariants.
globs: ["backend/**/*.ts", "backend/migrations/**/*.sql"]
---

# Backend API, Security & Data Integrity Rules (StarsGlu Cafe)

## 1. Identifiers, Currency & Timezone
- **Zero Sequential Public IDs:** Use `crypto.randomUUID()` (UUID v4) for all primary keys and URL params. Generate `SGC-XXXXXXXX` (8 unambiguous chars excluding `0/O/1/I`) strictly upon payment verification (`PAID`), and `INV-YYYYMMDD-XXXXXX` (6 random chars) for invoices.
- **Integer IDR Only:** Store and compute all currency values as PostgreSQL `INTEGER` / TypeScript integer math (`Math.round` only for `11%` tax). Never use `FLOAT`/`DECIMAL` for IDR.
- **Timezone:** Store `TIMESTAMPTZ` in UTC; evaluate `TODAY`, `WEEKLY`, and `MONTHLY` sales boundaries in `Asia/Jakarta` (WIB `UTC+7`).

## 2. Transactional & Concurrency Invariants
- Wrap `POST /api/v1/orders`, `PUT /api/v1/cashier/orders/:id/items`, and `POST /api/v1/cashier/orders/:id/verify-payment` in explicit PostgreSQL transactions with row-level locking (`SELECT ... FOR UPDATE`).
- **Atomic Coupon Quota:** Increment via `UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 AND (max_uses IS NULL OR used_count < max_uses)`; `0` rows → `409 COUPON_QUOTA_EXHAUSTED`. Always restore `used_count - 1` on manual cancel, 30-min auto-cancel, or Cashier edit detachment.
- **Immutability Lock:** Reject any item edit on non-`WAITING_PAYMENT` orders with `409 ORDER_IMMUTABLE`. Reject `WAITING_PAYMENT → IN_PROGRESS` with `409 PAYMENT_REQUIRED`.
- **30-Min Auto-Cancel Worker:** Acquire Redis distributed lock (`SET lock:unpaid-auto-cancel <pod-id> NX EX 25`) before scanning `expires_at <= NOW()` with `FOR UPDATE SKIP LOCKED`.

## 3. Auth, RBAC, Email OTP & Anti-Abuse
- **Passwords:** Enforce `>= 8` chars, at least 1 uppercase, 1 lowercase, 1 digit, and 1 symbol; hash with **Argon2id**.
- **Email OTP:** Hash 6-digit OTPs in Redis (`10m` TTL, max `5` attempts, `60s` resend cooldown); dispatch via SMTP (Mailpit in dev/CI, SMTP Secret in prod). Block login with `403 EMAIL_NOT_VERIFIED` while `PENDING_EMAIL_VERIFICATION`.
- **RBAC:** Enforce `ADMIN` vs `CASHIER` middleware on every protected route (`CASHIER` → `403` on `/api/v1/admin/*`). Deactivating a staff user must immediately delete all their Redis sessions; block self-deactivation (`409 CANNOT_SELF_DEACTIVATE`).
- **Rate Limiting:** Cap `WAITING_PAYMENT` orders at `2` active per IP/session (`429`); cap failed `/check-order` lookups at `15 / 10m` per IP (`429`) and return uniform `404` for unpaid/unknown codes.

## 4. Stateless Media & Audit Logging
- **MinIO/S3 Uploads:** Validate magic bytes (`JPG/PNG/WebP`) and size (`<= 2MB`) before streaming to MinIO with a UUID object key. Never write uploads to container disk.
- **Immutable Audit Trails:** Write `order_audit_logs`, `product_audit_logs`, and `sales_report_export_logs` inside the same transaction as the mutating action.