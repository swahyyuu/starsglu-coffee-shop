-- Stage 2.5 (Batch 2.5D): Immutable Staff Security & Email-OTP Audit Ledger
CREATE TABLE IF NOT EXISTS staff_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  target_username TEXT NOT NULL,
  actor_user_id UUID NULL REFERENCES staff_users(id) ON DELETE SET NULL,
  actor_username TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_audit_logs_created
  ON staff_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_staff_audit_logs_staff
  ON staff_audit_logs (staff_id, created_at DESC);
