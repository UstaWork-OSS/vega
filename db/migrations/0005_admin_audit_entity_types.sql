-- Extend the audit entity types to cover kitchen order and waiter-call status
-- changes, applied idempotently so it also works on databases where the
-- earlier constraint was already created.
ALTER TABLE admin_audit DROP CONSTRAINT IF EXISTS admin_audit_entity_type_check;
ALTER TABLE admin_audit
  ADD CONSTRAINT admin_audit_entity_type_check
  CHECK (entity_type IN ('category', 'item', 'table', 'order', 'waiter_call'));
