CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Domain ENUM types
CREATE TYPE staff_role AS ENUM ('ADMIN', 'CASHIER');
CREATE TYPE staff_status AS ENUM ('PENDING_EMAIL_VERIFICATION', 'ACTIVE', 'DEACTIVATED');
CREATE TYPE option_selection_type AS ENUM ('SINGLE', 'MULTIPLE');
CREATE TYPE coupon_discount_type AS ENUM ('PERCENT', 'FIXED');
CREATE TYPE order_source AS ENUM ('CUSTOMER_QR', 'CASHIER_WALK_IN');
CREATE TYPE order_status AS ENUM (
  'WAITING_PAYMENT',
  'PAID',
  'IN_PROGRESS',
  'READY',
  'COMPLETED',
  'CANCELLED'
);
CREATE TYPE payment_status AS ENUM ('UNPAID', 'PAID');
CREATE TYPE payment_method AS ENUM ('QR', 'CASH');
CREATE TYPE audit_actor_type AS ENUM ('GUEST', 'STAFF', 'SYSTEM');
CREATE TYPE sales_period AS ENUM ('TODAY', 'WEEKLY', 'MONTHLY');

-- 1. staff_users
CREATE TABLE staff_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  phone_number TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role staff_role NOT NULL,
  password_hash TEXT NOT NULL,
  status staff_status NOT NULL DEFAULT 'PENDING_EMAIL_VERIFICATION',
  email_verified_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. cafe_tables
CREATE TABLE cafe_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_code TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. categories
CREATE TABLE categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  display_order INTEGER NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. products
CREATE TABLE products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_idr INTEGER NOT NULL CHECK (price_idr >= 1000),
  image_key TEXT NULL,
  image_url TEXT NULL,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  archived_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. product_option_groups
CREATE TABLE product_option_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  selection_type option_selection_type NOT NULL,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 0 CHECK (display_order >= 0)
);

-- 6. product_options
CREATE TABLE product_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES product_option_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_delta_idr INTEGER NOT NULL DEFAULT 0 CHECK (price_delta_idr >= 0),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INTEGER NOT NULL DEFAULT 0 CHECK (display_order >= 0)
);

-- 7. coupons
CREATE TABLE coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  discount_type coupon_discount_type NOT NULL,
  discount_value INTEGER NOT NULL CHECK (discount_value > 0),
  min_subtotal_idr INTEGER NOT NULL DEFAULT 0 CHECK (min_subtotal_idr >= 0),
  max_discount_idr INTEGER NULL CHECK (max_discount_idr IS NULL OR max_discount_idr > 0),
  max_uses INTEGER NULL CHECK (max_uses IS NULL OR max_uses > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  starts_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_coupons_percent_cap CHECK (discount_type <> 'PERCENT' OR discount_value <= 100),
  CONSTRAINT chk_coupons_window CHECK (expires_at > starts_at)
);

-- 8. orders
CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slip_code TEXT NOT NULL UNIQUE,
  receipt_lookup_code TEXT NULL,
  source order_source NOT NULL,
  table_code TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  order_status order_status NOT NULL DEFAULT 'WAITING_PAYMENT',
  payment_status payment_status NOT NULL DEFAULT 'UNPAID',
  payment_method payment_method NOT NULL,
  coupon_id UUID NULL REFERENCES coupons(id) ON DELETE SET NULL,
  coupon_code_snapshot TEXT NULL,
  subtotal_idr INTEGER NOT NULL CHECK (subtotal_idr >= 0),
  discount_idr INTEGER NOT NULL DEFAULT 0 CHECK (discount_idr >= 0),
  taxable_idr INTEGER NOT NULL CHECK (taxable_idr >= 0),
  tax_idr INTEGER NOT NULL CHECK (tax_idr >= 0),
  pre_rounding_total_idr INTEGER NOT NULL CHECK (pre_rounding_total_idr >= 0),
  rounding_adjustment_idr INTEGER NOT NULL DEFAULT 0 CHECK (rounding_adjustment_idr >= 0),
  final_total_idr INTEGER NOT NULL CHECK (final_total_idr >= 0),
  cancel_reason TEXT NULL,
  idempotency_key UUID NULL UNIQUE,
  guest_session_id TEXT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. order_items
CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  category_name_snapshot TEXT NOT NULL,
  product_name_snapshot TEXT NOT NULL,
  unit_base_price_idr INTEGER NOT NULL CHECK (unit_base_price_idr >= 0),
  options_snapshot_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  unit_total_idr INTEGER NOT NULL CHECK (unit_total_idr >= 0),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  line_subtotal_idr INTEGER NOT NULL CHECK (line_subtotal_idr >= 0),
  optional_request TEXT NULL
);

-- 10. invoices (strictly immutable financial ledger)
CREATE TABLE invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL UNIQUE,
  receipt_lookup_code TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  table_code TEXT NOT NULL,
  payment_method payment_method NOT NULL,
  subtotal_idr INTEGER NOT NULL CHECK (subtotal_idr >= 0),
  discount_idr INTEGER NOT NULL DEFAULT 0 CHECK (discount_idr >= 0),
  net_product_sales_idr INTEGER NOT NULL CHECK (net_product_sales_idr >= 0),
  tax_11_idr INTEGER NOT NULL CHECK (tax_11_idr >= 0),
  rounding_nominal_idr INTEGER NOT NULL DEFAULT 0 CHECK (rounding_nominal_idr >= 0),
  final_total_idr INTEGER NOT NULL CHECK (final_total_idr >= 0),
  cash_received_idr INTEGER NULL CHECK (cash_received_idr IS NULL OR cash_received_idr >= 0),
  cash_change_idr INTEGER NULL CHECK (cash_change_idr IS NULL OR cash_change_idr >= 0),
  payment_reference TEXT NULL,
  cashier_user_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  items_snapshot_json JSONB NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. order_audit_logs
CREATE TABLE order_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  actor_type audit_actor_type NOT NULL,
  actor_user_id UUID NULL REFERENCES staff_users(id) ON DELETE SET NULL,
  actor_role TEXT NULL,
  action TEXT NOT NULL,
  before_snapshot_json JSONB NULL,
  after_snapshot_json JSONB NULL,
  metadata_json JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. product_audit_logs
CREATE TABLE product_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  actor_user_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  before_snapshot_json JSONB NULL,
  after_snapshot_json JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. sales_report_export_logs
CREATE TABLE sales_report_export_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  period sales_period NOT NULL,
  filter_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  invoice_count INTEGER NOT NULL CHECK (invoice_count >= 0),
  total_revenue_idr INTEGER NOT NULL CHECK (total_revenue_idr >= 0),
  total_rounding_nominal_idr INTEGER NOT NULL CHECK (total_rounding_nominal_idr >= 0),
  exported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Key Indexes (Architecture.md §2.3 & PLAN.md Task 8)
CREATE INDEX idx_orders_status_expires
  ON orders (order_status, expires_at)
  WHERE order_status = 'WAITING_PAYMENT';

CREATE INDEX idx_invoices_issued_at
  ON invoices (issued_at DESC);

CREATE UNIQUE INDEX idx_orders_receipt_lookup
  ON orders (receipt_lookup_code)
  WHERE receipt_lookup_code IS NOT NULL;

CREATE INDEX idx_orders_created_at
  ON orders (created_at DESC);

CREATE INDEX idx_order_audit_logs_order_created
  ON order_audit_logs (order_id, created_at);

CREATE INDEX idx_product_audit_logs_product_created
  ON product_audit_logs (product_id, created_at);

CREATE INDEX idx_products_category_active
  ON products (category_id, is_available)
  WHERE archived_at IS NULL;
