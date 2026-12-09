-- Stage 2.5 (Batch 2.5F) Additive Migration:
-- 1. Support CUSTOM period in sales_report_export_logs for date-range exports (Items #6, #14)
-- 2. Preserve audit logs & invoices when deleting staff accounts (ON DELETE SET NULL + username snapshots, Item #4)

ALTER TYPE sales_period ADD VALUE IF NOT EXISTS 'CUSTOM';

-- Preserve staff_audit_logs after staff deletion (target_username & actor_username already stored inline)
ALTER TABLE staff_audit_logs
  ALTER COLUMN staff_id DROP NOT NULL;

ALTER TABLE staff_audit_logs
  DROP CONSTRAINT IF EXISTS staff_audit_logs_staff_id_fkey;

ALTER TABLE staff_audit_logs
  ADD CONSTRAINT staff_audit_logs_staff_id_fkey
  FOREIGN KEY (staff_id) REFERENCES staff_users(id) ON DELETE SET NULL;

-- Preserve order_audit_logs username snapshot on staff deletion
ALTER TABLE order_audit_logs
  ADD COLUMN IF NOT EXISTS actor_username_snapshot TEXT NULL;

-- Preserve invoices cashier_user_id + username snapshot on staff deletion
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS cashier_username_snapshot TEXT NULL;

ALTER TABLE invoices
  ALTER COLUMN cashier_user_id DROP NOT NULL;

ALTER TABLE invoices
  DROP CONSTRAINT IF EXISTS invoices_cashier_user_id_fkey;

ALTER TABLE invoices
  ADD CONSTRAINT invoices_cashier_user_id_fkey
  FOREIGN KEY (cashier_user_id) REFERENCES staff_users(id) ON DELETE SET NULL;

-- Preserve product_audit_logs actor_user_id + username snapshot on staff deletion
ALTER TABLE product_audit_logs
  ADD COLUMN IF NOT EXISTS actor_username_snapshot TEXT NULL;

ALTER TABLE product_audit_logs
  ALTER COLUMN actor_user_id DROP NOT NULL;

ALTER TABLE product_audit_logs
  DROP CONSTRAINT IF EXISTS product_audit_logs_actor_user_id_fkey;

ALTER TABLE product_audit_logs
  ADD CONSTRAINT product_audit_logs_actor_user_id_fkey
  FOREIGN KEY (actor_user_id) REFERENCES staff_users(id) ON DELETE SET NULL;

-- Preserve sales_report_export_logs actor_user_id + username snapshot on staff deletion
ALTER TABLE sales_report_export_logs
  ADD COLUMN IF NOT EXISTS actor_username_snapshot TEXT NULL;

ALTER TABLE sales_report_export_logs
  ALTER COLUMN actor_user_id DROP NOT NULL;

ALTER TABLE sales_report_export_logs
  DROP CONSTRAINT IF EXISTS sales_report_export_logs_actor_user_id_fkey;

ALTER TABLE sales_report_export_logs
  ADD CONSTRAINT sales_report_export_logs_actor_user_id_fkey
  FOREIGN KEY (actor_user_id) REFERENCES staff_users(id) ON DELETE SET NULL;
