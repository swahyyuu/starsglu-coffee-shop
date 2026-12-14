-- Stage 2.6 Batch 3 (L-02): Store SHA-256 hash of canonicalized order creation payload
-- alongside idempotency_key so replays with altered payloads fail with 409 IDEMPOTENCY_KEY_REUSED.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS idempotency_payload_hash TEXT NULL;
