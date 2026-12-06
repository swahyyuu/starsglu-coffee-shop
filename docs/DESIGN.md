# Visual Design & UI System Specification (DESIGN.md): StarsGlu Cafe

- **Status:** Locked for V1 Build
- **Version:** 1.0.0
- **Reference Sources:**
  - Global Brand Palette: `Color Palette.jpg` (Pure White `#FFFFFF`, Storm Green `#0F282F`, Vivid Cyan `#02EFF0`, Brand Gradient `#0F282F → #02EFF0`)
  - Customer Mobile UI Layout: `Coffee Shop UI Design Example 2.jpg`
  - Cashier POS Split-Pane Layout: `Coffee Shop UI Design Cashier.jpg`
  - Admin Back-Office Tables & Queue Layout: `Coffee Shop UI Design Admin Dashboard for Document.jpg`
  - Admin Back-Office Sidebar, KPIs & Analytics Layout: `Coffee Shop UI Design Admin Dashboard for Summary.jpg`
- **Linked Specs:** `docs/PRD.md` | `docs/Architecture.md` | `docs/stories.md` | `AGENTS.md`
- **Stage 0B / Stage 1 Consumers:** AntiGravity `/brand` & `/design-system`, `figcraft` MCP, `/design`, `/ui-ux-pro-max`, `/ui-styling`, `/impeccable`, `/a11y-debugging`, `/debug-optimize-lcp`

---

## 1. Visual Direction & Layout Architecture

### 1.1 Brand Mood & Cross-Surface Cohesion
**StarsGlu Cafe** uses a **crisp, architectural modern coffeehouse** aesthetic across all three web surfaces—unifying high-contrast **Storm Green (`#0F282F`)** authority, clean **Pure White (`#FFFFFF`)** canvases, and energized **Vivid Cyan (`#02EFF0`)** operational accents.
- **Customer Web App (`/` & `/menu`):** Touch-first, airy, appetizing beverage photography on cool-neutral white/mist cards with persistent search/filter/category ergonomics and unmistakable `Sold Out` / checkout status cues.
- **Cashier POS Workspace (`/cashier/orders`):** High-speed 2-pane split layout optimized for counter tablets and desktops—left catalog & live queue switching (`~65%`) paired with a docked right `Purchase Receipt & Payment` panel (`~35%`) containing the live Receipt Preview, `Dibuletin` toggle, and manual Cash Denomination Recommender.
- **Admin Back-Office (`/admin/*`):** Calm, data-dense operational dashboard with a fixed left navigation rail, 4-column KPI strip, clean white cards, interactive revenue charts, and filterable audit tables.

### 1.2 Viewport Targets, Grids & Container Specs (FigCraft & Playwright Matrix)
| Surface | Primary Viewport | Secondary Viewport | Grid System | Max Width | Gutter | Outer Margin |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Customer App** (`/`, `/menu`, `/checkout`, `/check-order`) | `390×844` (Mobile) | `1440×900` (Desktop centered shell) | `4-col` mobile / `12-col` desktop (`2-col` menu grid on mobile, `4-col` on desktop) | `1200px` (`/` landing) / `480px` mobile-optimal or `1080px` responsive (`/menu`) | `12px` mobile / `20px` desktop | `16px` mobile / `32px` desktop |
| **Cashier POS** (`/cashier/orders`) | `1440×900` (Desktop) | `1280×800` (Counter Tablet Landscape) | `Split-Pane` (`65%` Fluid Left + `420px` Fixed Docked Right Receipt Panel) | `100%` fluid (`max 1600px`) | `16px` | `20px` |
| **Admin Back-Office** (`/admin/*`) | `1440×900` (Desktop) | `1280×800` (Laptop) / `390×844` (Collapsible Drawer) | `240px` Fixed Left Sidebar + `12-col` Main Workspace | `1440px` main container | `20px` | `24px` |

### 1.3 Shell Dimensions & `4px` Spacing Scale
- **Customer Header:** `56px` height; sticky `/menu` Search + Category + Filter toolbar adds `104px` compact collapsible band (`160px` combined sticky ceiling). Sticky bottom Cart Bar: `64px` height + safe-area inset.
- **Cashier POS Top Bar:** `64px` height (StarsGlu Cafe wordmark, live WIB date, `Total Orders` counter pill, Queue View / Catalog Edit switcher, SSE connection dot + toggleable audio chime bell, Cashier profile badge).
- **Admin Shell:** `240px` fixed left sidebar (`64px` collapsed tablet mode); `64px` top utility bar (page title, global quick search, staff profile & logout).
- **Strict `4px` Spacing Rhythm:**
  - `--space-1: 4px` (micro icon/label gap)
  - `--space-2: 8px` (compact badge/chip padding)
  - `--space-3: 12px` (mobile grid gutter, form label-to-input gap)
  - `--space-4: 16px` (standard card internal padding on mobile, stack gap)
  - `--space-5: 20px` (desktop gutter, POS section gap)
  - `--space-6: 24px` (desktop card padding, Admin page padding)
  - `--space-8: 32px` (major section spacing)
  - `--space-12: 48px` (landing page vertical rhythm)

---

## 2. Color & Semantic Token Palette (WCAG 2.1 AA Verified)

> **Critical Contrast Rule for Vivid Cyan (`#02EFF0`):** `#02EFF0` has high relative luminance (`0.68`) and fails WCAG contrast against white (`1.44:1`). Therefore:
> 1. **NEVER** place `#FFFFFF` text on `#02EFF0`, and **NEVER** use `#02EFF0` as body text on white surfaces.
> 2. On `#02EFF0` fills, **ALWAYS** use Storm Green (`#0F282F`) foreground text/icons (`10.7:1` — WCAG AAA).
> 3. For cyan-tinted links/labels on light surfaces, use `--color-accent-text: #007A7C` (`5.05:1` — WCAG AA).

```css
:root {
  /* === Core Brand Tokens (From Color Palette.jpg) === */
  --color-white: #FFFFFF;
  --color-storm-green: #0F282F;          /* Primary Brand Anchor, Dark Surfaces, Primary Text */
  --color-storm-green-800: #1A3A43;      /* Primary Button Hover / Elevated Dark */
  --color-storm-green-600: #4A5D63;      /* Tonal Ramp Mid-Dark (Palette Swatch) */
  --color-storm-green-400: #8D999D;      /* Tonal Ramp Mid-Light (Palette Swatch) */
  --color-storm-green-200: #CDD3D5;      /* Tonal Ramp Light (Palette Swatch) */

  --color-vivid-cyan: #02EFF0;           /* Primary Highlight Accent (Pair ONLY with #0F282F text) */
  --color-vivid-cyan-400: #5AF4F5;       /* Cyan Tint Ramp — Secondary Chart / Focus Glow */
  --color-vivid-cyan-200: #A4FAFA;       /* Cyan Tint Ramp — Soft Selection Ring */
  --color-vivid-cyan-100: #E6FBFB;       /* Cyan Tint Ramp — Active Pill / Selected Row Bg */
  --color-accent-text: #007A7C;          /* WCAG AA Accessible Cyan Text on White (5.05:1) */

  --gradient-brand: linear-gradient(135deg, #0F282F 0%, #095C63 55%, #02EFF0 100%);
  --gradient-brand-card: linear-gradient(145deg, #0F282F 0%, #0D4249 68%, #008B8E 100%);

  /* === Surface Ladder === */
  --bg-canvas: #F5F7F8;                  /* App Canvas (Admin, Cashier POS, Customer Backdrop) */
  --bg-surface: #FFFFFF;                 /* Cards, Tables, Drawers, Receipt Panel */
  --bg-surface-subtle: #EEF2F3;          /* Search Inputs, Inactive Pills, Table Headers */
  --bg-elevated: #FFFFFF;                /* Modals, Popovers, Sticky Cart Bar */
  --bg-dark-surface: #0F282F;            /* Hero Banner, Active Category Card, Primary CTA */

  /* === Border Ladder === */
  --border-subtle: #E2E8EA;              /* Standard Card & Table Row Divider */
  --border-strong: #C2CDD0;              /* Input Borders, Secondary Button Outline */
  --border-active: #0F282F;              /* Selected Card / Radio Border */

  /* === Text Contrast Ladder (Verified vs #FFFFFF & #F5F7F8) === */
  --text-primary: #0F282F;               /* 15.4:1 on #FFFFFF (AAA) */
  --text-secondary: #4B5E63;             /* 6.77:1 on #FFFFFF (AA+) */
  --text-muted: #5D7075;                 /* 5.12:1 on #FFFFFF (AA) */
  --text-inverse: #FFFFFF;               /* 15.4:1 on #0F282F (AAA) */
  --text-on-cyan: #0F282F;               /* 10.7:1 on #02EFF0 (AAA) */

  /* === Semantic Status Tokens (AA Verified Text-on-Tint) === */
  --status-success-text: #0E6B47;        /* PAID / COMPLETED / Available / In Stock */
  --status-success-bg: #E8F8F1;
  --status-success-border: #B4E8D2;

  --status-warning-text: #925305;        /* WAITING_PAYMENT / IN_PROGRESS / Low Quota */
  --status-warning-bg: #FEF5E7;
  --status-warning-border: #FAD9A1;

  --status-danger-text: #B42318;         /* CANCELLED / Sold Out / Need to Re-stock / Error */
  --status-danger-bg: #FEF0EE;
  --status-danger-border: #F8C4BE;

  --status-info-text: #006B70;           /* READY / Rounding Nominal Category / QRIS Tag */
  --status-info-bg: #E6FBFB;
  --status-info-border: #9AF2F3;
}
```

### 2.1 Order & Stock Status Pill Color Map
| Domain State | Background | Text | Border |
| :--- | :--- | :--- | :--- |
| `WAITING_PAYMENT` / `UNPAID` | `--status-warning-bg` | `--status-warning-text` | `--status-warning-border` |
| `PAID` / `COMPLETED` / `In Stock` / `Available` | `--status-success-bg` | `--status-success-text` | `--status-success-border` |
| `IN_PROGRESS` | `--status-info-bg` | `--status-info-text` | `--status-info-border` |
| `READY` | `--color-vivid-cyan` | `--text-on-cyan` (`#0F282F`) | `--color-storm-green` |
| `CANCELLED` / `Sold Out` / `Need to Re-stock` | `--status-danger-bg` | `--status-danger-text` | `--status-danger-border` |

---

## 3. Typography & Hierarchy Scale

### 3.1 Font Families
- **Display / Editorial Brand Headings (`/` Landing, Section Headers):** `'Plus Jakarta Sans', 'Inter', system-ui, sans-serif` (geometric, modern, razor-sharp at bold weights).
- **UI Body & Operational Controls (Menu, Cashier POS, Admin Tables):** `'Inter', system-ui, -apple-system, sans-serif`.
- **Monospace (Receipt Lookup ID `SGC-XXXXXXXX`, Invoice `INV-YYYYMMDD-XXXXXX`, Slip Codes, Cash Change Denominations, Thermal Receipt):** `'JetBrains Mono', ui-monospace, SFMono-Regular, monospace`.

### 3.2 Type Scale & Numeric Alignment Rule
| Token | Role | Size | Weight | Line Height | Letter Spacing |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `--text-display` | Landing Hero H1 | `36px` (mobile `28px`) | `700` | `1.15` | `-0.025em` |
| `--text-h1` | Page Title (`/menu`, `/admin/*`, POS Header) | `24px` (mobile `20px`) | `700` | `1.25` | `-0.02em` |
| `--text-h2` | Section / Drawer / Card Group Header | `18px` | `600` | `1.33` | `-0.015em` |
| `--text-h3` | Product Card Title / Sub-panel Title | `15px` | `600` | `1.35` | `-0.01em` |
| `--text-kpi` | Admin Dashboard KPI Value / Checkout Grand Total | `28px` | `700` | `1.15` | `-0.02em` |
| `--text-body` | Standard Body, Table Cells, Form Inputs | `14px` | `400` / `500` | `1.5` | `0` |
| `--text-sm` | Secondary Meta, Modifiers, Receipt Line Items | `13px` | `400` / `500` | `1.45` | `0` |
| `--text-caption` | Badges, Timestamps, Audit Metadata, Table Headers | `12px` | `500` / `600` | `1.35` | `+0.01em` |

> **Mandatory `tabular-nums` Rule:** Every IDR currency figure (`Rp 69.000`), percentage, stock count, Cash Change Calculator field, denomination count (`1× Rp 20.000`), KPI metric, and WIB timestamp MUST declare `font-variant-numeric: tabular-nums;` so columns and live receipt totals never jitter horizontally during edits or cash entry.

---

## 4. Component Anatomy & Elevation Rules

### 4.1 Corner Radii & Elevation Strategy
- **Radii:** `--radius-sm: 8px` (inputs, table buttons, compact chips), `--radius-md: 12px` (product cards, KPI cards, receipt blocks), `--radius-lg: 16px` (modals, category cards, drawers, POS split containers), `--radius-full: 9999px` (category pills, status badges, circular `+` quick-add buttons).
- **Border-First Elevation:** Default cards use `1px solid var(--border-subtle)` on `--bg-surface` (`#FFFFFF`) with **no heavy drop shadow**. Apply soft shadow ONLY to floating layers:
  - `--shadow-sticky: 0 -4px 16px rgba(15, 40, 47, 0.08)` (Customer sticky Cart Bar)
  - `--shadow-modal: 0 16px 40px rgba(15, 40, 47, 0.16)` (Drawers, Out-of-Stock Prompt, OTP Modal)

### 4.2 Core Interactive Controls
- **Primary Button:** Background `--color-storm-green` (`#0F282F`), text `#FFFFFF`, height `44px` (`48px` mobile touch CTA), radius `--radius-md`, hover `--color-storm-green-800`.
- **Highlight / High-Priority Action Button (e.g., `Verify Payment & Print`, `Order Menu` Hero CTA):** Background `--color-vivid-cyan` (`#02EFF0`), text `--text-on-cyan` (`#0F282F`), `font-weight: 600`, `1px solid #0F282F`, hover `#5AF4F5`.
- **Secondary Button:** Background `#FFFFFF`, text `--text-primary`, `1px solid var(--border-strong)`, hover `--bg-surface-subtle`.
- **Ghost Button:** Transparent background, text `--text-secondary`, hover `--bg-surface-subtle`.
- **Destructive Button:** Background `--status-danger-bg`, text `--status-danger-text`, `1px solid var(--status-danger-border)`, hover solid `#B42318` with `#FFFFFF` text.
- **Circular Quick-Add `+` Button (Customer & Cashier Grids):** `36px × 36px` (`--radius-full`), background `--color-storm-green` (`#0F282F`), icon `#FFFFFF` (active/in-cart count badge uses `--color-vivid-cyan` with `#0F282F` text; `Sold Out` disables with `--bg-surface-subtle` and `--text-muted`).
- **Form Inputs & Selectors:** Height `44px`, background `#FFFFFF`, `1px solid var(--border-strong)`, radius `--radius-sm`, focus border `--color-storm-green` + `3px` `--color-vivid-cyan-200` outer ring.

### 4.3 Domain-Specific Component Anatomy
1. **Customer Sticky Menu Toolbar (`/menu`):**
   - Row 1: Full-width rounded Search input (`44px`, leading search icon, clear `×` button) + Filter trigger button (with active filter count dot).
   - Row 2: Horizontally scrollable Category Pills (`All`, `Coffee`, `Non-Coffee`, `Pastries`, etc.) — active pill uses `--color-storm-green` fill + `#FFFFFF` text; inactive pills use `#FFFFFF` + `1px solid var(--border-subtle)`.
   - Row 3 (collapsible/inline): Quick Filter Chips (`In Stock Only`, `Hot`, `Iced`, Price Sort dropdown).
2. **Customer Product Card (`/menu` 2-col Mobile / 4-col Desktop):**
   - `1:1` fixed aspect-ratio image box (`object-cover`, `--bg-surface-subtle` placeholder preventing CLS), top-left `Sold Out` pill when unavailable, product name (`2-line` clamp), integer IDR price (`Rp 32.000`, `tabular-nums`), bottom-right `36px` circular `+` button.
3. **Customer Product Detail Drawer & Out-of-Stock Prompt Modal:**
   - Bottom sheet on mobile (`max-height: 88vh`, `--radius-lg` top corners) / right drawer (`440px`) on desktop: fixed `16:10` image, title, description, clearly grouped `Required` vs. `Optional` modifier sections (custom `20px` Storm Green radio/checkbox indicators + `+Rp` deltas), `Optional Request` textarea (`140` char counter), quantity stepper, and sticky bottom `Add to Cart — Rp XX.XXX` CTA.
   - **Out-of-Stock Prompt Modal:** Danger header icon, bulleted list of unavailable cart items (`Product Name — Out of Stock`), primary button `Remove Sold-Out Item(s) & Continue`, secondary button `Return to Menu`.
4. **Cashier POS Split-Pane Workspace (`/cashier/orders` — Modeled on `Coffee Shop UI Design Cashier.jpg`):**
   - **Left Pane (`~65%`):**
     - Mode Switcher Tabs: `Live Order Queue` (badges for `Waiting Payment`, `Paid`, `In Progress`, `Ready`, `Completed Today`) vs. `Edit / Walk-In Catalog` (full-width search, horizontal Category Cards showing item count + `Available` / `Need to re-stock` pill where active card uses `--color-storm-green` fill + white text, and `4-col` product grid with circular `+` buttons and item quantity badges).
   - **Right Docked Receipt & Payment Panel (`420px`, Full Height):**
     - Header: Random Slip/Receipt ID in monospace (`SLIP-8K4M` → `SGC-8K4M9P2X`), Status Pill, `+ New Walk-In` trigger.
     - Order Metadata Row: `Customer Name` input + `Table` dropdown (`T01`–`T20` / `COUNTER`).
     - Scrollable `Order List`: `48×48px` thumbnail, product name, `Rp price × qty`, option chips, optional request tag (note icon), inline `+/-` qty & remove controls (locked read-only once `PAID`).
     - Live Receipt Summary Block: `Subtotal`, `Coupon Discount` (with inline warning badge if auto-detached on edit), `Tax 11%`, `Pembulatan (Rounding Nominal)` preview, and bold `Grand Total (IDR)`.
     - Payment Settlement Module (`WAITING_PAYMENT` only):
       - Mandatory Checkbox: `"I have confirmed item availability face-to-face with the customer"`.
       - Payment Method Segmented Control (`QRIS (Exact)` | `Cash`).
       - When `Cash`: **`Dibuletin (Round up to Rp 500)`** explicit `No / Yes` toggle showing exact rounding delta (`+Rp 466` → `Rp 69.000`); **Manual Cash Received (IDR)** numeric input (`tabular-nums`, zero pre-filled auto-confirm); live **Change Due (`Rp 31.000`)** display; and **Rupiah Denomination Change Recommender** pill grid (`1× Rp 20.000`, `1× Rp 10.000`, `1× Rp 1.000`).
       - Sticky Footer CTA: `Verify Payment & Print Receipt` (Vivid Cyan `#02EFF0` + Storm Green text) + `Cancel Unpaid Order` ghost danger link.
5. **Thermal Receipt Print View (`@media print` — `58mm` / `80mm`):**
   - Pure black `#000000` on `#FFFFFF` monochrome layout, monospace font, centered `STARSGLU CAFE` header, dashed dividers, prominent boxed **`CHECK ORDER ID: SGC-8K4M9P2X`** + `/check-order` instruction, `Invoice: INV-YYYYMMDD-XXXXXX`, `Customer Name`, `Table`, itemized rows with options/requests, `Subtotal`, `Discount`, `Tax 11%`, `Pembulatan` (when `> 0`), `TOTAL`, `Cash Paid` & `Change` (or `QRIS PAID`), Cashier name, and WIB timestamp.
6. **Admin Dashboard, Tables & Email-OTP Staff Modal (`/admin/*`):**
   - **KPI Strip:** 4 equal cards (`Total Revenue`, standalone `Rounding Nominal` highlighted with `--gradient-brand-card` or cyan accent strip, `Total Products`, `All-Time Completed Orders`).
   - **Charts:** Storm Green `#0F282F` primary bars/lines, Vivid Cyan `#02EFF0` / `#007A7C` secondary series, subtle `#E2E8EA` dashed gridlines, white floating tooltip with `tabular-nums` IDR breakdown (explicitly listing **`Rounding Nominal`** as its own revenue category).
   - **Data Tables (`/admin/orders`, `/admin/products`, `/admin/sales`, `/admin/staff`):** `--bg-surface-subtle` header (`12px` uppercase muted text), `52px` comfortable row height, subtle hover `#F8FAFB`, inline status pills, sticky filter bar, right-side Audit History slide-over drawer (`480px`) displaying chronological diff cards (`Before → After`, actor username/role, WIB timestamp).
   - **Staff Create + Email-OTP Modal:** Step 1 form (`Email`, `Phone Number`, `Username`, `Role`, `Password` with live complexity checklist [8+ chars, Upper+Lower, Number, Symbol], `Retype Password`); Step 2 `6-digit` OTP segmented input boxes with `10:00` countdown & `60s` resend timer.

---

## 5. Interactive, Motion & Edge States (Maps to `PRD.md` Section 6)

- **Motion Timing:** Fast, crisp operational easing `cubic-bezier(0.2, 0.8, 0.2, 1)`. Button/pill hover `150ms`; drawer/modal enter `220ms`, exit `160ms`. Respect `@media (prefers-reduced-motion: reduce)` by disabling slide/pulse animations.
- **Keyboard Accessibility (`NFR-02`):** Every interactive element MUST show `:focus-visible { outline: 2px solid #0F282F; outline-offset: 2px; box-shadow: 0 0 0 4px #A4FAFA; }`. Drawers/modals trap focus and close on `Escape`.
- **Fixed-Height Skeleton Geometry (Zero CLS `< 0.05`):**
  - Product Card Skeleton: `aspect-square` top shimmer + two `16px` text bars + `36px` circle (matches exact rendered height).
  - KPI Card Skeleton: fixed `104px` height; Chart Skeleton: fixed `300px` height; Table Row Skeleton: fixed `52px` per row (`8` rows).
- **Empty, Validation & Error Presentation:**
  - **Empty States:** Centered minimal line icon (`#8D999D`), clear 1-line title, actionable recovery CTA (`Reset Filters`, `Back to Menu`, `+ Add Product`).
  - **Validation Errors:** `1px solid #B42318` input border + `12px` inline helper text directly beneath the field (never toast-only for form validation).
  - **API & Realtime Banners:** Non-destructive inline alert banners (`--status-danger-bg` / `--status-warning-bg`) with explicit `Retry` button; Cashier POS header shows a live green pulse dot when SSE is connected and switches to an amber `"Reconnecting live queue..."` banner + manual refresh button if disconnected.

---

## 6. Visual Guardrails (Strict V1 Scope Protection)

| Reference Image | **DO ADOPT** (Visual Tokens & Layout Structure) | **DO NOT ADOPT** (Unapproved V2 / Unrelated Widgets — Strictly Forbidden in V1) |
| :--- | :--- | :--- |
| **`Color Palette.jpg`** | Pure White (`#FFFFFF`), Storm Green (`#0F282F`) + neutral ramp, Vivid Cyan (`#02EFF0`) + tint ramp (strictly paired with `#0F282F` text), and Brand Gradient (`#0F282F → #02EFF0`) across **all 3 surfaces**. | Never place white text on Vivid Cyan or use Vivid Cyan text directly on white backgrounds (violates WCAG AA). |
| **`Coffee Shop UI Design Example 2.jpg`** *(Customer App)* | Clean mobile header, horizontal pill category tabs, `2-col` beverage card grid with square thumbnails & circular `+` add buttons, and Product Detail drawer with clean radio/checkbox option selectors. | **REJECT:** User greeting/profile avatar (`Good Afternoon! Jenny`), `2300 Points` loyalty badge, `Pick Up / Delivery` switcher, `Plaza Indonesia / View On Maps` store locator, `Merchandise` tumbler section, `Vouchers` bottom nav tab, strike-through discount tags, `245 Kcal` / `Low Calorie` stamps. |
| **`Coffee Shop UI Design Cashier.jpg`** *(Cashier POS)* | `65% / 35%` split-pane POS workspace, top bar (`Date`, `Total Orders`, bell badge), search bar, category cards with `Available` / `Need to re-stock` pills, `4-col` product grid with `+` add & qty badges, and docked right `Purchase Receipt` panel (`Customer name`, `Table`, `Order list` with modifier/note tags, `Payment Details`). | **REJECT:** Warm green/beige color palette (override with StarsGlu Storm Green/White/Cyan palette), `Dine In / Take Away` toggle (V1 is physical in-cafe only), and sequential `#27362` numbering (use random `SLIP-XXXX` / `SGC-XXXXXXXX`). |
| **`Coffee Shop UI Design Admin Dashboard for Document.jpg`** *(Admin Tables & Queue)* | Clean top summary cards, searchable/sortable data table anatomy, inline semantic status pills, clean row dividers, and right-side detail/audit drawer structure. | **REJECT:** Blue palette (override with Storm Green/Cyan), `Document Compliance` bar, `Expiration` / `Source` columns, and `Storage Usage` circular gauge. |
| **`Coffee Shop UI Design Admin Dashboard for Summary.jpg`** *(Admin Dashboard & Sales)* | `240px` left sidebar navigation, `4-card` KPI row, vertical bar `Sales Revenue` chart with hover tooltip, category breakdown visual, `Recent Activity` (mapped to `Recent Orders`), and `Top Products` table. | **REJECT:** Purple/blue palette (override with Storm Green/Cyan), `Upgrade to Premium` card, `Marketplace Sync`, third-party `Payment Gateways`, `Dark Mode` toggle (V1 is light high-contrast only), and `Promo code "SUMMER20"` campaign feed. |