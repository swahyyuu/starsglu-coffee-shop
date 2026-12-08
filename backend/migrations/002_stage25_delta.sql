-- Stage 2.5 (V1.1) Additive Delta Migration (Batch 2.5A)
-- 100% idempotent; leaves existing Stage 2 pricing math intact until Batch 2.5B.

-- 1. Extend staff_role enum with DEVELOPER (3-tier RBAC)
ALTER TYPE staff_role ADD VALUE IF NOT EXISTS 'DEVELOPER';

-- 2. Singleton store_settings table (Service Charge default Rp 2.000)
CREATE TABLE IF NOT EXISTS store_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  service_charge_idr INTEGER NOT NULL DEFAULT 2000 CHECK (service_charge_idr >= 0),
  updated_by UUID NULL REFERENCES staff_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO store_settings (id, service_charge_idr)
VALUES (1, 2000)
ON CONFLICT (id) DO NOTHING;

-- 3. Additive service_charge_idr columns on orders & invoices
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS service_charge_idr INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_idr >= 0);

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS service_charge_idr INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_idr >= 0);

-- 4. Walk-in TAKE_AWAY destination (non-guest-selectable, excluded from /api/v1/menu tables)
INSERT INTO cafe_tables (id, table_code, is_active)
VALUES ('77777777-7777-4777-8777-000000000098', 'TAKE_AWAY', TRUE)
ON CONFLICT (table_code) DO NOTHING;

-- 5. Coupon T&C metadata columns (for Batch 2.5B structured min-qty rules)
ALTER TABLE coupons
  ADD COLUMN IF NOT EXISTS terms_description TEXT NULL;

ALTER TABLE coupons
  ADD COLUMN IF NOT EXISTS conditions_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 6. Allow both 8-char SGC-XXXXXXXX and upcoming 6-char SGC-XXXXXX order lookup codes
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_receipt_lookup_code_format'
  ) THEN
    ALTER TABLE orders
      ADD CONSTRAINT chk_orders_receipt_lookup_code_format
      CHECK (
        receipt_lookup_code IS NULL
        OR receipt_lookup_code ~ '^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}([23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{2})?$'
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_invoices_receipt_lookup_code_format'
  ) THEN
    ALTER TABLE invoices
      ADD CONSTRAINT chk_invoices_receipt_lookup_code_format
      CHECK (
        receipt_lookup_code ~ '^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}([23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{2})?$'
      );
  END IF;
END $$;
