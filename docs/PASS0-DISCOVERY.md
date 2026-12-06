# Pass 0 — Discovery Lock & Multi-Module Capability Map: Indonesia Cafe

- **Status:** Locked (Pending Explicit Manual Approval to Advance to Pass 1)
- **Version:** 1.0.0
- **Brand Name:** Indonesia Cafe
- **Currency & Timezone:** IDR Rupiah (`Rp`, integer math only) | `Asia/Jakarta` (WIB / `UTC+7`)
- **Lifecycle Mode:** Mode A — Greenfield V1 Build
- **Target Pipeline:** Stage 0A (Specs) → Stage 0B (AntiGravity Init) → Stage 1 (UI + Mocked Playwright `@mock`) → Stage 2 (Backend, DB, Local Live Integration + `/graphify`) → Stage 3 (CI/CD-Capsulated `/playwright-ci` + K8s/Helm) → Stage 4 (Production Cutover, Failover & SRE Observability)

---

## 1. Core Product Vision & Business Rules

### 1.1 Physical In-Cafe Ordering Model
- **Zero-Account Customer Experience:** Walk-in customers inside **Indonesia Cafe** browse the menu, customize items, and submit orders without creating an account, logging in, or completing OTP/email verification.
- **Universal General Cafe QR Code:** A single printed Cafe QR code opens the root web application (`/`). No per-table `?table=` query parameter and **no rotating Daily Cafe PIN** are required.
- **Manual Table Number Entry (Metadata Only):** Customers manually select or enter their table code (`T01`–`T20`, managed by Admin) in Order Details / Checkout strictly to confirm which table the order belongs to for serving and receipt printing. Table codes are **never** used as a public query key to list orders.
- **Free-Form Customer Name:** Customers enter any display name in Order Details before confirming; this name is carried onto the checkout slip, cashier order queue, and final purchase receipt/invoice.

### 1.2 Pricing, Coupons, Tax & Optional Cash Rounding ("Dibuletin")
- **Integer IDR Pricing:** All menu prices, modifier add-ons, discounts, taxes, rounding adjustments, and totals are stored and computed as exact integer IDR (`Rp`) with zero floating-point arithmetic.
- **Discount Coupons (Manual Browse + Atomic Global Quota):**
  - Customers can manually browse active discount coupons and apply **at most 1 coupon per order** (no stacking) in Order Details before checkout.
  - Admin manages coupons (`%` or fixed `Rp` amount, optional minimum subtotal in IDR, expiry date, and **global maximum usage quota**).
  - Global usage quota is decremented atomically on order creation and automatically restored if an `UNPAID` order is cancelled, expires after 30 minutes, or loses coupon eligibility during a Cashier edit.
- **Post-Discount 11% Tax:** Computed on `(Subtotal - Coupon Discount)` and rounded to the nearest integer IDR:
  - `Taxable Amount = max(0, Subtotal - Coupon Discount)`
  - `Tax (11%) = round(Taxable Amount * 0.11)`
  - `Pre-Rounding Grand Total = Taxable Amount + Tax (11%)`
- **Optional `Rp 500` Cash Rounding ("Dibuletin" — Cash Only):**
  - Static `QR` (QRIS) payments always charge the exact rupiah (`rounding_adjustment_idr = 0`).
  - For `CASH` payments, the Cashier asks the customer face-to-face and selects **`Dibuletin: Yes` or `No`**.
  - When **`Yes`** is selected, the post-tax grand total rounds **UP** to the next `Rp 500` multiple (e.g., `Rp 68.534 → Rp 69.000`, `rounding_adjustment_idr = +466`).
  - The adjustment is printed transparently on the receipt as **`Pembulatan (Rounding)`** and tracked separately in Admin Sales Reports for 100% cash drawer reconciliation.

---

## 2. End-to-End Order Lifecycle, Anti-Abuse & Security Guards

### 2.1 Anti-Reset Guest Session & Cart Persistence
- **2-Hour Sliding Persistence:** Cart items, selected product options, optional requests, manual table code, customer display name, applied coupon, and active pre-payment slip persist in browser `localStorage` paired with an opaque `httpOnly; SameSite=Lax` Redis-backed `guest_session_id` cookie (`2-hour` sliding TTL refreshed on activity).
- **Non-Destructive Checkout Re-Validation:** If an item becomes `Sold Out` or a coupon expires while a guest is browsing, checkout flags only the affected line item or coupon inline without wiping the rest of the cart.

### 2.2 Two-Step Counter Handoff & Pay-First Prep
1. **Step 1 — Pre-Payment Checkout Slip (`UNPAID`):**
   - Customer selects payment intent (`QR` in-store Static QRIS or `Cash`) and submits the order.
   - Order lands in the Cashier's **`WAITING PAYMENT (UNPAID)`** queue.
   - Customer sees a temporary **Checkout Slip** showing their **Customer Name + Table (`T04`) + Short Counter Code** and exact IDR total to present at the cashier.
2. **Step 2 — Face-to-Face Availability Check, Payment Verification & Random Receipt ID (`PAID`):**
   - Before confirming payment, the Cashier double-checks item availability face-to-face with the customer and ticks a mandatory **"Item availability confirmed"** confirmation guard.
   - If an item just ran out or the customer requests a last-minute change, the Cashier edits/adds/removes items directly on the `UNPAID` order (with live **Receipt Preview** and automatic coupon minimum-spend re-validation) and can switch `QR ↔ Cash` at the counter.
   - Once the Cashier verifies payment (`UNPAID → PAID`), the system locks the order permanently (**strictly immutable and non-cancellable in V1**), generates an immutable invoice (`INV-YYYYMMDD-XXXXXX`), issues the **unguessable random Receipt ID (`IDC-XXXXXXXX`)**, and prints the `58mm/80mm` purchase receipt via browser print (`window.print()`).
3. **Pay-First Prep Rule:** Orders **cannot** transition to `IN_PROGRESS` while `UNPAID`. Only after payment verification (`PAID`) does the Cashier move the order through **`PAID → IN_PROGRESS → READY → COMPLETED`**.

### 2.3 Unguessable Non-Incremental IDs & Anti-Enumeration
- **Zero Incremental Public IDs:** No auto-incrementing integers are exposed in URLs, API payloads, or printed tickets.
- **URL Parameter & Resource IDs:** All order route parameters and API paths use cryptographically random **UUID v4** (`/order/:orderId`).
- **Customer Receipt Lookup ID:** Printed on the cashier's purchase receipt as an **8-character cryptographically random alphanumeric code** (e.g., `IDC-8K4M9P2X`, excluding lookalike characters `0/O/1/I`).
- **Customer Order Status Check Page (`/check-order`):** Dedicated page in the Customer Web App where guests enter the random ID from their cashier receipt to check real-time order progress (`PAID → IN_PROGRESS → READY → COMPLETED`) and view their finalized IDR receipt—working reliably even after closing or resetting the browser.
- **Abuse & Prank-Order Controls:**
  - Strict per-IP/session rate limiting on order submission (**max 2 active `UNPAID` orders** per IP/session) and `/check-order` lookups (`429 Too Many Requests` on repeated probing).
  - **30-Minute Unpaid Auto-Cancellation:** A background worker automatically cancels any `UNPAID` order older than **30 minutes** (`order_status = 'CANCELLED'`, reason `AUTO_CANCELLED_UNPAID_30M`), restores any held coupon quota, and logs the cancellation in Order Action Audit History.

---

## 3. Three-Surface Architecture & Two-Role RBAC

To minimize the security attack surface, there is **no Barista account or role**. The system is strictly partitioned into **3 web surfaces** and **2 authenticated staff roles (`ADMIN` and `CASHIER`)**:

| Surface | Route Prefix | Actor / Auth | Core Capabilities |
| :--- | :--- | :--- | :--- |
| **Customer Web App** | `/` | **Guest** *(Unauthenticated, `guest_session_id` cookie)* | General Cafe QR entry, categorized IDR menu & search, product detail options (Temperature Hot/Iced, Cup Size Regular/Large, Sugar Level, Ice Level, paid add-ons) + free-text **Optional Request**, manual Discount Coupon inspection & application, manual Table entry (`T01`–`T20`), free-form Customer Name, `QR`/`Cash` Checkout Slip, and **`/check-order`** random Receipt ID status lookup. |
| **Cashier POS Workspace** | `/cashier/*` | **`CASHIER`** *(Authenticated `httpOnly` Redis session; blocked `403` from `/admin/*`)* | Styled identically to Admin UI; live SSE order queue (`WAITING PAYMENT` → `PAID` → `IN_PROGRESS` → `READY` → `COMPLETED`) + toggleable New-Order Audio Chime; `+ New Walk-In Order`; live `UNPAID` order item editing with **Receipt Preview** & auto coupon re-validation; mandatory **face-to-face availability confirmation**; optional **`Rp 500` Cash Rounding ("Dibuletin" Yes/No)**; **Cash Change Calculator**; `QR ↔ Cash` counter switch; `58mm/80mm` print receipt; quick `In-Stock / Sold Out` toggles; full Cashier Edit & Status Audit logging. |
| **Admin Back-Office** | `/admin/*` | **`ADMIN`** *(Authenticated `httpOnly` Redis session; full management access)* | **Dashboard (`/admin/dashboard`):** Sales Revenue chart, Total Products, All-Time Completed Orders, Top Product Sales, Recent Orders. **Products (`/admin/products`):** Category/Product/Option CRUD, MinIO/S3 image uploads (`<= 2MB`), stock toggles, **Product Action Audit History**. **Coupons (`/admin/coupons`):** Discount coupon CRUD with atomic global quotas. **Orders (`/admin/orders`):** All transactions across every status with multi-criteria filtering + full **Order & Cashier Edit Audit History**. **Sales (`/admin/sales`):** Today/Weekly/Monthly summaries (including separate `Pembulatan` line), filters, **PDF Report export**, and **PDF Export/Print Audit History**. **Tables & Staff (`/admin/tables`, `/admin/staff`):** Table registry (`T01`–`T20`), printable General Cafe QR, and `ADMIN`/`CASHIER` staff account management with immediate Redis session revocation. |

---

## 4. Multi-Module Capability Map (V1 Boundaries)

| Module | Responsibility | Depends On | V1 Priority |
| :--- | :--- | :--- | :---: |
| **1. General QR, Table Registry & Guest Session** | General `/` entry point, manual table validation (`T01`–`T20`), `2-hour` sliding `guest_session_id`, `max 2 active unpaid` IP rate limit, and printable General Cafe QR. | Redis, PostgreSQL | **P0** |
| **2. Product, Options, Media (MinIO) & Audit History** | Categorized IDR catalog, structured option groups (Temp, Size, Sugar, Ice, add-ons), `In-Stock / Sold Out` toggles, S3/MinIO uploads (`<= 2MB`), and immutable Product Action Audit History. | PostgreSQL, MinIO/S3, Auth & RBAC | **P0** |
| **3. Discount Coupons (Quota) & 11% Tax Engine** | Active coupon browsing/application, 1-per-order + atomic global usage quota (restored on cancel/timeout/ineligible edit), and `(Subtotal - Discount) + 11% Tax` integer IDR math. | PostgreSQL, Product Catalog | **P0** |
| **4. Customer Ordering, `/check-order` & 30m Auto-Cancel** | Account-free mobile ordering, `2-hour` anti-reset cart persistence, free-form name, optional requests, `UNPAID` Checkout Slip, post-payment `/check-order` lookup via random Receipt ID (`IDC-XXXXXXXX`), and 30-min unpaid auto-cancel worker. | Table Registry, Catalog, Coupons, Redis | **P0** |
| **5. Dedicated Cashier POS Workspace (`/cashier/*`)** | Unified Admin-styled POS queue (`WAITING PAYMENT` → `PAID` → `IN_PROGRESS` → `READY` → `COMPLETED`), `+ New Walk-In Order`, live `UNPAID` editing + **Receipt Preview**, **face-to-face availability confirmation guard**, optional **`Rp 500` Cash Rounding ("Dibuletin" Yes/No)**, **Cash Change Calculator**, `58mm/80mm` print receipt, and Cashier Audit logging. | Ordering, Coupons, Auth & RBAC, Redis | **P0** |
| **6. Admin Back-Office: Dashboard, All-Orders & Sales PDF** | `/admin/dashboard` (Revenue chart, Total Products, All-Time Completed Orders, Top Products, Recent Orders), `/admin/orders` (all statuses + filters + complete Order/Cashier Audit History), `/admin/sales` (Today/Weekly/Monthly + rounding breakdown + PDF export + PDF Export Audit History). | Cashier Billing, Catalog, Auth & RBAC | **P1** |
| **7. Authentication & Two-Role RBAC (`ADMIN` vs. `CASHIER`)** | Staff login (`httpOnly` Redis session cookie) routing `CASHIER` strictly to `/cashier/*` and `ADMIN` to `/admin/*` (plus `/admin/staff` management), enforcing `401`/`403` across all protected APIs. | PostgreSQL, Redis | **P0** |

---

## 5. Visual System & Reference Guardrails (For Pass 2 `docs/DESIGN.md`)

- **Global Website Color Palette (`Color Palette.jpg`):** Applied consistently across Customer, Cashier, and Admin apps:
  - **Pure White (`#FFFFFF`)** + light neutral gray tonal surfaces & subtle borders.
  - **Storm Green (`#0F282F`)** primary brand anchor, high-contrast headings, navigation chrome, and dark CTA fills.
  - **Vivid Cyan (`#02EFF0`)** high-energy interactive accent (paired with `#0F282F` foreground text on cyan fills for WCAG AA contrast).
  - **Brand Gradient (`#0F282F` → `#02EFF0`)** for hero/highlight metric cards.
- **Customer Web App Layout (`Coffee Shop UI Design Example 2.jpg`):**
  - **Do Adopt:** Clean mobile-first header with search, horizontal category pill tabs, 2-column beverage grid with square thumbnails & `+` quick-add controls, and product detail drawer with option radio/checkbox groups & optional request input.
  - **Do NOT Adopt (Out-of-Scope V2 / Non-Goal):** User greeting/profile avatar, loyalty points (`2300 Points`), `Delivery` toggle, store locator / `View On Maps`, `Merchandise` section, strike-through promo pricing, and calorie badges (`245 Kcal` / `Low Calorie`).
- **Unified Admin & Cashier UI Layout (`Coffee Shop UI Design Admin Dashboard for Document.jpg` & `Coffee Shop UI Design Admin Dashboard for Summary.jpg`):**
  - **Do Adopt:** Both `/admin/*` and `/cashier/*` share the same visual design system — left sidebar navigation, top summary/KPI cards, Sales Revenue chart, Top Products list, Recent Orders feed, searchable/filterable data tables with semantic status pills, and slide-over detail/audit panels.
  - **Do NOT Adopt (Out-of-Scope V2 / Non-Goal):** `Upgrade to Premium` card, document compliance/storage gauges, `Marketplace Sync`, and third-party `Payment Gateways`.

---

## 6. Tech Stack & Stage 3–4 Runtime Topology (`5B`)

- **Frontend:** React (Vite + TypeScript) serving Customer (`/`), Cashier (`/cashier/*`), and Admin (`/admin/*`) views via Nginx static containers.
- **Backend:** Node.js (Fastify + TypeScript) stateless API & SSE server (backed by Redis Pub/Sub for multi-replica live order events) + background auto-cancel worker.
- **Data & Object Storage:** PostgreSQL (ACID relational store + immutable invoices & audit trails), Redis (sessions, rate limiting, Pub/Sub SSE), and **MinIO** (S3-compatible object storage for product images `<= 2MB` in local dev & Kubernetes; S3/R2-compatible in prod).
- **Local Dev & CI E2E:** Docker Compose (`devops/compose.local.yaml` for Stage 2 live integration; `devops/compose.ci.yaml` for Stage 3 CI-capsulated `/playwright-ci`).
- **Production Runtime & SRE (Stages 3–4):** Kubernetes + Helm (`replicas: 2+`, HPA, PDB) + Nginx Ingress + Cert-Manager TLS + OpenTofu/Terraform + Argo CD + OpenTelemetry / Prometheus / Grafana / Loki / Alertmanager + automated PostgreSQL backups.

---

## 7. Explicit V2 Deferrals & Non-Goals

- **Deferred to V2:** Automated dynamic QRIS payment gateway webhooks (Midtrans/Xendit), post-payment void/refund flows, native ESC/POS thermal printer drivers, multi-branch/multi-tenant management, split-bill per seat, and Barista KDS role.
- **Explicit Non-Goals (Never Build):** Mandatory customer accounts/signup/OTP, remote off-site ordering or delivery dispatch, loyalty/points tracking, calorie/nutrition badges, and storing payment card data (PCI-DSS scope).