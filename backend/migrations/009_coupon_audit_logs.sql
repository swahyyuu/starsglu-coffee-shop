-- Stage 2.5 (Batch 2.5M): Immutable Coupon Deletion & Action Audit Ledger
CREATE TABLE IF NOT EXISTS coupon_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NULL,
  coupon_code TEXT NOT NULL,
  actor_user_id UUID NULL REFERENCES staff_users(id) ON DELETE SET NULL,
  actor_username TEXT NOT NULL,
  actor_full_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupon_audit_logs_created
  ON coupon_audit_logs (created_at DESC);
