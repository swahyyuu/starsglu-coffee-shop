# Product Requirements Document (PRD): StarsGlu Cafe — In-Store QR Ordering, Cashier POS & Admin Billing System

- **Status:** Locked for V1 Build
- **Version:** 1.0.0
- **Linked Specs:** `docs/DESIGN.md` | `docs/Architecture.md` | `docs/stories.md` | `AGENTS.md`
- **Target Pipeline:** Stage 0A (Specs) → Stage 0B (AntiGravity Init) → Stage 1 (UI + Mocked Playwright `@mock`) → Stage 2 (Backend, DB, Local Live Integration + `/graphify`) → Stage 3 (Kubernetes/Helm, CI/CD-Capsulated `/playwright-ci`, Trivy) → Stage 4 (Production Cutover, Failover & SRE Observability)

---

## 1. Problem Statement, JTBD Value Proposition & SMART OKRs

> **Framework Reference:**
> - **JTBD (Jobs-To-Be-Done) Value Proposition** defines *why* users hire this system by framing the real-world job they want done (`Who → Why → What before → How → What after → Alternatives`) rather than listing isolated features.
> - **SMART OKRs (Objectives & Key Results)** translate the JTBD *"What after"* outcome into **S**pecific, **M**easurable, **A**chievable, **R**elevant, and **T**ime-bound verification targets for V1.

### 1.1 Market Segment & Target Users
1. **In-Cafe Dine-In Customers (Guest Role — Account-Free):** Walk-in guests physically seated inside **StarsGlu Cafe** who scan the universal in-cafe QR code to land straight on `/menu` (or explore the cafe introduction at `/`), search/filter/categorize drinks and pastries, customize options, apply manual discount coupons, submit orders without creating an account, pay at the counter (`QR` static QRIS or `Cash`), and check live preparation progress anytime via `/check-order` using the unguessable random Receipt ID printed on their purchase receipt.
2. **Front-Counter Cashiers (`CASHIER` Role — Authenticated):** Staff operating the dedicated **Cashier POS Workspace (`/cashier/*`)** to receive incoming `WAITING_PAYMENT` orders in real time, ring up walk-in orders, confirm item availability face-to-face, edit unpaid orders on customer request with a live Receipt Preview, apply optional `Rp 500` cash rounding ("dibuletin"), manually enter cash received to get exact change + **Rupiah denomination change recommendations**, verify counter payments, print `58mm/80mm` thermal receipts containing the random Receipt ID, advance fulfillment states (`PAID → IN_PROGRESS → READY → COMPLETED`), and toggle `Sold Out` flags.
3. **Cafe Administrators (`ADMIN` Role — Authenticated):** Store managers/owners operating the **Admin Back-Office (`/admin/*`)** to monitor store KPIs and revenue charts (including **Rounding Nominal** tracked both standalone and as its own category inside Total Revenue), manage products/options/MinIO media and discount coupon quotas, inspect all orders and Cashier edit/action audit logs, generate Today/Weekly/Monthly Sales PDF reports with export history, manage tables/QR codes, and onboard verified staff accounts via real Email OTP.

### 1.2 6-Part JTBD (Jobs-To-Be-Done) Value Proposition
| Dimension | Specification |
| :--- | :--- |
| **Who** | Walk-in guests seated inside StarsGlu Cafe, front-counter Cashiers managing order intake and cash/QRIS settlement, and Cafe Admins overseeing catalog, staff security, and financial reporting. |
| **Why** | Peak-hour counter queues slow service, verbal customization causes barista errors, forcing app downloads or customer signup causes immediate drop-off, short browser resets wipe slow customers' carts, stale stock causes checkout surprises, manual cash-change math slows the counter, and sequential order IDs invite prank guessing. |
| **What before** | Guests wait at the counter to read menus and dictate drink modifiers verbally; mobile web carts disappear when phones lock; out-of-stock items are discovered late; cashiers calculate change and `Rp 500` rounding mentally without edit trails; managers compile daily/monthly sales spreadsheets manually. |
| **How** | Three role-isolated web surfaces in one platform: (1) an account-free **Customer Web App** featuring a brand landing page (`/`) plus a QR-direct order menu (`/menu`) with always-available search/filter/categories, `2-hour` anti-reset cart persistence, structured options + optional requests, manual discount coupons, post-discount `11%` tax, real-time checkout stock check prompts, 30-min unpaid auto-cancel, and `/check-order` status tracking via random Receipt ID; (2) a focused **Cashier POS Workspace (`/cashier/*`)** with live unpaid editing, Receipt Preview, face-to-face availability confirmation, optional `Rp 500` rounding, manual cash input + Rupiah denomination change recommendations, `58mm/80mm` print receipt, and fulfillment control; and (3) an **Admin Back-Office (`/admin/*`)** with Dashboard analytics, standalone + categorized Rounding Nominal revenue tracking, Product/Coupon CRUD, All-Orders audit trails, Sales PDF reporting, and Email-OTP-verified Staff Account onboarding. |
| **What after** | Customers customize and submit accurate orders in under 60 seconds with zero registration, zero mid-browse cart loss, and instant out-of-stock prompts before payment; Cashiers settle cash/QRIS faster with denomination-guided change and 100% cash-drawer reconciliation; Admins oversee OTP-verified staff and auditable revenue/PDF reports with zero manual spreadsheets. |
| **Alternatives** | Traditional counter-only queues, paper order slips, or third-party delivery/loyalty apps requiring mandatory customer registration, phone OTPs, and per-order commissions. |

### 1.3 V1 Success Metrics (SMART OKRs)
| SMART Key Result Metric | Baseline | V1 Target | How Measured |
| :--- | :--- | :--- | :--- |
| **Account-Free Order Submission Time** | Verbal counter queue (no self-order) | `<= 60 seconds` median from `/menu` load to Checkout Slip generation | Frontend OpenTelemetry timing (`menu_loaded` → `order_submitted`) |
| **Real-Time Cashier Queue Latency** | Manual verbal/paper handoff | `< 2.0 seconds` p95 from customer submit to Cashier queue SSE render | Backend commit timestamp vs. Cashier SSE receive metric in Prometheus |
| **Mid-Browse Cart Survival Rate** | Reload clears in-memory state | `100%` of in-progress carts restored across tab reload/phone lock within `2-hour` sliding window | Automated Playwright E2E persistence & reload suite |
| **Checkout Stock-Check Accuracy** | Sold-out items discovered at counter | `100%` of newly sold-out cart items caught with an explicit customer prompt on `Proceed to Payment` | Backend atomic stock check + Playwright E2E out-of-stock tests |
| **Unpaid Auto-Cancel & Quota Recovery** | Manual cleanup of abandoned orders | `100%` of `WAITING_PAYMENT` orders > `30 minutes` auto-cancelled and coupon quota restored within `60s` | Background worker integration tests + Prometheus auto-cancel counter |
| **IDR Billing & Rounding Reconciliation** | Manual end-of-day cash tally | `100%` exact integer IDR match where `Total Revenue = Product Net Sales + Tax 11% + Rounding Nominal` across Invoices, Dashboard, and Sales PDFs | PostgreSQL transactional invariant tests + reconciliation assertions |
| **Security, Email OTP & Anti-Enumeration** | Unprotected/sequential endpoints | `0` sequential public IDs; `100%` of new staff accounts verified via Email OTP & strong password rules; `100%` of unauthorized cross-role requests return `401`/`403` | Backend TDD security suite + Playwright RBAC/OTP verification tests |

---

## 2. Scope Boundaries

### 2.1 In-Scope (V1 — Current Build Cycle)
- **Customer Web App (`/` & `/menu` — Account-Free, Mobile-First):**
  - **Brand Landing Page / Homepage (`/`):** Public introduction to **StarsGlu Cafe** (brand hero, signature highlights preview, store info/in-cafe ordering guide, `Order Menu` CTA → `/menu`, and `Check Order Status` CTA → `/check-order`).
  - **QR-Direct Order Menu (`/menu`):** Universal Cafe QR code routes seated guests directly to `/menu` (bypassing `/` homepage, zero `?table=` param, zero Daily PIN, zero accounts).
  - **Always-Available Search, Filter & Categorization on `/menu`:** Sticky/persistent keyword search bar, category pills (`All`, `Coffee`, `Non-Coffee`, `Pastries`, configured categories), and filter controls (`In Stock Only`, option tags like `Hot`/`Iced`, price sort) accessible at all times while browsing.
  - **`2-Hour` Anti-Reset Guest Session & Cart Persistence:** `localStorage` + `httpOnly` Redis `guest_session_id` cookie (`2-hour` sliding TTL).
  - **Product Customization & Optional Requests:** Structured option groups (**Temperature**, **Cup Size**, **Sugar Level**, **Ice Level**, paid add-ons) + free-text **Optional Request** note.
  - **Manual Discount Coupons & Post-Discount 11% Tax:** Browse active coupons manually, apply max 1 coupon per order (with atomic global quota), and compute `ROUND((Subtotal - Discount) * 0.11)` in integer IDR.
  - **Checkout-Time Stock Verification Prompt:** Clicking **"Proceed to Payment"** triggers a live authoritative stock check; if any item in the cart became `Sold Out` while the customer was choosing products, an explicit **Out-of-Stock Message Prompt** lists the unavailable item(s) and lets the customer remove them or return to `/menu` without wiping valid items.
  - **Free-Form Customer Name, Manual Table Entry (`T01`–`T20`) & 30-Min Auto-Cancel:** Payment intent (`QR` Static QRIS or `Cash`) generates a `WAITING_PAYMENT` Checkout Slip (`Customer Name + Table + Short Counter Code`); capped at max `2` active unpaid orders per IP/session and auto-cancelled after **30 minutes** if unpaid.
  - **Dedicated Order Status Check Page (`/check-order`):** Customer enters the **non-incremental 8-character random Receipt ID (`SGC-XXXXXXXX`)** printed on the cashier's receipt to inspect live status (`PAID → IN_PROGRESS → READY → COMPLETED`) and their finalized IDR bill.
- **Cashier POS Workspace (`/cashier/*` — `CASHIER` Role, Unified Admin Visual System):**
  - Authenticated login routing `CASHIER` accounts directly to `/cashier/orders`.
  - Live SSE order queue (`WAITING_PAYMENT` → `PAID` → `IN_PROGRESS` → `READY` → `COMPLETED`) with toggleable new-order audio chime and **`+ New Walk-In Order`** creation.
  - **Live `WAITING_PAYMENT` Order Editor:** Add/edit/remove items, quantities, options, or notes on unpaid orders with a live **Receipt Preview** and **Auto Coupon Re-Validation** (detaches coupon, restores quota, recalculates 11% tax if subtotal drops below min spend).
  - Mandatory **Face-to-Face Item Availability Double-Confirmation** checkbox before payment verification.
  - Counter **`QR ↔ Cash` payment method switch** and optional **`Rp 500` Cash Rounding ("Dibuletin": Yes/No, rounding UP)** for Cash only.
  - **Built-In Manual Cash Change Calculator & Rupiah Denomination Recommender:** Cashier manually inputs exact cash paid by the customer (`cash_received_idr`); system subtracts `final_total_idr` to display exact `cash_change_idr` AND generates a recommended **Indonesian Rupiah bill/coin breakdown** (`Rp 100.000`, `Rp 50.000`, `Rp 20.000`, `Rp 10.000`, `Rp 5.000`, `Rp 2.000`, `Rp 1.000`, `Rp 500`, `Rp 200`, `Rp 100`).
  - Payment verification (`WAITING_PAYMENT → PAID`), hard immutability lock on paid orders, generation of unguessable random Receipt ID (`SGC-XXXXXXXX`) & invoice (`INV-YYYYMMDD-XXXXXX`), browser-printable **`58mm/80mm` thermal receipt CSS (`window.print()`)**, fulfillment transitions (`PAID → IN_PROGRESS → READY → COMPLETED`), quick `In-Stock / Sold Out` toggles, and immutable Cashier Edit/Action Audit logging.
- **Admin Back-Office (`/admin/*` — `ADMIN` Role):**
  - **Dashboard (`/admin/dashboard`):** Sales Revenue chart, Total Products, All-Time Completed Orders, Top Product Sales, Recent Orders, and **Rounding Nominal** shown both as a standalone total and as its own revenue category inside Total Revenue.
  - **Products (`/admin/products`):** Category, Product, and Option Group CRUD; direct image uploads (`JPG/PNG/WebP`, `<= 2MB`) to **MinIO / S3-compatible Object Storage**; `In-Stock / Sold Out` toggles; and **Product Action Audit History**.
  - **Coupons (`/admin/coupons`):** Discount coupon CRUD with atomic global usage quota tracking.
  - **Orders (`/admin/orders`):** All transactions across every status with multi-criteria filtering + full **Order & Cashier Edit Audit History** (including 30-min auto-cancellations).
  - **Sales (`/admin/sales`):** Today, Weekly, and Monthly WIB summaries with filtering, standalone **`Rounding Nominal`** calculation joined into **`Total Revenue`** as its own dedicated revenue category (`Rounding Nominal`), **PDF Report export**, and **PDF Export/Print Audit History**.
  - **Tables & Cafe QR (`/admin/tables`):** Manage table codes (`T01`–`T20`) and generate/print the universal Cafe QR code encoding **`<BASE_URL>/menu`**.
  - **Staff Accounts & Email OTP Onboarding (`/admin/staff`):** Create `ADMIN` and `CASHIER` accounts requiring **Email, Phone Number, Username, Password (mixed characters + numbers + symbols), and Retype Password**, verified via a **real 6-digit Email OTP** sent via SMTP (Gmail or any standard email provider), plus password reset and instant account deactivation/session revocation.

### 2.2 Out-of-Scope (Deferred to V2 — Do Not Build in V1)
- Separate Barista login role or kitchen display hardware integration (excluded in V1 to minimize system attack surface).
- Post-payment order voids, partial refunds, or split-bill per seat (paid orders are strictly immutable in V1).
- Automated dynamic payment gateway webhooks (Midtrans / Xendit QRIS auto-settlement).
- Customer accounts, login, profiles, loyalty points, delivery ordering, store locator / maps, merchandise catalog, and calorie badges.
- Native ESC/POS USB/Bluetooth printer SDK drivers (V1 uses browser `window.print()` with `58mm/80mm` CSS).
- Multi-branch / multi-tenant cafe management.

### 2.3 Explicit Non-Goals (Never Build)
- Mandatory customer registration, customer OTP/SMS verification, or customer PII collection for ordering.
- Sequential/auto-incrementing public order, invoice, or receipt lookup IDs in URLs or API responses.
- Remote off-site ordering or delivery dispatch.
- Storing payment card data (PCI-DSS scope) or saving uploaded product images to local container filesystems.

---

## 3. User Roles & Permissions Matrix

| Capability | Guest Customer (Unauthenticated) | Cashier (`CASHIER` Role) | Admin (`ADMIN` Role) | Unauthenticated Access to Protected API |
| :--- | :---: | :---: | :---: | :---: |
| View Landing Page (`/`), browse/search/filter `/menu`, view active coupons | Allowed | Allowed | Allowed | N/A (Public Read) |
| Run checkout stock validation & submit `WAITING_PAYMENT` order | Allowed (Max 2 active unpaid/IP; else `429`) | Allowed (Walk-in via `/cashier`) | Allowed | N/A |
| Check paid order status via random Receipt ID (`/check-order`) | Allowed (Rate-limited; `404` if unpaid/invalid) | Allowed | Allowed | N/A (Public Scoped Read) |
| Access `/cashier/*` workspace & Cashier SSE order stream | Denied (`401` → `/login`) | Allowed | Allowed | `401 Unauthorized` |
| Edit `WAITING_PAYMENT` items, confirm availability, use Change Calculator, verify payment & print receipt | Denied (`401`) | Allowed (`409` once `PAID`) | Allowed (`409` once `PAID`) | `401 Unauthorized` |
| Advance order status (`PAID → IN_PROGRESS → READY → COMPLETED`) & cancel `WAITING_PAYMENT` | Denied (`401`) | Allowed | Allowed | `401 Unauthorized` |
| Toggle product `In-Stock / Sold Out` | Denied (`401`) | Allowed | Allowed | `401 Unauthorized` |
| View `/admin/dashboard` & `/admin/orders` (all history + audit logs) | Denied (`401`) | Denied (`403 Forbidden`) | Allowed | `401 Unauthorized` |
| Create/Edit/Archive Products, Options, MinIO Images & Product Audit History | Denied (`401`) | Denied (`403 Forbidden`) | Allowed | `401 Unauthorized` |
| Manage Discount Coupons & Global Quotas (`/admin/coupons`) | Denied (`401`) | Denied (`403 Forbidden`) | Allowed | `401 Unauthorized` |
| View Sales Summary (with `Rounding Nominal` category), Export PDF & PDF Export History (`/admin/sales`) | Denied (`401`) | Denied (`403 Forbidden`) | Allowed | `401 Unauthorized` |
| Manage Tables, Universal `/menu` QR (`/admin/tables`) & Staff Email-OTP Accounts (`/admin/staff`) | Denied (`401`) | Denied (`403 Forbidden`) | Allowed | `401 Unauthorized` |

---

## 4. Core User Journeys (1:1 Playwright POM Mapping)

1. **Journey 1 — Storefront Homepage (`/`), QR-Direct `/menu` Search/Filter/Categorize & Cart Persistence:**
   `LandingPage (/)` → click `Order Menu` (or arrive directly at `MenuPage (/menu)` from Cafe QR) → use persistent Search bar, Category pills, and Availability/Price/Tag Filters → `ProductDetailDrawer` (select Hot/Iced, Cup Size, Sugar, Ice, add-on, Optional Request) → reload page (verify `2-hour` cart persists).
2. **Journey 2 — Checkout Stock Check Prompt, Manual Coupon, 11% Tax & `WAITING_PAYMENT` Slip:**
   `MenuPage (/menu)` → click `Proceed to Payment` → if an item just became `Sold Out`, `OutOfStockPromptModal` lists the item and allows clean removal without clearing remaining items → `CheckoutPage (/checkout)` (select Table `T04`, enter free-form Customer Name, browse & apply Discount Coupon, verify post-discount `11%` Tax, choose `QR` or `Cash`) → `CheckoutSlipModal` (displays `WAITING_PAYMENT`, Name, Table `T04`, Short Counter Code, 30-min countdown).
3. **Journey 3 — Cashier Edit, Availability Guard, `Rp 500` Rounding, Manual Cash Calculator + Denomination Recommendation & Print:**
   `StaffLoginPage (/login)` → `CashierOrdersPage (/cashier/orders)` (receives SSE order) → `CashierOrderDetailDrawer` (edits item quantity / adds item, sees live Receipt Preview & auto coupon check, ticks `"Item availability confirmed face-to-face"`, toggles `Dibuletin: Yes`, manually types `100000` cash paid → calculator shows `Change: Rp 31.000` + recommendation `1× Rp 20.000, 1× Rp 10.000, 1× Rp 1.000`, confirms payment) → `ThermalReceiptPrintView` (shows `INV-YYYYMMDD-XXXXXX`, `Pembulatan`, and random Receipt ID `SGC-XXXXXXXX`).
4. **Journey 4 — Customer Post-Payment Status Check (`/check-order`) & Cashier Fulfillment:**
   `CashierOrdersPage` advances `PAID → IN_PROGRESS → READY → COMPLETED`; Customer opens fresh browser context → `CheckOrderPage (/check-order)` → enters random Receipt ID `SGC-XXXXXXXX` → sees live status stepper & itemized IDR bill (invalid/unpaid IDs return `404`; flooding returns `429`).
5. **Journey 5 — Admin Dashboard (Rounding Nominal Category), Product CRUD (MinIO), Coupon CRUD & Audit Trails:**
   `StaffLoginPage (/login as ADMIN)` → `AdminDashboardPage (/admin/dashboard)` (verifies Revenue chart, Total Products, All-Time Completed Orders, Top Products, Recent Orders, and standalone + categorized `Rounding Nominal`) → `AdminProductsPage (/admin/products)` (creates/edits product with MinIO image + checks Product Audit History) → `AdminOrdersPage (/admin/orders)` (filters orders & inspects Cashier item-edit diff + timestamp audit trail).
6. **Journey 6 — Admin Sales Summary (`Rounding Nominal` Category), PDF Export & Export Audit History:**
   `AdminSalesPage (/admin/sales)` → toggles `Today` / `Weekly` / `Monthly` + filters → verifies `Rounding Nominal` standalone metric AND its own category row joined into `Total Revenue` → clicks `Export PDF Report` → verifies downloaded PDF and newly appended `PDF Export History` entry.
7. **Journey 7 — Admin Email-OTP Staff Onboarding, Password Complexity & RBAC Guard:**
   `AdminStaffPage (/admin/staff)` → enters `email`, `phone_number`, `username`, weak password (rejected inline), then valid mixed character+number+symbol password + matching `retype_password`, role `CASHIER` → submits → system dispatches 6-digit OTP email → enters OTP to activate account → logs in as `CASHIER` (routed to `/cashier/orders`, blocked `403` on `/api/v1/admin/*`) → `ADMIN` deactivates account (revokes session immediately to `401`).

---

## 5. Functional Requirements (`FR-01` – `FR-15`)

### `FR-01`: Brand Landing Page (`/`), Universal QR-Direct `/menu`, Manual Table Entry & Anti-Reset Session
- **Priority:** P0 | **Actors:** Guest Customer
- **Inputs & Validation:**
  - `/` renders the public **StarsGlu Cafe** introduction landing page with direct navigation to `/menu` and `/check-order`.
  - Universal physical Cafe QR encodes `<BASE_URL>/menu` directly (zero `?table=` param, zero Daily PIN, zero accounts).
  - `table_code`: required at checkout, chosen/entered from active tables (`T01`–`T20`, normalized uppercase).
- **Business Rules:**
  - First visit to `/` or `/menu` issues an opaque random `guest_session_id` cookie (`httpOnly; SameSite=Lax`, `2-hour` sliding TTL in Redis).
  - Cart items, options, optional requests, table code, free-form customer name, and selected coupon persist in browser `localStorage` with a `2-hour` sliding expiry refreshed on every interaction.
- **Acceptance Criteria:**
  - **Given** a guest visits `/`, **When** the page loads, **Then** it displays StarsGlu Cafe's brand introduction, store highlights, an `Order Now` link to `/menu`, and a `Check Order Status` link to `/check-order`.
  - **Given** a seated customer scans the Cafe QR opening `/menu`, adds 2 drinks, selects Table `T04`, and reloads 30 minutes later, **When** `/menu` loads, **Then** both customized drinks and Table `T04` remain intact without requiring login.

### `FR-02`: Always-Available Search, Filter, Categorization & Product Customization (`/menu`)
- **Priority:** P0 | **Actors:** Guest Customer
- **Inputs & Validation:**
  - Persistent sticky toolbar on `/menu` providing:
    - **Search:** live keyword input matching product name/description (`max 64 chars`, debounced `200ms`).
    - **Categorization:** horizontal category tabs (`All` + all active categories in `display_order`).
    - **Filters:** `In Stock Only` toggle, option-attribute filter chips (e.g., `Hot`, `Iced`), and sort selector (`Recommended`, `Price: Low to High`, `Price: High to Low`).
  - Product Detail drawer supports structured option groups (`SINGLE` required or `MULTIPLE` optional — Temperature, Cup Size, Sugar Level, Ice Level, paid add-ons) + free-text `optional_request` (`max 140 chars`).
- **Business Rules:**
  - All prices are integer IDR (`>= 1000`); line unit price = `base_price_idr + SUM(selected_option_price_delta_idr)`.
  - Combining search + category + filters evaluates as a logical `AND` intersection with a single-click `Reset Filters` button when zero items match.
  - Items with `is_available = false` show a `Sold Out` badge and disable `+` add controls.
- **Acceptance Criteria:**
  - **Given** a customer scrolls down `/menu`, **When** viewing lower products, **Then** the Search input, Category tabs, and Filter controls remain persistently accessible in the sticky menu header.
  - **Given** the customer selects Category `Coffee`, toggles `In Stock Only`, and searches `"Latte"`, **When** filtered, **Then** only available `Coffee` items containing `"Latte"` render.
  - **Given** `Cappuccino Latte` (`Rp 32.000`) with `Cup Size: Large (+Rp 6.000)`, `Sugar: Less Sugar`, and optional request `"Extra hot foam"`, **When** added, **Then** the cart stores unit price `Rp 38.000` and preserves all options and the optional request.

### `FR-03`: Checkout-Time Live Stock Verification & Out-of-Stock Customer Prompt
- **Priority:** P0 | **Actors:** Guest Customer
- **Inputs & Validation:**
  - `POST /api/v1/cart/validate-stock`: accepts `{ items: [{ product_id, option_ids[] }] }`.
- **Business Rules:**
  - Whenever the customer clicks **"Proceed to Payment"** from `/menu` (and again atomically inside `POST /api/v1/orders`), the backend queries current PostgreSQL `is_available` flags for every product and option in the cart.
  - If one or more items/options became `Sold Out` (or archived) while the customer was choosing products, the API returns `409 Conflict` (`ITEM_SOLD_OUT`) with an explicit `unavailable_items[]` array (`product_id`, `product_name`, `reason`).
  - The Customer UI intercepts this response and displays a prominent **Out-of-Stock Message Prompt Modal** naming the exact sold-out item(s) with actions: **`Remove Sold-Out Item(s) & Continue`** or **`Return to Menu`** — never silently wiping unaffected items from the cart.
- **Acceptance Criteria:**
  - **Given** a customer has `Cappuccino Latte` and `Butter Croissant` in their cart and Cashier marks `Butter Croissant` as `Sold Out` while the customer is still browsing, **When** the customer clicks `Proceed to Payment`, **Then** `POST /api/v1/cart/validate-stock` returns `409 Conflict` naming `Butter Croissant`, and the UI opens an Out-of-Stock prompt stating `"Butter Croissant is currently out of stock"` while keeping `Cappuccino Latte` in the cart.
  - **Given** the customer clicks `Remove Sold-Out Item(s) & Continue`, **When** confirmed, **Then** `Butter Croissant` is removed and checkout proceeds smoothly with `Cappuccino Latte`.

### `FR-04`: Manual Discount Coupon Browsing, Atomic Quota & Post-Discount 11% Tax Engine
- **Priority:** P0 | **Actors:** Guest Customer, Admin
- **Inputs & Validation:**
  - `GET /api/v1/coupons/active` lists active, non-expired, quota-remaining coupons for manual customer inspection.
  - Checkout accepts at most one optional `coupon_code` (`^[A-Z0-9_-]{3,32}$`).
- **Business Rules:**
  - Strictly **1 coupon per order** (no stacking).
  - Integer IDR math:
    - `PERCENT`: `discount_idr = ROUND(subtotal_idr * (discount_value / 100))`, capped at `max_discount_idr` (if set) and `<= subtotal_idr`.
    - `FIXED`: `discount_idr = MIN(discount_value, subtotal_idr)`.
    - **Post-Discount 11% Tax:** `taxable_idr = subtotal_idr - discount_idr`; `tax_idr = ROUND(taxable_idr * 0.11)`; `pre_rounding_total_idr = taxable_idr + tax_idr`.
  - **Atomic Global Quota:** Applying a quota-capped coupon executes `UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 AND used_count < max_uses` inside the order transaction (`0` rows → `409 Conflict`, `COUPON_QUOTA_EXHAUSTED`). Quota restores (`used_count - 1`) on cancellation, 30-min auto-cancel, or Cashier edit detachment.
- **Acceptance Criteria:**
  - **Given** cart subtotal is `Rp 100.000` and customer applies `STARS20` (`20%` off, min spend `Rp 50.000`), **When** calculated, **Then** `discount_idr = 20000`, `taxable_idr = 80000`, `tax_idr = 8800`, and `pre_rounding_total_idr = 88800`.
  - **Given** `FLASH10` has `max_uses = 1`, `used_count = 0`, **When** two customers submit concurrently with `FLASH10`, **Then** 1 succeeds (`201 Created`) and 1 fails (`409 Conflict`, `COUPON_QUOTA_EXHAUSTED`).

### `FR-05`: Account-Free Order Submission (`WAITING_PAYMENT`), Non-Incremental IDs & 30-Min Auto-Cancel
- **Priority:** P0 | **Actors:** Guest Customer, System Background Worker
- **Inputs & Validation:**
  - `table_code` (required, active), `customer_name` (free-form `1..60 chars`, required), `payment_method` (`QR` | `CASH`, required), `coupon_code` (optional), `items` (non-empty array), `Idempotency-Key` header (UUID v4).
- **Business Rules:**
  - Primary `order_id` is cryptographically random **UUID v4** (zero sequential IDs).
  - Server authoritatively re-verifies product availability (`FR-03`) and re-computes all prices, discounts, and `11%` tax from PostgreSQL.
  - Commits as `order_status = 'WAITING_PAYMENT'`, `payment_status = 'UNPAID'`, `expires_at = created_at + INTERVAL '30 minutes'`, and temporary random short slip code (`SLIP-XXXX`); `receipt_lookup_code` remains `NULL` until payment verification.
  - Rate limit: max **`2` active `WAITING_PAYMENT` orders** per IP / `guest_session_id` (`429 Too Many Requests`).
  - **30-Minute Auto-Cancellation Worker:** Distributed Redis-locked job running every `30 seconds` cancels `WAITING_PAYMENT` orders where `expires_at <= NOW()` (`AUTO_CANCELLED_UNPAID_30M`), restores coupon quota, logs a `SYSTEM` audit row, and broadcasts SSE updates.
- **Acceptance Criteria:**
  - **Given** valid checkout payload (`customer_name: "Budi"`, Table `T04`, `CASH`), **When** submitted, **Then** `POST /api/v1/orders` returns `201 Created` with UUID v4 `order_id`, `order_status: "WAITING_PAYMENT"`, `slip_code`, `expires_at`, and `receipt_lookup_code: null`.
  - **Given** an unpaid order with `FLASH10` exceeds `30 minutes`, **When** the worker runs, **Then** it transitions to `CANCELLED`, restores `FLASH10.used_count`, and logs a `SYSTEM` audit entry.

### `FR-06`: Dedicated Customer Order Status Check Page (`/check-order`) via Random Receipt ID
- **Priority:** P0 | **Actors:** Guest Customer
- **Inputs & Validation:**
  - `receipt_lookup_code`: non-incremental 8-character random alphanumeric ID printed on the cashier receipt (`^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$`, normalized uppercase).
- **Business Rules:**
  - `GET /api/v1/orders/lookup/:receiptCode` returns data **ONLY** for `PAID` orders (`PAID`, `IN_PROGRESS`, `READY`, `COMPLETED`). Unpaid, cancelled, or unknown IDs return uniform `404 Not Found`.
  - Strict Redis per-IP rate limiting (`15` failed lookups per `10 minutes` → `429 Too Many Requests`).
  - Auto-refreshes every `5 seconds` while order status is non-terminal (`PAID`, `IN_PROGRESS`, `READY`).
- **Acceptance Criteria:**
  - **Given** a customer enters `SGC-8K4M9P2X` from their cashier receipt in a fresh browser on `/check-order`, **When** submitted, **Then** the API returns `200 OK` displaying live status (`Paid → In Progress → Ready → Completed`) and the complete itemized IDR bill.
  - **Given** 16 invalid lookups arrive from the same IP in 5 minutes, **When** the 16th hits, **Then** the API returns `429 Too Many Requests`.

### `FR-07`: Staff Authentication, Two-Role RBAC (`ADMIN` / `CASHIER`) & Real Email-OTP Account Creation
- **Priority:** P0 | **Actors:** Admin, Cashier
- **Inputs & Validation:**
  - **Staff Login (`/login`):** `username` (or `email`), `password`.
  - **New Staff Account Creation (`/admin/staff` — `ADMIN` Only):**
    - `email`: valid RFC email (unique across active/pending staff; supports Gmail or any email provider).
    - `phone_number`: valid phone number (`^(\+62|62|0)[0-9]{8,13}$`).
    - `username`: unique alphanumeric/underscore (`^[a-zA-Z0-9_]{3,50}$`).
    - `role`: `ADMIN` | `CASHIER`.
    - `password`: **minimum 8 characters, MUST contain a mix of alphabetic characters (at least 1 uppercase + 1 lowercase), at least 1 digit (`0-9`), and at least 1 symbol (`!@#$%^&*()_+-=[]{}|;:,.<>?`)**.
    - `retype_password`: MUST exactly equal `password`.
  - **Email OTP Verification:** `otp_code` (6 numeric digits `^[0-9]{6}$`).
- **Business Rules:**
  - Submitting the Create Staff form creates the account in `status = 'PENDING_EMAIL_VERIFICATION'` (cannot log in yet), hashes the password with **Argon2id**, generates a cryptographically random 6-digit OTP stored hashed in Redis (`10-minute` TTL, max `5` attempts, `60-second` resend cooldown), and sends the OTP to the real email address via configured SMTP (Gmail SMTP / transactional email relay).
  - Entering the valid 6-digit OTP activates the account (`status = 'ACTIVE'`, `email_verified_at = NOW()`).
  - Active sessions use `httpOnly; SameSite=Lax; Secure` Redis-backed cookies (12-hour sliding TTL). Deactivating a staff account immediately deletes all their Redis sessions.
  - Admin cannot deactivate or demote their own active account (`409 Conflict`, `CANNOT_SELF_DEACTIVATE`).
- **Acceptance Criteria:**
  - **Given** Admin submits a new `CASHIER` account with password `"password123"` (no symbol/uppercase), **When** validated, **Then** the API returns `400 Bad Request` (`WEAK_PASSWORD`) and no OTP email is sent.
  - **Given** Admin submits mismatched `password` and `retype_password`, **When** validated, **Then** submission is rejected with `400 Bad Request` (`PASSWORD_MISMATCH`).
  - **Given** Admin submits valid `email`, `phone_number`, `username`, mixed char+number+symbol `password` + matching `retype_password`, **When** created, **Then** the user stays `PENDING_EMAIL_VERIFICATION` (login blocked with `403 EMAIL_NOT_VERIFIED`), a 6-digit OTP is dispatched via SMTP, and submitting the correct OTP transitions the user to `ACTIVE` allowing login.
  - **Given** a logged-in `CASHIER` calls any `/api/v1/admin/*` route, **When** checked, **Then** the API returns `403 Forbidden`.

### `FR-08`: Dedicated Cashier POS Queue, Walk-In Orders & Fulfillment Transitions (`/cashier/orders`)
- **Priority:** P0 | **Actors:** Cashier, Admin
- **Inputs & Validation:**
  - Queue tabs: `Waiting Payment`, `Paid / Queue`, `In Progress`, `Ready`, `Completed Today`.
  - `+ New Walk-In Order` modal supports `table_code` (`T01`–`T20` or `COUNTER`), `customer_name`, items/options, optional coupon, and `payment_method`.
- **Business Rules:**
  - New orders stream via Redis Pub/Sub SSE (`< 2s` p95) with a toggleable browser audio chime.
  - Cashier owns all fulfillment transitions: `WAITING_PAYMENT → PAID` (via `FR-10`) or `CANCELLED` (with `cancel_reason`); `PAID → IN_PROGRESS → READY → COMPLETED`.
  - Advancing `WAITING_PAYMENT` directly to `IN_PROGRESS` is rejected (`409 Conflict`, `PAYMENT_REQUIRED`).
- **Acceptance Criteria:**
  - **Given** a customer submits an order, **When** committed, **Then** it renders in Cashier `Waiting Payment` within `2 seconds` via SSE.
  - **Given** an order is `WAITING_PAYMENT`, **When** Cashier attempts `PATCH /status` to `IN_PROGRESS`, **Then** the API returns `409 Conflict` (`PAYMENT_REQUIRED`).

### `FR-09`: Cashier Live `UNPAID` Order Editing, Receipt Preview & Auto Coupon Re-Validation
- **Priority:** P0 | **Actors:** Cashier, Admin
- **Inputs & Validation:**
  - `PUT /api/v1/cashier/orders/:orderId/items`: updated `items[]`, optional `table_code`, `customer_name`, `coupon_code`.
- **Business Rules:**
  - Allowed strictly while `payment_status === 'UNPAID'` (`WAITING_PAYMENT`); returns `409 Conflict` (`ORDER_IMMUTABLE`) on any `PAID`/`COMPLETED`/`CANCELLED` order.
  - Auto Coupon Re-Validation detaches the coupon, restores `used_count - 1`, and recalculates `11%` tax if the edited subtotal falls below `min_subtotal_idr`.
  - Live **Receipt Preview** renders exact post-edit Subtotal, Discount, 11% Tax, optional Rounding, and Grand Total before confirmation.
  - Every edit inserts an immutable `order_audit_logs` record (`actor_user_id`, `action = 'ORDER_EDITED_BY_CASHIER'`, `before_snapshot`, `after_snapshot`, exact timestamp).
- **Acceptance Criteria:**
  - **Given** Cashier adds `1x Espresso` to an `UNPAID` order, **When** saved, **Then** the Receipt Preview updates totals including `11%` tax and `order_audit_logs` persists the Cashier's ID, exact before/after item diff, and timestamp.
  - **Given** an order is `PAID`, **When** `PUT /items` is called, **Then** the API returns `409 Conflict` (`ORDER_IMMUTABLE`).

### `FR-10`: Availability Guard, Optional `Rp 500` Rounding ("Dibuletin"), Manual Cash Calculator + Rupiah Denomination Recommender & Print Receipt
- **Priority:** P0 | **Actors:** Cashier, Admin
- **Inputs & Validation:**
  - `POST /api/v1/cashier/orders/:orderId/verify-payment`:
    - `availability_confirmed`: boolean (MUST be `true`, else `400 AVAILABILITY_CONFIRMATION_REQUIRED`).
    - `confirmed_payment_method`: `QR` | `CASH` (supports counter switching).
    - `apply_cash_rounding`: boolean (`Yes` / `No`; valid ONLY for `CASH`; forced `false` for `QR`).
    - `cash_received_idr`: required **manually typed integer** `>= final_total_idr` when `confirmed_payment_method === 'CASH'` (zero pre-filled auto-confirm); null for `QR`.
    - `payment_reference`: optional short note (`max 64 chars`).
- **Business Rules:**
  - Row-locked transaction (`SELECT ... FOR UPDATE`).
  - **Optional `Rp 500` Cash Rounding ("Dibuletin" — Round UP):**
    - When `CASH` AND `apply_cash_rounding === true`: `remainder = pre_rounding_total_idr % 500`; `rounding_adjustment_idr = remainder === 0 ? 0 : (500 - remainder)`; `final_total_idr = pre_rounding_total_idr + rounding_adjustment_idr`.
    - Otherwise: `rounding_adjustment_idr = 0`; `final_total_idr = pre_rounding_total_idr`.
  - **Built-In Manual Cash Change Calculator & Rupiah Denomination Recommender:**
    - Cashier manually types the customer's cash amount (`cash_received_idr`).
    - System computes `cash_change_idr = cash_received_idr - final_total_idr` (blocking submit with inline error if `< 0`).
    - System runs a deterministic greedy breakdown over Indonesian Rupiah denominations `[100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100]` (plus any remainder `< 100` displayed explicitly if `Dibuletin: No`) and displays the recommended bills/coins to hand back (e.g., `Change Rp 31.000 → 1× Rp 20.000, 1× Rp 10.000, 1× Rp 1.000`).
  - Generates unique random `receipt_lookup_code` (`SGC-XXXXXXXX`) and `invoice_number` (`INV-YYYYMMDD-XXXXXX`), creates an immutable `invoices` record, marks order `PAID`, logs `PAYMENT_VERIFIED`, and opens browser **`58mm/80mm` thermal receipt print view (`window.print()`)** displaying StarsGlu Cafe header, `SGC-XXXXXXXX`, itemized order, Discount, `Tax 11%`, `Pembulatan (Rounding Nominal)`, Final Total, Cash Received, and Change.
- **Acceptance Criteria:**
  - **Given** an unpaid order with `pre_rounding_total_idr = 68534`, **When** Cashier confirms availability (`true`), selects `CASH` + `Dibuletin: Yes`, and manually inputs `cash_received_idr = 100000`, **Then** the calculator displays `final_total_idr: 69000` (`rounding_adjustment_idr: 466`), `cash_change_idr: 31000`, and denomination recommendation `1× Rp 20.000, 1× Rp 10.000, 1× Rp 1.000`, and submitting creates an immutable invoice with random `SGC-XXXXXXXX`.
  - **Given** `cash_received_idr` is left blank or `< final_total_idr`, **When** Cashier attempts to confirm a `CASH` payment, **Then** submission is blocked client-side and returns `400 Bad Request` (`INSUFFICIENT_CASH`) server-side.
  - **Given** two cashier tabs submit `verify-payment` simultaneously on the same order, **When** both finish, **Then** exactly 1 succeeds (`200 OK`) and 1 fails (`409 Conflict`, `ALREADY_PAID`).

### `FR-11`: Admin Dashboard Analytics & `Rounding Nominal` Revenue Category (`/admin/dashboard`)
- **Priority:** P1 | **Actors:** Admin
- **Inputs & Validation:**
  - Timeframe selector (`7d` | `30d` | `12m`, default `30d` WIB).
- **Business Rules:**
  - Aggregates strictly from immutable `invoices` (`PAID` / `COMPLETED` orders):
    - **Total Revenue (IDR):** Includes Product Net Sales + Tax 11% + **`Rounding Nominal`** (`total_revenue_idr = SUM(final_total_idr)`).
    - **Standalone `Rounding Nominal` KPI Card:** Displays `total_rounding_nominal_idr` alone so Admin can audit rounding cash surplus at a glance.
    - **Revenue by Category Breakdown:** Lists each product category's net sales PLUS **`Rounding Nominal`** as its own dedicated revenue category row so category totals reconcile transparently with Total Revenue.
    - **Sales Revenue Chart**, **Total Products** (active non-archived), **Total Orders Completed (All-Time History)**, **Top 5 Product Sales**, and **Recent 10 Orders**.
- **Acceptance Criteria:**
  - **Given** completed orders generate `Rp 100.000` net product sales, `Rp 11.000` tax, and `Rp 1.500` total rounding across Cash orders, **When** Admin views `/admin/dashboard`, **Then** `Total Revenue` displays `Rp 112.500`, the standalone `Rounding Nominal` metric displays `Rp 1.500`, and `Rounding Nominal` appears as its own category entry (`Rp 1.500`) in the revenue breakdown.

### `FR-12`: Admin Product CRUD, MinIO Media Uploads & Product Action Audit History (`/admin/products`)
- **Priority:** P0 | **Actors:** Admin (CRUD + Audit), Cashier (`In-Stock / Sold Out` toggle only)
- **Inputs & Validation:**
  - Category (`name`, `display_order`), Product (`category_id`, `name`, `description`, `price_idr >= 1000`, `is_available`, option groups/options), Image upload (`JPG/PNG/WebP`, `<= 2MB`, magic-byte verified, uploaded to MinIO/S3 with UUID object key).
- **Business Rules:**
  - Delete performs soft archive (`archived_at = NOW()`).
  - Every product creation, edit, option update, image replacement, `Sold Out` toggle (Admin or Cashier), and archive writes an immutable `product_audit_logs` record (`actor_user_id`, `actor_role`, `action`, `before_snapshot`, `after_snapshot`, timestamp).
- **Acceptance Criteria:**
  - **Given** Admin uploads a `400KB` WebP image and creates `StarsGlu Signature Latte` at `Rp 30.000`, **When** saved, **Then** the file persists in MinIO/S3 (zero local container disk storage), `/menu` displays it immediately, and `product_audit_logs` logs `PRODUCT_CREATED`.
  - **Given** a `3MB` PNG or `.svg` file is uploaded, **When** submitted, **Then** the API returns `400 Bad Request` (`INVALID_IMAGE_FILE`).

### `FR-13`: Admin All-Orders Explorer, Filtering & Complete Order Audit History (`/admin/orders`)
- **Priority:** P0 | **Actors:** Admin
- **Inputs & Validation:**
  - Filters: `order_status`, `payment_status`, `payment_method`, `table_code`, `date_from` / `date_to` (WIB), `search` (`receipt_lookup_code`, `invoice_number`, `slip_code`, `customer_name`), pagination.
- **Business Rules:**
  - Clicking any order displays the frozen invoice snapshot (if paid) and chronological `Order Action Audit History` (Submit → Cashier item edits with exact diffs & timestamps → Payment verification & rounding → Fulfillment steps or `SYSTEM` 30-min auto-cancel).
- **Acceptance Criteria:**
  - **Given** a Cashier edited an unpaid order at `15:20 WIB`, **When** Admin opens that order's Audit History on `/admin/orders`, **Then** the timeline displays the Cashier's username, `15:20 WIB`, and exact added/removed/modified line items.

### `FR-14`: Admin Sales Summarization (Today/Weekly/Monthly), `Rounding Nominal` Category, PDF Report & Export History (`/admin/sales`)
- **Priority:** P1 | **Actors:** Admin
- **Inputs & Validation:**
  - `period`: `TODAY` | `WEEKLY` | `MONTHLY` (WIB `UTC+7`), optional `reference_date`, `payment_method` (`ALL` | `QR` | `CASH`), `coupon_code` filter.
- **Business Rules:**
  - Aggregates from immutable `invoices`:
    - `gross_subtotal_idr`, `total_discount_idr`, `net_product_sales_idr`, `total_tax_11_idr`, standalone **`total_rounding_nominal_idr`**, and **`total_revenue_idr`** (`net_product_sales_idr + total_tax_11_idr + total_rounding_nominal_idr`).
    - Revenue Category Summary table explicitly includes **`Rounding Nominal`** as its own dedicated category alongside product categories (`Coffee`, `Non-Coffee`, `Pastries`, etc.) plus `QR` vs. `Cash` payment split.
  - **`POST /api/v1/admin/sales/export-pdf`** generates a downloadable `application/pdf` report mirroring these exact figures and atomically logs an immutable `sales_report_export_logs` entry (`export_id` UUID v4, `actor_user_id`, `period`, `filter_snapshot_json`, `invoice_count`, `total_revenue_idr`, `total_rounding_nominal_idr`, `exported_at`), displayed in **PDF Export History** on `/admin/sales`.
- **Acceptance Criteria:**
  - **Given** today (WIB) has 1 `QR` invoice (`net: 30000`, `tax: 3300`, `rounding: 0`, `total: 33300`) and 1 `CASH` invoice (`net: 61742`, `tax: 6792`, `rounding: 466`, `total: 69000`), **When** Admin queries `/admin/sales?period=TODAY`, **Then** `total_rounding_nominal_idr = 466` (shown both standalone and as the `Rounding Nominal` category), and `total_revenue_idr = 102300`.
  - **Given** Admin exports a `MONTHLY` PDF report, **When** download returns `200 OK` (`application/pdf`), **Then** a new row immediately appears in `PDF Export History` showing the Admin username, `MONTHLY`, active filters, and exact timestamp.

### `FR-15`: Admin Coupon CRUD & Table Registry / Universal `/menu` QR Generator
- **Priority:** P0/P1 | **Actors:** Admin
- **Inputs & Validation:**
  - Coupons (`/admin/coupons`): `code`, `discount_type` (`PERCENT` | `FIXED`), `discount_value`, `min_subtotal_idr`, `max_discount_idr?`, `max_uses?`, `starts_at`, `expires_at`, `is_active`.
  - Tables (`/admin/tables`): `table_code` (`^[A-Z0-9-]{2,10}$`, seeded `T01`–`T20`), `is_active`, plus printable **Universal Cafe QR** encoding `<BASE_URL>/menu`.
- **Acceptance Criteria:**
  - **Given** Admin opens `/admin/tables`, **When** viewing the Cafe QR preview, **Then** the generated QR code encodes `<BASE_URL>/menu` directly (not `/` homepage and not `?table=`).

---

## 6. Screen Inventory & UI State Matrix

| Surface | Route | Purpose | Loading | Populated | Empty | Validation Error | API Error | Permission Guard |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Customer** | `/` | StarsGlu Cafe brand landing/introduction page with `Order Menu` & `Check Order` CTAs | Hero & highlight skeletons | Brand intro, featured drinks, hours/in-cafe guide, CTAs | Fallback static highlights | N/A | Non-blocking highlight retry | Public (Account-Free) |
| **Customer** | `/menu` | Universal QR destination: sticky Search, Filter & Category tabs, 2-col product grid, cart bar | Fixed-height card skeletons (0 CLS) | Product cards, `Sold Out` badges, active filter pills, cart bar | `"No products match your search/filters"` + `Reset Filters` | Search cap (`64` chars) | Retry banner (`"Unable to load menu"`) | Public (Account-Free) |
| **Customer** | `/menu` *(Detail Drawer)* | Product image, options (Temp, Size, Sugar, Ice, add-ons), Optional Request, IDR total | Drawer skeleton | Option radio/checkbox groups, note input, sticky `Add to Cart` | N/A | Inline highlight on missing required option | Toast + retry | Public (`Sold Out` disables CTA) |
| **Customer** | `/checkout` | Live stock-check gate (`OutOfStockPromptModal`), manual Table (`T01`–`T20`), Customer Name, Manual Coupon picker, 11% Tax, `QR`/`Cash` | Stock-check & submit spinner | Itemized cart, coupon picker, tax breakdown, Checkout Slip modal | `"Your cart is empty"` + Back to `/menu` CTA | Missing table/name, ineligible coupon | `409 ITEM_SOLD_OUT` prompt modal, `409 COUPON_QUOTA_EXHAUSTED`, `429` | Public (Max 2 unpaid/IP) |
| **Customer** | `/check-order` | Dedicated order status tracker via cashier receipt's random ID (`SGC-XXXXXXXX`) | Lookup card skeleton | Live stepper (`Paid → In Progress → Ready → Completed`) + IDR bill | `"Enter the Order ID printed on your cashier receipt"` | Invalid `SGC-` format hint | `404` (`"Order ID not found"`), `429` cooldown banner | Public (Paid orders only; rate-limited) |
| **Staff Auth** | `/login` | Unified `ADMIN` & `CASHIER` login | Submit spinner | Username/email + password form | N/A | Required-field inline errors | `"Invalid credentials"` / `"Email OTP verification pending"` | Redirects logged-in staff to role home |
| **Cashier** | `/cashier/orders` | Live SSE queue (`Waiting Payment` → `Completed`), audio chime, `+ New Walk-In`, Order Editor + Receipt Preview, Availability Checkbox, `Dibuletin` Yes/No, Manual Cash Input + Rupiah Denomination Change Recommender, `58mm/80mm` print, `Sold Out` drawer | Queue skeletons | Live cards/table, Receipt Preview, Change Calculator & denomination chips, Print trigger | `"No orders in this status"` | Cash blank or `< final total`, missing availability tick, missing cancel reason | SSE reconnect banner; `409 ORDER_IMMUTABLE` / coupon-detached alert | Requires `CASHIER` or `ADMIN` (`401` → `/login`) |
| **Admin** | `/admin/dashboard` | KPI cards (`Total Revenue`, standalone `Rounding Nominal`, `Total Products`, `All-Time Completed Orders`), Sales Revenue chart, Category breakdown (incl. `Rounding Nominal`), Top Products, Recent Orders | KPI & chart skeletons | Interactive chart, category breakdown, Top Products, Recent Orders | `"No completed sales yet"` | Invalid timeframe | Retry banner | Requires `ADMIN` (`401`/`403`) |
| **Admin** | `/admin/products` | Product/Category/Option CRUD, MinIO image upload, stock toggles, Product Audit History tab | Table skeletons | Searchable table, Add/Edit modal, Audit History log | `"No products created yet"` | Price `< 1000`, image `> 2MB`/invalid MIME | Error toast preserving modal | Requires `ADMIN` (`401`/`403`) |
| **Admin** | `/admin/coupons` | Coupon CRUD + live `used_count / max_uses` quota display | Table skeletons | Coupon table with active toggle & quota meter | `"No discount coupons configured"` | Percent `> 100`, invalid date range | Error toast | Requires `ADMIN` (`401`/`403`) |
| **Admin** | `/admin/orders` | All-status order archive, filters, Order Detail & complete Cashier/System Audit Timeline | Table skeletons | Filterable table, status pills, Audit Timeline drawer | `"No orders match current filters"` | Invalid date range | Retry banner | Requires `ADMIN` (`401`/`403`) |
| **Admin** | `/admin/sales` | Today/Weekly/Monthly WIB summary, filters, standalone + categorized `Rounding Nominal`, `Export PDF`, PDF Export History table | KPI & table skeletons | KPI cards, Category summary (incl. `Rounding Nominal`), invoice table, Export Audit table | `"No completed invoices in selected period"` | Invalid date/period | PDF generation error toast | Requires `ADMIN` (`401`/`403`) |
| **Admin** | `/admin/tables` | Table list (`T01`–`T20`) CRUD + printable Universal Cafe QR (`<BASE_URL>/menu`) | Card skeletons | Table toggles + downloadable/printable `/menu` QR | `"No tables configured"` | Duplicate/invalid table code | Error toast | Requires `ADMIN` (`401`/`403`) |
| **Admin** | `/admin/staff` | Staff onboarding (`email`, `phone_number`, `username`, `password`, `retype_password`, `role`) + 6-digit Email OTP verification modal, password reset, active/deactivated status | Table skeletons | Staff table with verification/role badges, Create + OTP Verify modal | `"No staff accounts found"` | Weak password (missing char/number/symbol), password mismatch, invalid email/phone, wrong OTP | `409 CANNOT_SELF_DEACTIVATE`, SMTP dispatch error, OTP expired/max attempts | Requires `ADMIN` (`401`/`403`) |

---

## 7. Non-Functional Requirements (`NFR-01` – `NFR-04`)

- **`NFR-01` Performance:**
  - Customer & Staff apps: Mobile/Desktop LCP `< 2.0s`, CLS `< 0.05` (fixed aspect-ratio product cards & fixed-height skeletons).
  - API p95 latency `< 250ms` for `/menu`, stock checks, order submit, and `/check-order` lookups; Cashier SSE delivery `< 2.0s` p95; Sales PDF generation `< 3.0s` p95 (`<= 5,000` invoices).
- **`NFR-02` Accessibility:**
  - WCAG 2.1 AA compliance across all 3 surfaces: `0` critical or serious `axe-core` issues.
  - Full keyboard operability (`Tab`, `Enter`, `Escape` on drawers/modals), visible `:focus-visible` outlines, and `>= 4.5:1` contrast (including `#0F282F` foreground on `#02EFF0` Vivid Cyan fills).
- **`NFR-03` Security & Data Integrity:**
  - Zero sequential public IDs: UUID v4 entity URLs, 8-char crypto-random `SGC-XXXXXXXX` receipt check codes, 6-char random suffix for `INV-YYYYMMDD-XXXXXX`.
  - Passwords require mixed alphabetic characters (upper + lower), digits, and symbols (`>= 8` chars), hashed with Argon2id; new staff accounts require verified 6-digit Email OTP (`10-min` TTL, hashed in Redis, max 5 attempts) before activation.
  - Redis-backed `httpOnly; SameSite=Lax; Secure` sessions; strict 2-role RBAC (`ADMIN` vs. `CASHIER`).
  - All monetary values stored as PostgreSQL `INTEGER` IDR (zero floating-point math); row-level locking (`SELECT ... FOR UPDATE`) on payment verification, order edits, and coupon quotas.
  - Magic-byte validated MinIO image uploads (`JPG/PNG/WebP`, `<= 2MB`); Redis per-IP rate limiting on orders, `/check-order`, and OTP requests; Trivy CI scan failing on any `CRITICAL` CVE.
- **`NFR-04` High Availability, Portability & Observability (Kubernetes Runtime):**
  - Stateless Frontend (Nginx) and Backend (Fastify) pods deployed via **Helm** (`replicas: 2+`, HPA, PDB), **Nginx Ingress + Cert-Manager TLS**, **OpenTofu/Terraform**, and **Argo CD**.
  - Zero local container disk persistence: product media in **MinIO/S3**, sessions/SSE Pub-Sub/OTP/worker locks in **Redis**, transactional data in **PostgreSQL**, Email OTP via external **SMTP** (Mailpit container in local dev/CI; real Gmail/SMTP secret in production).
  - Backend exposes `/healthz`, `/readyz` (PostgreSQL + Redis + MinIO readiness), `/metrics` (Prometheus), and handles `SIGTERM` with `15s` graceful drain.
  - Full SRE stack (**OpenTelemetry, Prometheus, Grafana, Loki, Alertmanager**) + automated daily PostgreSQL `pg_dump` backup & verified restore drill.

---

## 8. Assumptions & Open Questions

1. **Receipt Lookup ID Prefix:** Updated from `IDC-XXXXXXXX` to **`SGC-XXXXXXXX`** to match **StarsGlu Cafe**. Let me know if you prefer a different prefix.
2. **Real Email OTP SMTP Configuration (Stage 2–4):** Production will connect via standard SMTP credentials (e.g., Gmail SMTP with an App Password or any SMTP relay injected via Kubernetes Secret), while local Stage 2 / CI Stage 3 testing will use a local **Mailpit** SMTP container so automated Playwright E2E tests can read real OTP emails cleanly without rate-limiting your personal Gmail inbox.

---

## 9. Stage 2.5 (V1.1 Stabilization & Delta)

Stage 2.5 introduces five locked V1.1 business-rule deltas rolled out incrementally across Batches `2.5A`–`2.5D`:

- **A1 — Unified 6-Char Code (`Batch 2.5C`):** A single 6-character tracking/counter code (`SGC-XXXXXX`, excluding `0/O/1/I`) is generated at order creation and usable immediately on `/check-order` from `WAITING_PAYMENT` through `COMPLETED`.
- **B1 — Service Charge & Tax Separation (`Batch 2.5B`):** Admin-editable `service_charge_idr` (default `Rp 2.000`, applied to Table, Counter, and `TAKE_AWAY` orders). `11%` PB1 Tax is calculated on `(Discounted Subtotal + Service Charge)` and accounted/displayed separately as **Government Tax Payable** — excluded from **Net Shop Revenue** (`Net Product Sales + Service Charge + Cash Rounding`).
- **C1 — 3-Tier RBAC (`Batch 2.5A`):**
  - `CASHIER`: `/cashier/*` and `/api/v1/cashier/*` only (`403` on `/api/v1/admin/*`).
  - `ADMIN`: `/admin/*` and `/api/v1/admin/*` only (`403` on `/api/v1/cashier/*`; redirected to `/admin/dashboard`; cannot create, edit, deactivate, or reset passwords of `DEVELOPER` accounts).
  - `DEVELOPER`: Full access to `/cashier/*`, `/admin/*`, and all audit/system views, with an exclusive UI surface switcher.
- **D1 — Strict URL/Param Canonicalization (`Batch 2.5C`):** Reject/strip vague, invalid, or custom-typed URL/query parameters via `replace` navigation back to the clean canonical route (preserving only allowlisted params such as valid `?table=T01..T20` on `/menu`), and reset search/filter state cleanly on page refresh.
- **E1 — Role-Aware Inactivity Auto-Logout (`Batch 2.5A` → `Batch 2.5E #27` → `Batch 2.5H #2`):** Sliding idle timeout enforced in Redis and the staff frontend (`T - 60s` accessible warning modal with "Stay Signed In" -> auto-logout -> one-time `sessionStorage` flash notice + clean `/login`): **`60 minutes` (`3600s`)** for `CASHIER` and **`15 minutes` (`900s`)** for `ADMIN` and `DEVELOPER`.
- **Non-Replayable Status URL Rule (`Batch 2.5H #2`):** Transient UI state (timeouts, notices, errors) must never be triggered from replayable URL query parameters; `/login` strips all query params via `replace` so refreshing or pasting `/login?reason=timeout` never replays a timeout notice.

---

## 10. V1.1 Enhancement Backlog (`#1–#27`)

### Batch 2.5E — Customer Session Isolation, POS Cleanup, Coupon Split, Walk-In QR & Role-Aware Timeout
- **#5 — Tab-Isolated Guest Cart Store:** Persist guest cart in `sessionStorage` (cleaning up any stale `localStorage` cart key on mount) so each browser tab starts with an isolated customer session while same-tab refreshes and `/menu -> /checkout` transitions keep the tab's cart intact.
- **#9 — Cashier Catalog Gear Button Removal:** Remove the redundant gear/settings customization icon button next to `+` on product cards in Cashier's `Edit / Walk-in Catalog` (keep only the `+` add-to-cart control).
- **#10 — Remove `Counter` Walk-In Destination:** Remove `Counter` (`COUNTER`) from selectable walk-in/table destination lists in Cashier POS and backend/MSW selectable lists so only `Take Away` (`TAKE_AWAY`) and active tables (`T01`, `T02`, ...) are offered (retaining display label fallback for historical `COUNTER` records).
- **#12 — Cashier `Paid / Queue` FIFO Timestamps:** Display exact WIB entry time (`Entered HH:MM WIB`) on every `Paid / Queue` card and enforce strict FIFO ordering (`paid_at ASC, created_at ASC`).
- **#13 — Cashier `Ready` & `Completed Today` Inspection:** Allow Cashiers to click any order in `Ready` and `Completed Today` to inspect full read-only order details (line items, options, customer item notes, destination, `SGC-XXXXXX` code, totals) while keeping `"View / Print Thermal Receipt"` strictly restricted to `Paid / Queue`.
- **#15 — Cashier Catalog `K` Badge Removal:** Remove the `⌘K`/`K` shortcut badge inside the search input of Cashier's `Edit / Walk-in Catalog`.
- **#16 — Split Coupon Availability (`Available` vs `Unavailable`):** In Customer Checkout and Cashier POS coupon pickers, separate active coupons into `Available Coupons (To Use)` (eligible & selectable) and `Unavailable Coupons (To Use)` (disabled with explicit unmet reason badge: minimum spend, unmet combo items, or quota exhausted).
- **#17 — Gateway-Ready Scannable Customer QR on Walk-In Creation:** Define backend `PaymentGatewayAdapter` (`createQrisCharge(order)` returning `{ provider, qr_payload, expires_at, provider_ref }`) with a V1 local QRIS payload generator, and show a Walk-In Customer QR modal/panel containing QRIS Payment QR (when `QR` & `WAITING_PAYMENT`) and Live Order Status QR (`/check-order` + `SGC-XXXXXX`).
- **#18 — Cashier/Admin Cancel Unpaid (`WAITING_PAYMENT`) Order Only:** Allow `CASHIER`, `ADMIN`, and `DEVELOPER` to cancel/remove an order ONLY when `order_status === 'WAITING_PAYMENT'` behind a mandatory confirmation dialog; reject `PAID`/`IN_PROGRESS`/`READY`/`COMPLETED` with `409 ORDER_IMMUTABLE`, restore coupon quota atomically, and log an immutable audit entry.
- **#19 — Customer Checkout Red Notice Confirmation:** Add `"I have confirmed item availability with the customer"` checkbox inside a prominent high-contrast red notice box (WCAG 2.1 AA) on `CheckoutPage`.
- **#27 — Role-Aware Cashier 1-Hour Idle Timeout:** Extend `CASHIER` sliding idle timeout to `60 minutes` (`3600s`, warning modal at `59m`), while keeping `ADMIN` & `DEVELOPER` at `15 minutes` (`900s`, warning modal at `14m`).

### Batch 2.5F — Queued V1.1 Enhancements (`#2, #3, #4, #6, #7, #8, #11, #14, #20, #21, #22, #23, #24, #25, #26`)
- Tracked enhancement items `#2, #3, #4, #6, #7, #8, #11, #14, #20, #21, #22, #23, #24, #25, #26` deferred to Batch 2.5F.

### Batch 2.5G — Free $0 RFC 6238 Google Authenticator TOTP 2FA (`#1` — Complete)
- **#1 — Two-Step Staff TOTP 2FA & Recovery Codes:** Enforce two-step login across `CASHIER`, `ADMIN`, and `DEVELOPER` (`POST /api/v1/auth/login` issuing a 5-minute single-use Redis `challenge_token` -> `TOTP_SETUP_REQUIRED` with offline QR SVG/manual Base32 secret and 8 single-use hashed backup recovery codes via `POST /api/v1/auth/totp/setup-verify`, or `TOTP_REQUIRED` via `POST /api/v1/auth/totp/verify` with 5-attempt Redis lockout), plus `/admin/staff` `2FA Active` / `2FA Pending Setup` badges, RBAC-protected `"Reset 2FA"` (`POST /api/v1/admin/staff/:id/reset-2fa`), and immutable `TOTP_ENROLLED` / `TOTP_VERIFIED` / `TOTP_BACKUP_USED` / `TOTP_RESET_BY_ADMIN` audit logs.

---

## 11. V1.2 Enhancement Backlog (`#1–#19`)

### Batch 2.5H — Login Hygiene, Uniform KPIs, Precision Timestamps, Dynamic QR & Check-Order Polish (`#1, #2, #3, #4, #6, #7, #10, #13, #17, #18, #19`)
- [x] **#1 — Clean Staff Login Page:** Remove the `"Back to Customer Menu"` link/text from `StaffLoginPage.tsx`.
- [x] **#2 — Global Non-Replayable Status URL Rule:** Never append `?reason=timeout` (or any transient status/error query param) to `/login`; write a one-time `sessionStorage` flag (`starsglu_login_notice = 'timeout'`) before navigating to clean `/login`, consume and delete it immediately on mount, and strip all query params on `/login` in `CanonicalUrl.tsx` so pasting `/login?reason=timeout` redirects to `/login` with no timeout banner. Transient UI state (timeouts, notices, errors) must never be triggered from replayable URL query params.
- [x] **#3 — Dashboard Overview Endpoint Recent Orders:** Filter Dashboard Overview Recent Orders strictly to `COMPLETED` and `CANCELLED` orders only across backend, MSW mocks, and UI.
- [x] **#4 — Uniform KPI Row Styling & Distinct 11% PB1 Tax Card:** Apply the `Rounding Nominal` KPI card design uniformly to all other shop KPI cards in the same row across both Admin Dashboard Overview and Admin Sales, while giving `11% PB1 Tax Collected` a distinct, standalone visual design.
- [x] **#6 — Cashier Coupon Label Cleanup:** Remove `"(To Use)"` from Cashier POS coupon group headings so they read `Available Coupons` and `Unavailable Coupons`.
- [x] **#10 — Seconds-Precision WIB Timestamps (`HH:MM:SS WIB`):** Add seconds-precision WIB timestamps (`HH:MM:SS WIB`) ONLY on Cashier `Paid / Queue` order cards (`Entered HH:MM:SS WIB`) and Admin `Orders -> Inspect -> History Audit` timeline, keeping all other screens' existing timestamp formats unchanged.
- [x] **#13 — Admin Products `"Out of Stock"` Label:** Rename `"Sold Out"` to `"Out of Stock"` in Admin Products (`AdminProductsPage.tsx`, filter options, summary card, and status badges).
- [x] **#7 — Deployment-Aligned Dynamic QR URLs:** Ensure all generated QR URLs in Admin Tables & QR (`AdminTablesPage.tsx`, `tables.routes.ts` / `tables.service.ts`) and Cashier Walk-In QR (`WalkInQrModal.tsx`) align dynamically with `VITE_PUBLIC_APP_URL || window.location.origin` (frontend) and `PUBLIC_APP_URL` or `x-forwarded-proto` + `host` (backend), with zero hardcoded `localhost` or `127.0.0.1`.
- [x] **#17 — Exclude `Take Away` & `Counter` from Tables & QR:** Exclude `TAKE_AWAY` and `COUNTER` from Admin Tables & QR cards and QR actions (only physical tables and the Universal Cafe Menu QR appear in Tables & QR; keep `Take Away` selectable in Cashier POS walk-in orders).
- [x] **#18 — Check Order CTA Cleanup:** Remove the `"Order Something Else"` button/CTA from `CheckOrderPage.tsx` when viewing an order result.
- [x] **#19 — Check Order Cancelled Copy:** Change the `CANCELLED` status description text in `CheckOrderPage.tsx` from `"This order was cancelled and will not be prepared"` to `"This order was cancelled"`.

### Batch 2.5I — Staff Full Names, Compact ⋮ Actions, Stacked Role Confirm, Opt-In QR-Only 2FA, Developer-Only Audits, Inspect Pagination & GitHub Quick-Start (`#5, #8, #9, #11, #12, #14, #15, #16`)
- [x] **#11 & #12 — Staff Full Name & Historical Audit Snapshots (`006_staff_full_name_and_audit_fullname.sql`):** Require `Full Name` when creating or editing staff accounts (`CASHIER`, `ADMIN`, `DEVELOPER`), display `Full Name` in the Admin Staff directory, and store immutable `actor_full_name` snapshots across `order_audit_logs`, `sales_report_export_logs`, and `staff_audit_logs` surfaced across Order Inspect, Sales History Audit, and Staff History Audit.
- [x] **#15 & #5 — Compact Three-Dots (`⋮`) Row Menu & Stacked Role-Change Confirmation:** Consolidate Staff row actions into a keyboard-accessible portal three-dots (`⋮`) menu (`AdminStaffPage.tsx`) and enforce a stacked two-step confirmation dialog (`Current Role -> New Role` authorization impact -> `"Yes, Change Authorization Role"`) on every role change.
- [x] **#16 — Opt-In QR-Only Google Authenticator 2FA from Admin Staff:** Fresh/seeded staff boot with `totp_enabled = false` for direct login; `Setup / Enable 2FA` displays ONLY the scannable QR image (zero raw Base32 secret or Copy Key button in UI/API) plus 6-digit confirmation -> 8 single-use backup recovery codes -> `TOTP_REQUIRED` on subsequent logins; `Reset / Disable 2FA` enforces `403` if `ADMIN` targets `DEVELOPER`.
- [x] **#8 — Developer-Only Date-Filtered & Paginated Sales & Staff History Audits:** Enforce `DEVELOPER`-only (`403` + hidden UI sections for `ADMIN`) on `Sales History Audit` and `Staff History Audit`, supporting `All`, `Specific Date` (WIB), `From Date – To Date` (WIB), and `Previous`/`Next` pagination (`page_size=10`), while preserving `ADMIN` + `DEVELOPER` access to Order Inspect.
- [x] **#9 — Compact `<` / `>` Arrow Pagination in Order Details Inspect:** Paginate inspected order line items and History Audit entries (`4` per page, `Page X of Y`) cleanly in `AdminOrdersPage.tsx` and `AuditDrawer.tsx`.
- [x] **#14 — GitHub-Ready Demo Seed & Root `README.md`:** Clean idempotent cafe demo seed (`seed.ts` & MSW `db.ts`) plus Quick Start (Local Demo) documentation in `README.md`.

---

## 12. V1.3 Enhancement Backlog (`#1–#13`)

### Batch 2.5J — Customer Cart Drawer, Menu Pagination, Editable Universal QR & Tables UX (`#2, #8, #10, #11, #12, #13`)
- [x] **#2 — Realistic Cafe Demo Seed Data:** Upgrade `backend/src/infra/seed.ts` and MSW `frontend/src/mocks/db.ts` idempotently with realistic customer names, beverage/pastry customizations and notes, `12+` active products across categories, tables `T01–T20` (with descriptive labels on `T01–T12`), and multi-day `COMPLETED`/`CANCELLED`/`PAID`/`WAITING_PAYMENT` orders with human-readable audit logs.
- [x] **#8 — Admin Tables & QR Search & Pagination:** Add search filtering (by table code, label, or status) and client-side pagination (`8` tables per page, Previous/Next + page indicator) to `/admin/tables`, resetting to page `1` on search changes.
- [x] **#10 — Customer Cart Drawer / Viewer with Full Item Editing:** Add an accessible Cart trigger (with live item count & subtotal badge) on `/menu` opening a dedicated Customer Cart Drawer displaying every `sessionStorage` cart item with options, customer note, unit/line prices, quantity steppers, item removal feedback, and direct **Edit** (re-opening `ProductDetailDrawer` pre-populated with that cart line's options, qty, and note and updating that exact cart entry without creating duplicates), plus item editing on `/checkout`.
- [x] **#11 — Customer Menu Page Pagination:** Add client-side pagination (`6` products per page, Previous / Page Number / Next controls + `Showing X–Y of Z items` summary) to `/menu`, resetting to page `1` on category/search/filter changes with zero pagination URL query-param pollution.
- [x] **#12 — Editable Universal In-Café QR Target URL:** Add `007_store_qr_base_url.sql` (`store_settings.qr_base_url TEXT NULL`, defaulting to `PUBLIC_APP_URL` / active origin + `/menu`), make the Universal in-café QR target editable in `/admin/tables` (`http://` or `https://` validated, normalized cleanly without trailing `?` or duplicate query params, with **Save URL** and **Reset to Default Origin**), and derive all per-table QRs (`?table=<TABLE_CODE>`) directly from that saved target.
- [x] **#13 — Consolidated Table "More Action" Menu & Table Labels:** Consolidate `QR`, `Edit` (code + optional label/display name), `Deactivate` / `Activate`, and `Delete` into a single accessible portal **"More Action"** (`⋮`) dropdown menu per table card with mandatory confirmation modals on **Delete** and **Deactivate**.

### Batch 2.5K — Audit Readability, Multi-Facet Filtering & Admin Table Pagination (`#1, #3, #4, #5, #6, #7, #9`)
- [x] **#1 — Human-Readable Product Audit History:** Display clean sentences and field-level diffs (`Price`, `Category`, `Availability`, `Option Groups`) with `Actor Username + Full Name`, `Action` (`Product Created`, `Product Updated`, `Stock Status Changed -> Out of Stock / Available`, `Archived`), WIB timestamp, and pagination (`Page X of Y`, Previous / Next) in `/admin/products` with zero raw JSON blobs.
- [x] **#3 — Multi-Criteria Staff History Audit Filtering:** Filter `/admin/staff` (`GET /api/v1/admin/staff/audit`, `DEVELOPER`-only) by `Actor`, `Full Name`, `Action` (`All Actions`, `Staff Created`, `Staff Updated`, `Role Changed`, `Password Reset`, `2FA Enrolled`, `2FA Reset`, `Activated`, `Deactivated`, `Staff Deleted`), and WIB Date Mode (`All`, `Specific Date`, `From Date – To Date`), plus **Reset Filters** and pagination.
- [x] **#4 — Multi-Criteria Sales History Audit Filtering:** Filter `/admin/sales` (`GET /api/v1/admin/sales/export-history`, `DEVELOPER`-only) by `Full Name`, `Actor`, `Format` (`All Formats`, `PDF (.pdf)`, `Excel (.xlsx)`), and WIB Date Mode (`All`, `Specific Date`, `From Date – To Date`), plus **Reset Filters** and pagination.
- [x] **#5 — Admin Orders Pagination:** Paginate endpoint orders (`10` per page, `Showing X–Y of Z`, `Page P of T`, Previous / Next) on `/admin/orders`, resetting to page `1` on filter or search change.
- [x] **#6 — Admin Coupons Pagination:** Paginate coupons (`8` per page, `Showing X–Y of Z`, `Page P of T`, Previous / Next) on `/admin/coupons`, resetting to page `1` on search/status filter change.
- [x] **#7 — Admin Products Pagination:** Paginate products (`8` per page, `Showing X–Y of Z`, `Page P of T`, Previous / Next) on `/admin/products`, resetting to page `1` on category/search/stock filter change.
- [x] **#9 — Consolidated Unified "Filter" Button on Admin Orders:** Replace separate status pills on `/admin/orders` with one unified `"Filter"` button + active count badge opening an accessible popover for Order Status (`All`, `Completed`, `Cancelled`) and WIB Date Range Mode (`All Dates`, `Specific Date`, `From Date – To Date`) with **Apply Filters**, **Reset**, and Escape / outside-click dismissal.

---

## 13. V1.4 Enhancement Backlog (`#1–#3`)

### Batch 2.5L — Cashier-Only Availability Guard, Daily 3-Digit QRIS Unique Payment Code (`001–199`) & Paid Queue Timestamp Sort (`#1, #2, #3`)
- [x] **#1 — Customer Checkout Availability Checkbox Removal (Cashier-Only Guard):** Remove `"I have confirmed item availability with the customer"` from `CheckoutPage.tsx` so guests can submit orders directly once valid items, table, customer name, and payment method are chosen; keep face-to-face item availability confirmation strictly on the **Cashier POS** (`ReceiptPaymentPanel.tsx` / `verify-payment`).
- [x] **#2 — Daily-Resetting 3-Digit QRIS Unique Payment Code (`001–199`):** Add `008_qris_unique_payment_code.sql` (`unique_payment_code_idr`, `qris_wib_date`, and partial unique index freeing codes on cancellation) and allocate a random unused integer in `1..199` per WIB calendar day (`Asia/Jakarta`, resetting at `00:00:00 WIB`) for `QR` orders (`0` for `CASH`). Keep `subtotal_idr`, `discount_idr`, `service_charge_idr`, `11% PB1` tax, and Cash `Dibuletin` rounding unaffected; add `unique_payment_code_idr` onto `total_payable_idr` (`final_total_idr`), pass both into `PaymentGatewayAdapter.createQrisCharge(order)`, surface `+Rp XXX` and highlighted final 3 digits across `CheckoutSlipModal.tsx`, `WalkInQrModal.tsx`, `CheckOrderPage.tsx`, and `ReceiptPaymentPanel.tsx`, and separate `Unique Payment Code` from `Net Shop Revenue` and `11% PB1 Tax` in Admin Sales/Tax reconciliation.
- [x] **#3 — Cashier `Paid / Queue` Timestamp Sort (`Oldest First` / `Newest First`):** Add a clean sort toggle inside Cashier POS's **`Paid / Queue`** tab switching between **`Oldest First (FIFO)`** (default — `paid_at ASC, created_at ASC`) and **`Newest First`** (`paid_at DESC, created_at DESC`), while keeping the `Entered HH:MM:SS WIB` badge visible on every `Paid / Queue` card.

---

## 14. V1.5 Enhancement Backlog (`#1–#7`)

### Batch 2.5M — Landing Promo Carousel, Disabled-Button Validation Tooltips, Coupon Delete + `⋮` Action Menus & Cashier Queue Sort/Pagination (`#1–#7`)
- [x] **#1 — Auto-Rotating & Swipeable Advertising Hero Carousel (`MenuPage.tsx` / `HeroAdCarousel.tsx`):** Upgrade the large hero section at the top of the first customer landing page (`/menu`) into an Advertising Promo Carousel featuring `3–4` curated café promotional slides with crisp local SVG/brand artwork, promo badge, headline, subtitle, and optional category-filter CTA (without polluting URL query params), auto-advancing every `4.5s` (`4500ms`) while pausing on hover, focus-within, or active touch/drag, respecting `prefers-reduced-motion`, supporting touch swipe and desktop pointer drag (`40px` threshold) with wrap-around looping and drag-click suppression, accessible Prev/Next buttons, indicator dots (`aria-current="true"`), Left/Right arrow key navigation, and WCAG 2.1 AA compliance.
- [x] **#2 — Hover & Focus Validation Tooltip for Disabled Submit Buttons (`DisabledReasonTooltip.tsx`):** Wrap disabled submit buttons across Admin Staff (`AdminStaffPage.tsx`), Admin Coupons (`AdminCouponsPage.tsx`), Admin Products (`AdminProductsPage.tsx`), and Admin Tables & QR (`AdminTablesPage.tsx`) in a hoverable and keyboard-focusable tooltip (`role="tooltip"`, `aria-describedby`) dynamically listing the exact unmet validation reasons, alongside concise inline validation hints for touched or invalid fields.
- [x] **#3 — Delete Coupon in Admin Side (`DELETE /api/v1/admin/coupons/:id`):** Add RBAC-protected (`ADMIN` / `DEVELOPER`) coupon deletion across backend, MSW mocks, and `AdminCouponsPage.tsx` behind an explicit `"Delete Coupon"` confirmation modal, preserving historical orders' `coupon_code` snapshots and writing a `COUPON_DELETED` audit trail entry.
- [x] **#4 — Compact Three-Dots (`⋮`) Actions Dropdown on Admin Coupons & Admin Products:** Replace wide multi-button `Actions` columns in `AdminCouponsPage.tsx` and `AdminProductsPage.tsx` with the accessible portal-positioned three-dots (`⋮`) dropdown menu (`role="menu"`, Escape/outside-click/arrow-key navigation, zero table overflow clipping): Coupons (`Edit`, `Activate` / `Deactivate`, `Delete`); Products (`Edit`, `Mark Out of Stock` / `Mark Available`, `Audit History`, `Archive / Delete`).
- [x] **#5 — Cashier `Paid / Queue` Single-Button Sort Dropdown (`OrderQueuePane.tsx`):** Consolidate `Oldest First (FIFO)` and `Newest First` on `Paid / Queue` into a single compact accessible dropdown button (`role="menu"` / `menuitemradio`, Escape/outside-click dismissal).
- [x] **#6 — Cashier Queue Per-Tab Pagination (`OrderQueuePane.tsx`):** Add clean pagination (`Showing X–Y of Z`, `Page P of T`, `Previous` / `Next`, `5` order cards per page) across all 5 Cashier queue tabs (`Waiting Payment`, `Paid / Queue`, `In Progress`, `Ready`, `Completed Today`), resetting cleanly to page `1` when switching tabs or sort order while preserving live SSE updates.
- [x] **#7 — Cashier `In Progress` Sort & `HH:MM:SS WIB` Timestamp Parity (`OrderQueuePane.tsx`):** Equip `In Progress` with the same single-button sort dropdown (`Oldest First` / `Newest First`) and `Entered HH:MM:SS WIB` seconds-precision timestamp badge as `Paid / Queue`.

### V1.5 Wave-2 Backlog (`#1–#13`)

#### Batch 2.5N — Cashier Queue UX, Menu Autocomplete, Dashboard Tooltips, Sales Timestamp & Persistent Admin Sidebar (`#1, #2, #5, #6, #7, #8, #13`)
- [x] **#1 — Cashier Queue Sort Label Cleanup (`OrderQueuePane.tsx`):** Remove `"FIFO"` from the sort button and dropdown options on both `Paid / Queue` and `In Progress` tabs so labels read `Oldest First` and `Newest First`.
- [x] **#2 — Cashier Queue 6-Item Pagination (`OrderQueuePane.tsx`):** Change per-tab pagination page size from `5` to `6` orders per page across all Cashier queue tabs (`Waiting Payment`, `Paid / Queue`, `In Progress`, `Ready`, `Completed Today`).
- [x] **#5 — Admin Dashboard Clean KPI Row (`AdminDashboardPage.tsx`):** Remove secondary sub-caption/footer copy (such as `"All-time & settled orders"`) from `Net Shop Revenue` and all sibling KPI cards in the top row so each card renders a clean title and primary metric.
- [x] **#6 — Admin Sales `Net Shop Revenue` Date Format (`AdminSalesPage.tsx`):** Format the date range shown inside the `Net Shop Revenue` card from ISO `YYYY-MM-DD` to `DD MMM YYYY` style (e.g., `10 Dec 2026` in `Asia/Jakarta` WIB).
- [x] **#7 — Customer Menu Search Autocomplete (`MenuPage.tsx`):** Add an accessible combobox/listbox autocomplete dropdown (`role="combobox"`, `aria-expanded`, `aria-controls`, `role="listbox"`, `role="option"`, `ArrowDown`/`ArrowUp`/`Enter`/`Escape`, outside-click dismissal) suggesting matching products (name, category pill, IDR price, stock badge) and matching categories without polluting the URL with transient search query params.
- [x] **#8 — Admin Dashboard Informational Tooltips (`AdminDashboardPage.tsx`):** Add accessible hover and keyboard-focus informational tooltips (`role="tooltip"`, `aria-describedby`, keyboard-focusable info trigger) on every KPI card, every chart, and every table on the Admin Dashboard Overview page explaining metric formulas, WIB windows, and ranking/inclusion rules.
- [x] **#13 — Persistent Minimized Admin Sidebar (`AdminShell.tsx`):** Persist the Admin left sidebar collapsed/minimized state in `localStorage` (`starsglu_admin_sidebar_collapsed`) so it stays minimized across `/admin/*` route navigation and reloads until explicitly expanded.

#### Batch 2.5O — Audit Filter Popover, Admin Staff Onboarding & Actionable Error Recovery (`#3, #4, #9, #10, #11, #12`)
- [x] **#3 — Unified `"Filter"` Popover for Staff & Sales History Audits (`AuditFilterPopover.tsx`):** Replace the inline `AuditFilterBar` strip on `AdminStaffPage.tsx` and `AdminSalesPage.tsx` with a compact `"Filter"` button + active count badge opening an accessible portal popover (`role="dialog"`, Escape/outside-click close, mobile + desktop responsive) containing `Actor`, `Full Name`, `Action` / `Format`, WIB Date Modes (`All Dates`, `Specific Date`, `From Date – To Date`), **`Apply`**, and **`Reset Filters`**.
- [x] **#4 — Admin Staff RBAC Copy Cleanup (`AdminStaffPage.tsx`):** Remove the `"DEVELOPER, ... sessions immediately"` notice text from the Staff Accounts header.
- [x] **#9 — Consistent Add Staff Input Icons (`StaffOnboardingModal.tsx`):** Add matching leading icons on `Email`, `Phone Number`, `Username`, and `Full Name` inputs.
- [x] **#10 — Clear Email Verification Guidance (`StaffOnboardingModal.tsx`):** Remove `"New staff ... SMTP OTP"` copy and place a clear explanation directly under the `Email` input describing email confirmation prior to first sign-in and 2FA setup.
- [x] **#11 — Live Password Strength Signal (`StaffOnboardingModal.tsx`):** Add a real-time `Low` / `Medium` / `Strong` visual strength meter + status label paired with `>= 10` character complexity guidance (`uppercase`, `lowercase`, `number`, `symbol`) enforced consistently across shared contracts, backend, and UI.
- [x] **#12 — Actionable Error Recovery Guidelines (`ActionableErrorBanner.tsx` & `errorGuidance.ts`):** Render API, network, validation, authentication/2FA, coupon, and order errors across Customer, Cashier, and Admin views with a plain-language headline, concise explanation, concrete recovery steps, and Retry/Reset controls while preserving `role="alert"` and `aria-live="polite"`.

#### Batch 2.5P — V1.6 Admin Filter Popovers (`#1, #2`)
- [x] **#1 — Admin Orders Payment Method Filter Inside `"Filter"` Popover (`AdminOrdersPage.tsx`, `OrdersFilterPopover.tsx`, `ordersFilterState.ts`):** Remove the standalone `"All Methods"` payment dropdown from the outer Admin Orders toolbar and place the **Payment Method** selector (`All Methods`, `QRIS`, `CASH`) inside `OrdersFilterPopover.tsx` alongside order status and WIB date filters, incrementing the `"Filter"` active count badge when non-default, applying on **`Apply`**, and resetting back to `"All Methods"` on **`Reset Filters`**.
- [x] **#2 — Unified `"Filter"` Popover on Admin Products (`AdminProductsPage.tsx`, `ProductsFilterPopover.tsx`, `productsFilterState.ts`):** Replace the two standalone toolbar dropdowns (`"All Categories"` and `"All Stock States"`) with a single compact **`"Filter"`** button + portal-rendered popover (`role="dialog"`, Escape & outside-click dismissal, mobile viewport clamping) grouping **Category** (`All Categories` + active product categories) and **Stock State** (`All Stock States`, `In Stock`, `Out of Stock`) with **`Apply`**, **`Reset Filters`**, active count badge, and page `1` reset.

#### Batch 2.5Q — Test Folder Consolidation & Doc Separation *(Queued before Stage 3 — Task 1)*
- [ ] Consolidate unit, backend integration, and Playwright E2E test suites and split enhancement updates into `stories-updates.md` cleanly before Stage 3 containerization & CI (`Task 15`).