-- Store a digest of the normalized order payload so an idempotency key can only
-- return an existing order for the same table and identical order content.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS idempotency_digest TEXT NOT NULL DEFAULT '';
