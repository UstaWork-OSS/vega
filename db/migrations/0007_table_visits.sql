-- A table is taken from its first order until the visit ends, so remember when
-- it was last released and what staff set by hand.
ALTER TABLE restaurant_tables
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS manual_occupancy TEXT;
ALTER TABLE restaurant_tables DROP CONSTRAINT IF EXISTS restaurant_tables_manual_occupancy_check;
ALTER TABLE restaurant_tables
  ADD CONSTRAINT restaurant_tables_manual_occupancy_check
  CHECK (manual_occupancy IN ('occupied', 'bill_requested'));

-- Orders served before this change belong to visits that are over. A table the
-- kitchen still cooks for stays taken from its oldest unfinished order.
UPDATE restaurant_tables t
SET released_at = COALESCE(
  (SELECT MIN(o.created_at) - INTERVAL '1 microsecond'
   FROM orders o
   WHERE o.table_id = t.id AND o.status IN ('pending', 'preparing', 'ready')),
  NOW()
);
