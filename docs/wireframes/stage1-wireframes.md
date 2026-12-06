# Stage 1 Wireframes & Layout Specification — StarsGlu Cafe (`US-03`)

- **Status:** Locked for Stage 1 Build
- **Authoritative FigCraft Artifact:** [`starsglu-stage1.figcraft`](file:///d:/AI%20Code%20Project/AI%20Projects/Coffe%20Shop/.worktrees/starsglu-v1/docs/wireframes/starsglu-stage1.figcraft) (generated live via FigCraft MCP across 3 pages, 28 artboards covering Desktop `1440×900`, Counter Tablet `1280×800`, Mobile `390×844`, interactive drawer/modal states, and `58mm`/`80mm` Monochrome Thermal Receipts)
- **Linked Specs:** `docs/DESIGN.md` | `docs/PRD.md` | `docs/Architecture.md` | `docs/PLAN.md` | `AGENTS.md`

---

## 1. Global Breakpoint, Grid & Shell Matrix (`DESIGN.md §1.2–§1.3`)

| Surface | Primary Viewport | Secondary Viewports | Grid / Layout | Shell Dimensions | Gutter / Outer Margin |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Customer App** (`/`, `/menu`, `/checkout`, `/check-order`) | `390×844` (Mobile) | `1440×900` (Desktop) | `2-col` mobile / `4-col` desktop product grid (`max-w: 1200px` landing, `1080px` menu, `720px` check-order) | `56px` sticky header, `104px` sticky `/menu` toolbar (`160px` ceiling), `64px` sticky bottom cart bar | `12px`/`16px` mobile; `20px`/`32px` desktop |
| **Cashier POS** (`/cashier/orders`) | `1440×900` (Desktop) | `1280×800` (Counter Tablet), `390×844` (Stacked Fallback) | `65%` fluid left pane (`minmax(0, 1fr)`) + `420px` docked right `ReceiptPaymentPanel` (`max-w: 1600px`) | `64px` top bar (WIB date, Total Orders, mode switcher, SSE status, audio chime, profile/logout) | `16px` gutter; `20px` outer margin |
| **Admin Back-Office** (`/admin/*`) | `1440×900` (Desktop) | `1280×800` (`64px` collapsed rail), `390×844` (slide-over drawer) | `240px` fixed left sidebar + `12-col` main workspace (`max-w: 1440px`) | `240px` sidebar (`64px` collapsed), `64px` top utility bar | `20px` gutter; `24px` outer margin |

### Locked Color Contrast & Typography Invariants
- **Brand Tokens (`frontend/src/styles/tokens.css`):** Storm Green `#0F282F`, Pure White `#FFFFFF`, Vivid Cyan `#02EFF0`, Accent Text `#007A7C`, Canvas `#F5F7F8`, Subtle Border `#E2E8EA`.
- **WCAG AA/AAA Contrast Rule:** **NEVER** place `#FFFFFF` text on `#02EFF0` (`1.44:1` fail). **ALWAYS** pair `#02EFF0` fills with Storm Green `#0F282F` foreground text/icons (`10.7:1` AAA). Use `#007A7C` for cyan-tinted text on white (`5.05:1` AA).
- **Fonts:** Display headings `Plus Jakarta Sans` (`500/600/700`), UI body `Inter` (`400/500/600/700`), Monospace (`SGC-XXXXXXXX`, `INV-YYYYMMDD-XXXXXX`, `SLIP-XXXX`, denominations, thermal receipt) `JetBrains Mono` (`400/500/600/700`).
- **Numeric Rule:** Every IDR amount (`Rp 69.000`), quantity, order count, KPI, denomination chip, and WIB timestamp declares `font-variant-numeric: tabular-nums`.

---

## 2. Page 1 — `01 Customer Surface` (`starsglu-stage1.figcraft`)

| Route / Overlay | Desktop Frame (`1440×900`) | Mobile Frame (`390×844`) | Drawn Components & States |
| :--- | :--- | :--- | :--- |
| `/` *(Landing)* | `Desktop 1440x900 — Customer Landing (/)` | `Mobile 390x844 — Customer Landing (/)` | `56px` sticky header (`BrandMark` + `Menu` / `Check Order`), Storm Green hero banner + Vivid Cyan `Order Menu ->` CTA + `Check Order Status` CTA, `4-col` (`2-col` mobile) Signature Highlights grid, 3 numbered In-Cafe Ordering step cards. |
| `/menu` *(Universal QR)* | `Desktop 1440x900 — Customer Menu (/menu)` | `Mobile 390x844 — Customer Menu (/menu)` | `56px` header, `104px` sticky toolbar (Search input max 64 chars + Sort select + Category pills `All`/`Coffee`/`Non-Coffee`/`Pastries` + `In Stock Only`, `Hot`, `Iced` filter chips), `4-col`/`2-col` `1:1` product cards (`Sold Out` danger badge + disabled `+`, in-cart cyan count badge), `64px` `StickyCartBar`. |
| `/menu` *(Overlays)* | `Desktop 1440x900 — Menu Overlays (ProductDetailDrawer & OutOfStockModal)` | `Mobile 390x844 — Menu Bottom Sheet (88vh)` | `440px` desktop right drawer / `88vh` mobile bottom sheet with `16:10` image, `SINGLE` required radio pills (`Hot`/`Iced`, `Regular`/`Large +Rp 6.000`), `MULTIPLE` modifier chips (`Less Sugar`, `Extra Shot +Rp 5.000`), `Optional Request` textarea (`14/140`), qty stepper, sticky `Add to Cart — Rp 38.000`, plus `OutOfStockPromptModal` (`409 ITEM_SOLD_OUT`) preserving valid items. |
| `/checkout` | `Desktop 1440x900 — Customer Checkout (/checkout)` | `Mobile 390x844 — Customer Checkout (/checkout)` | Table selector (`T01`–`T20`), free-form Customer Name (`1–60` chars), manual `STARS20 (-Rp 20.000)` coupon card + `Browse Coupons` trigger, `QR Static QRIS` vs `Cash` radio cards, itemized integer IDR breakdown (`Subtotal`, `Discount`, `Tax 11%`, `Total Due`), `Confirm Order` CTA, and `CheckoutSlipModal` preview (`WAITING_PAYMENT`, `SLIP-8K4M`, `29:45`). |
| `/check-order` | `Desktop 1440x900 — Customer Check Order (/check-order)` | `Mobile 390x844 — Customer Check Order (/check-order)` | Auto-uppercased `JetBrains Mono` `SGC-8K4M9P2X` input, `Check Status` CTA, connected 4-step progress stepper (`1. PAID` → `2. IN PROGRESS` → `3. READY` [Vivid Cyan highlight] → `4. COMPLETED`) with `5s` auto-refresh, and itemized IDR receipt breakdown (`INV-20261207-9X4K2P`, `Pembulatan`, `TOTAL`). |

---

## 3. Page 2 — `02 Cashier POS Surface` (`starsglu-stage1.figcraft`)

- **`Desktop 1440x900 — Cashier POS (/cashier/orders) 65/35 Split-Pane`:**
  - **Top Bar (`64px`):** `StarsGlu POS`, WIB Date (`Mon, 07 Dec 2026 (WIB)`), `Total Orders: 14` pill, segmented `Live Order Queue` / `Edit / Walk-In Catalog` switcher, green `Live SSE` dot badge, `Chime: ON` toggle, `Rina (CASHIER) | Logout`.
  - **Left Fluid Pane (`~65%`):** Queue filter tabs (`Waiting Payment (3)`, `Paid (2)`, `In Progress (1)`, `Ready (1)`, `Completed Today (7)`), `+ New Walk-In Order` CTA, interactive order cards with `SLIP-` / `SGC-` monospace IDs, status pills, tabular IDR totals, and `27:40` expiry countdown.
  - **Right Docked `ReceiptPaymentPanel` (`420px`):** `SLIP-8K4M -> SGC-XXXXXXXX`, editable `Guest` & `Table` fields, itemized `Order List` with `40×40` thumbnails, modifier notes, and `[- 1 +]` controls, Live Receipt Summary (`Subtotal`, `Tax 11%`, `Pembulatan +Rp 466`, `GRAND TOTAL Rp 69.000`), mandatory face-to-face availability checkbox, `QRIS (Exact) | Cash` segmented toggle, `Dibuletin: No | Yes (+Rp 466)` toggle, unprefilled manual `Cash Received (IDR)` input (`Rp 100.000`), `Change Due: Rp 31.000` with Rupiah Denomination Recommender chips (`1× Rp 20.000`, `1× Rp 10.000`, `1× Rp 1.000`), Vivid Cyan `Verify Payment & Print Receipt` CTA, and `Cancel Unpaid Order` action.
- **`Tablet 1280x800 — Cashier POS Catalog Edit Mode`:**
  - Shows amber SSE disconnect banner (`Reconnecting live queue...` + `Refresh Queue`), left `Edit / Walk-In Catalog` search, Category status cards (`Coffee (8) — Available` in Storm Green, `Non-Coffee (4) — Available`, `Pastries (3) — Need to re-stock`), `4-col` product grid with `+` add / qty badge / `[Toggle: In Stock / Sold Out]`, and right `420px` docked panel with amber `Coupon STARS20 detached` auto-revalidation alert and `Save Unpaid Edits` CTA.
- **`Mobile 390x844 — Cashier POS Stacked`:** Responsive single-column Queue/Catalog switcher + selected order receipt & payment settlement card.
- **Monochrome Thermal Receipts (`@media print`):**
  - `Thermal Receipt 80mm (302px Monochrome @media print)` & `Thermal Receipt 58mm (220px Monochrome @media print)`: Pure `#000000` on `#FFFFFF`, `JetBrains Mono`, `1.5px` boxed `CHECK ORDER ID: SGC-8K4M9P2X` + `/check-order`, `INV-20261207-9X4K2P`, WIB timestamp, Guest/Table/Cashier metadata, aligned item rows, `Subtotal`, `Tax 11%`, `Pembulatan`, `TOTAL`, `Cash Paid / Change`.

---

## 4. Page 3 — `03 Admin Back-Office` (`starsglu-stage1.figcraft`)

- **Navigation Shell:** Fixed `240px` left sidebar (`Dashboard`, `Products`, `Coupons`, `Orders`, `Sales`, `Tables & QR`, `Staff`, plus `Open Cashier POS ->` link) collapsing to `64px` tablet rail or mobile slide-over drawer (`390×844`), paired with `64px` top utility bar.

| Route | Desktop Frame (`1440×900`) | Mobile Frame (`390×844`) | Drawn Components & Data Invariants |
| :--- | :--- | :--- | :--- |
| `/admin/dashboard` | `Desktop 1440x900 — Admin Dashboard (/admin/dashboard)` | `Mobile 390x844 — Admin Dashboard (/admin/dashboard)` | 4-card KPI strip (`Total Revenue Rp 112.500`, standalone `Rounding Nominal Rp 1.500` in Storm Green, `Total Products 24`, `Completed Orders 1.248`), 7-day `Sales Revenue (WIB)` vertical bar chart (`300px`, Storm Green + Cyan peak bar), reconciled `Revenue by Category` card featuring **`Rounding Nominal (Category) Rp 1.500`**, `Top 5 Product Sales`, and `Recent Orders`. |
| `/admin/products` | `Desktop 1440x900 — Admin Products (/admin/products)` | `Mobile 390x844 — Admin Products (/admin/products)` | Filter bar (`Search`, `Category`, `Stock`), `52px` rows with thumbnails, IDR prices, `In Stock`/`Sold Out` pills, `Edit \| Audit \| Archive`, MinIO upload note (`<= 2MB`), and `480px` `Product Audit History` slide-over drawer with chronological `Before -> After` cards. |
| `/admin/coupons` | `Desktop 1440x900 — Admin Coupons (/admin/coupons)` | *(Responsive stacked cards)* | `+ Create Coupon` CTA, coupon rules (`STARS20 20%`, `FLASH10 Rp 10.000`), and live atomic quota badges (`14 / 100 Used`, `0 / 1 Used`). |
| `/admin/orders` | `Desktop 1440x900 — Admin Orders (/admin/orders)` | `Mobile 390x844 — Admin Orders (/admin/orders)` | Search (`SGC-`, `INV-`, `SLIP-`) + status/method filters, archive rows (`COMPLETED`, `IN_PROGRESS`, `CANCELLED (30M)`), and `Order Audit Timeline` drawer (`ORDER_CREATED -> ORDER_EDITED_BY_CASHIER -> PAYMENT_VERIFIED -> FULFILLMENT`). |
| `/admin/sales` | `Desktop 1440x900 — Admin Sales (/admin/sales)` | `Mobile 390x844 — Admin Sales (/admin/sales)` | `TODAY | WEEKLY | MONTHLY` WIB toggle, 4 KPI cards (`Net Product Sales Rp 91.742`, `Tax 11% Rp 10.092`, standalone `Rounding Nominal Rp 466`, `Total Revenue Rp 102.300`), Category Breakdown with dedicated `Rounding Nominal` category row, Vivid Cyan `Export PDF Report` CTA, and `sales_report_export_logs` table. |
| `/admin/tables` | `Desktop 1440x900 — Admin Tables (/admin/tables)` | `Mobile 390x844 — Admin Tables (/admin/tables)` | Universal Cafe QR card with drawn QR matrix encoding `https://cafe.starsglu.id/menu` directly + `Print Table Tent QR` CTA + `T01`–`T20` & `COUNTER` status grid. |
| `/admin/staff` | `Desktop 1440x900 — Admin Staff (/admin/staff)` | `Mobile 390x844 — Admin Staff (/admin/staff)` | Staff directory (`ADMIN` / `CASHIER` roles only; `409 CANNOT_SELF_DEACTIVATE` indicator) + `2-Step Staff Onboarding Modal` (Step 1: Email, Phone, Username, Role, live 5-check strong password checklist + Retype match; Step 2: 6-digit OTP segmented digit boxes `[4][8][2][9][1][6]`, `09:42` expiry, `60s` resend cooldown). |

---

## 5. V1 Visual Guardrails & Forbidden-Widget Exclusions (`DESIGN.md §6`)

- **Customer Surface Rejections:** NO user greeting/profile avatar, NO loyalty points badge, NO `Pick Up / Delivery` switcher, NO store locator/maps, NO merchandise section, NO vouchers bottom nav tab, NO calorie stamps.
- **Cashier POS Rejections:** NO warm green/beige reference palette (strictly Storm Green/White/Cyan), NO `Dine In / Take Away` toggle, NO sequential `#27362` order numbering, NO pre-filled `cash_received_idr` input.
- **Admin Surface Rejections:** NO blue/purple reference palettes, NO `Upgrade to Premium` card, NO `Marketplace Sync` or third-party payment gateway cards, NO `Dark Mode` toggle, NO `Document Compliance` / `Storage Usage` widgets, NO Barista role.
