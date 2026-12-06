---
description: Enforces StarsGlu Cafe design tokens, WCAG 2.1 AA contrast, layout guardrails, and Playwright testing on frontend code.
globs: ["frontend/**/*.ts", "frontend/**/*.tsx", "frontend/**/*.css"]
---

# Frontend UI & Accessibility Rules (StarsGlu Cafe)

## 1. Design Token & Color Contrast Enforcement (`@docs/DESIGN.md`)
- Import and use CSS custom properties from `frontend/src/styles/tokens.css`. Never hardcode random hex colors.
- **Vivid Cyan (`#02EFF0`) Contrast Rule:**
  - **NEVER** place `#FFFFFF` text on `#02EFF0`.
  - **ALWAYS** pair `#02EFF0` backgrounds with Storm Green (`#0F282F`) text/icons (`10.7:1` AAA).
  - For cyan-tinted links/labels on white backgrounds, use `--color-accent-text: #007A7C` (`5.05:1` AA).
- **Mandatory `tabular-nums`:** Apply `font-variant-numeric: tabular-nums;` to all IDR amounts, quantities, Cash Change Calculator inputs/outputs, denomination chips, KPI numbers, and WIB timestamps.

## 2. Surface-Specific Guardrails
- **Customer App (`/`, `/menu`, `/checkout`, `/check-order`):**
  - Keep Search, Category pills, and Filters (`In Stock Only`, `Hot`/`Iced`, Price Sort) sticky and always accessible on `/menu`.
  - Persist cart, table code, customer name, and coupon in `localStorage` with a `2-hour` sliding TTL.
  - On `Proceed to Payment`, call `POST /api/v1/cart/validate-stock` and show `OutOfStockPromptModal` on `409 ITEM_SOLD_OUT` without clearing valid items.
  - **NEVER build** rejected V2 widgets: user profiles/avatars, loyalty points, delivery/takeaway toggles, maps, merchandise, or calorie badges.
- **Cashier POS (`/cashier/orders`):**
  - Implement the `65% / 35%` split-pane layout using StarsGlu Storm Green/White/Cyan tokens (never the reference screenshot's beige/green palette or `Dine In / Take Away` toggle).
  - Manual cash input (`cash_received_idr`) must NEVER be pre-filled for auto-confirm; render exact change + deterministic Indonesian Rupiah denomination recommendations (`100k` down to `100`).
  - Provide a clean monochrome `@media print` thermal receipt (`58mm/80mm`) highlighting `SGC-XXXXXXXX`.
- **Admin Back-Office (`/admin/*`):**
  - Render `Rounding Nominal` both as a standalone KPI and as its own category row in revenue breakdowns.
  - Staff creation modal must enforce live password complexity (8+ chars, upper+lower, digit, symbol), `retype_password` match, and Step 2 6-digit Email OTP verification.

## 3. Performance, Accessibility & Testing
- **Zero CLS (`< 0.05`):** Use `aspect-square` image containers and fixed-height skeletons (`104px` KPI, `300px` chart, `52px` table rows).
- **Keyboard & Focus:** Every interactive control requires `:focus-visible` outline; modals/drawers must trap focus and close on `Escape`.
- **Playwright POMs:** Map tests 1:1 to `PRD.md §4` journeys with `@mock` (Stage 1) and `@live` (Stage 2/3) tags, plus `axe-core` WCAG 2.1 AA checks.