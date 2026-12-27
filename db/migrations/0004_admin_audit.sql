-- Audit trail for destructive admin actions: records who deleted or changed
-- what, with an explicit timestamp.
CREATE TABLE IF NOT EXISTS admin_audit (
  id SERIAL PRIMARY KEY,
  staff_user_id INTEGER REFERENCES staff_users(id) ON DELETE SET NULL,
  staff_email TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('category', 'item', 'table', 'order', 'waiter_call')),
  entity_id INTEGER NOT NULL,
  entity_label TEXT NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_entity ON admin_audit(entity_type, entity_id);
