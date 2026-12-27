-- The zone a table stands in, so staff can filter the floor.
ALTER TABLE restaurant_tables
  ADD COLUMN IF NOT EXISTS zone TEXT NOT NULL DEFAULT 'main_hall';
ALTER TABLE restaurant_tables DROP CONSTRAINT IF EXISTS restaurant_tables_zone_check;
ALTER TABLE restaurant_tables
  ADD CONSTRAINT restaurant_tables_zone_check CHECK (zone IN ('main_hall', 'garden'));

-- Table status is derived from the calls that are not resolved yet.
CREATE INDEX IF NOT EXISTS idx_waiter_calls_table_unresolved
  ON waiter_calls(table_id, kind) WHERE status IN ('open', 'acknowledged');

-- Creating a staff account is audited like every other admin change.
ALTER TABLE admin_audit DROP CONSTRAINT IF EXISTS admin_audit_entity_type_check;
ALTER TABLE admin_audit
  ADD CONSTRAINT admin_audit_entity_type_check
  CHECK (entity_type IN ('category', 'item', 'table', 'order', 'waiter_call', 'staff'));
