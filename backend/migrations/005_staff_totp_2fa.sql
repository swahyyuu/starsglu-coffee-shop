-- Stage 2.5 (Batch 2.5G, Item #1): Free RFC 6238 Google Authenticator TOTP 2FA
-- Extends staff_users with TOTP secret, enrollment status/timestamp, and hashed single-use backup codes.
-- staff_audit_logs.action is TEXT NOT NULL and supports TOTP_ENROLLED, TOTP_VERIFIED,
-- TOTP_BACKUP_USED, and TOTP_RESET_BY_ADMIN without enum alteration.

ALTER TABLE staff_users
  ADD COLUMN IF NOT EXISTS totp_secret TEXT NULL,
  ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS totp_enrolled_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS totp_backup_codes_hash JSONB NOT NULL DEFAULT '[]'::jsonb;
