import type { StaffUserDto } from '@/lib/contract';
import type { TxClient } from './auth';

export type AuditAction = 'create' | 'update' | 'delete';

export type AuditEntityType = 'category' | 'item' | 'table' | 'order' | 'waiter_call' | 'staff';

/**
 * Records who changed what and when inside the same transaction as the change,
 * so an audited write can never commit without its actor and timestamp.
 */
export async function recordStaffAudit(
  client: TxClient,
  actor: StaffUserDto,
  action: AuditAction,
  entityType: AuditEntityType,
  entityId: number,
  entityLabel: string,
  details: Record<string, unknown> = {},
): Promise<void> {
  await client.query(
    `INSERT INTO admin_audit (
       staff_user_id, staff_email, action, entity_type, entity_id, entity_label, details
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      actor.id,
      actor.email,
      action,
      entityType,
      entityId,
      entityLabel.slice(0, 200),
      JSON.stringify(details),
    ],
  );
}
