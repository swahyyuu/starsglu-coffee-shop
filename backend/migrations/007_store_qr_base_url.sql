-- Stage 2.5 V1.3 (Batch 2.5J, Items #12 & #13):
-- 1. Add editable qr_base_url to store_settings (NULL falls back to PUBLIC_APP_URL / request origin + /menu)
-- 2. Add optional display label to cafe_tables for Admin Table search and editing

ALTER TABLE store_settings
  ADD COLUMN IF NOT EXISTS qr_base_url TEXT NULL;

ALTER TABLE cafe_tables
  ADD COLUMN IF NOT EXISTS label TEXT NULL;
