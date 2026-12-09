-- Stage 2.5 V1.4 (Batch 2.5L, Item #2):
-- Daily-resetting 3-digit QRIS unique payment code (001-199) per Asia/Jakarta (WIB) calendar date.
-- Partial unique index prevents collisions on active/settled QR orders for the same WIB day and
-- automatically frees the code if a WAITING_PAYMENT order is cancelled or settled as CASH.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS unique_payment_code_idr INTEGER NOT NULL DEFAULT 0
    CHECK (unique_payment_code_idr >= 0 AND unique_payment_code_idr < 200),
  ADD COLUMN IF NOT EXISTS qris_wib_date DATE NULL;

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS unique_payment_code_idr INTEGER NOT NULL DEFAULT 0
    CHECK (unique_payment_code_idr >= 0 AND unique_payment_code_idr < 200);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_qris_daily_unique_code
  ON orders (qris_wib_date, unique_payment_code_idr)
  WHERE payment_method = 'QR' AND unique_payment_code_idr > 0 AND order_status <> 'CANCELLED';
