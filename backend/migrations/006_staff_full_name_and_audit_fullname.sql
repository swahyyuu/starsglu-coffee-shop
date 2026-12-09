-- Stage 2.5 V1.2 (Batch 2.5I, Items #11 & #12):
-- 1. Enforce staff_users.full_name VARCHAR(120) NOT NULL without default (clean backfill)
-- 2. Add immutable actor_full_name VARCHAR(120) NOT NULL DEFAULT '' snapshots to
--    order_audit_logs, sales_report_export_logs, and staff_audit_logs

ALTER TABLE staff_users
  ADD COLUMN IF NOT EXISTS full_name VARCHAR(120) NOT NULL DEFAULT '';

UPDATE staff_users
SET full_name = COALESCE(NULLIF(BTRIM(full_name), ''), username)
WHERE BTRIM(full_name) = '';

ALTER TABLE staff_users
  ALTER COLUMN full_name TYPE VARCHAR(120),
  ALTER COLUMN full_name SET NOT NULL,
  ALTER COLUMN full_name DROP DEFAULT;

ALTER TABLE order_audit_logs
  ADD COLUMN IF NOT EXISTS actor_full_name VARCHAR(120) NOT NULL DEFAULT '';

UPDATE order_audit_logs l
SET actor_full_name = CASE
  WHEN l.actor_type = 'SYSTEM' THEN 'System Worker'
  WHEN l.actor_type = 'GUEST' THEN 'Guest Customer'
  ELSE COALESCE(
    NULLIF(BTRIM(su.full_name), ''),
    NULLIF(BTRIM(l.actor_username_snapshot), ''),
    'Staff'
  )
END
FROM staff_users su
WHERE su.id = l.actor_user_id AND BTRIM(l.actor_full_name) = '';

UPDATE order_audit_logs
SET actor_full_name = CASE
  WHEN actor_type = 'SYSTEM' THEN 'System Worker'
  WHEN actor_type = 'GUEST' THEN 'Guest Customer'
  ELSE COALESCE(NULLIF(BTRIM(actor_username_snapshot), ''), 'Staff')
END
WHERE BTRIM(actor_full_name) = '';

ALTER TABLE sales_report_export_logs
  ADD COLUMN IF NOT EXISTS actor_full_name VARCHAR(120) NOT NULL DEFAULT '';

UPDATE sales_report_export_logs l
SET actor_full_name = COALESCE(
  NULLIF(BTRIM(su.full_name), ''),
  NULLIF(BTRIM(l.actor_username_snapshot), ''),
  'Staff'
)
FROM staff_users su
WHERE su.id = l.actor_user_id AND BTRIM(l.actor_full_name) = '';

UPDATE sales_report_export_logs
SET actor_full_name = COALESCE(NULLIF(BTRIM(actor_username_snapshot), ''), 'Staff')
WHERE BTRIM(actor_full_name) = '';

ALTER TABLE staff_audit_logs
  ADD COLUMN IF NOT EXISTS actor_full_name VARCHAR(120) NOT NULL DEFAULT '';

UPDATE staff_audit_logs l
SET actor_full_name = COALESCE(
  NULLIF(BTRIM(su.full_name), ''),
  NULLIF(BTRIM(l.actor_username), ''),
  'Staff'
)
FROM staff_users su
WHERE su.id = l.actor_user_id AND BTRIM(l.actor_full_name) = '';

UPDATE staff_audit_logs
SET actor_full_name = COALESCE(NULLIF(BTRIM(actor_username), ''), 'Staff')
WHERE BTRIM(actor_full_name) = '';
