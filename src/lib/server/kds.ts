import type {
  KdsBoardResponse,
  OrderDto,
  OrderItemDto,
  OrderStatus,
  StaffUserDto,
  WaiterCallDto,
  WaiterCallStatus,
} from '@/lib/contract';
import { db } from '@/lib/db';
import { recordStaffAudit } from './audit';
import { hasStaffRoleInTx, type TxClient } from './auth';
import {
  fetchOrderWithItems,
  mapOrderItemRow,
  mapOrderRow,
  mapWaiterCallRow,
  type OrderItemRow,
  type OrderRow,
  type WaiterCallRow,
} from './orders';
import { endVisitAfterBillInTx, lockTableInTx } from './table-status';

export class KdsServiceError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requireKitchenOrAdminInTx(
  client: TxClient,
  actor: StaffUserDto,
): Promise<void> {
  if (!(await hasStaffRoleInTx(client, actor.id, ['admin', 'kitchen']))) {
    throw new KdsServiceError(403, 'Forbidden: staff role required', 'FORBIDDEN');
  }
}

const VALID_ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'preparing',
  'ready',
  'served',
  'cancelled',
];

export function isValidOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && (VALID_ORDER_STATUSES as readonly string[]).includes(value);
}

export async function getKdsBoard(): Promise<KdsBoardResponse> {
  const pool = db();

  const orderRes = await pool.query<OrderRow>(
    `SELECT id, order_number, table_code, table_label_en, table_label_tr,
            status, total_kurus, notes, created_at, updated_at
     FROM orders
     WHERE status IN ('pending', 'preparing', 'ready')
        OR updated_at >= NOW() - INTERVAL '4 hours'
     ORDER BY created_at ASC
     LIMIT 200`,
  );

  const orderIds = orderRes.rows.map((r) => r.id);
  const itemsByOrder = new Map<number, OrderItemDto[]>();

  if (orderIds.length > 0) {
    const itemsRes = await pool.query<OrderItemRow>(
      `SELECT id, order_id, menu_item_id, name_en, name_tr, unit_price_kurus,
              quantity, modifiers, line_total_kurus
       FROM order_items
       WHERE order_id = ANY($1::int[])
       ORDER BY id ASC`,
      [orderIds],
    );
    for (const row of itemsRes.rows) {
      const list = itemsByOrder.get(row.order_id) ?? [];
      list.push(mapOrderItemRow(row));
      itemsByOrder.set(row.order_id, list);
    }
  }

  const orders: OrderDto[] = orderRes.rows.map((row) =>
    mapOrderRow(row, itemsByOrder.get(row.id) ?? []),
  );

  const callsRes = await pool.query<WaiterCallRow>(
    `SELECT id, table_code, table_label_en, table_label_tr, kind, status, note, created_at, resolved_at
     FROM waiter_calls
     WHERE status IN ('open', 'acknowledged')
        OR created_at >= NOW() - INTERVAL '2 hours'
     ORDER BY created_at DESC
     LIMIT 100`,
  );

  return {
    orders,
    waiterCalls: callsRes.rows.map(mapWaiterCallRow),
  };
}

export async function updateOrderStatus(
  orderId: number,
  status: OrderStatus,
  actor: StaffUserDto,
): Promise<OrderDto | null> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireKitchenOrAdminInTx(client, actor);
    const res = await client.query<{ id: number; order_number: string; table_code: string }>(
      `UPDATE orders
       SET status = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, order_number, table_code`,
      [status, orderId],
    );
    const updated = res.rows[0];
    if (!updated) {
      await client.query('ROLLBACK');
      return null;
    }
    await recordStaffAudit(client, actor, 'update', 'order', updated.id, updated.order_number, {
      status,
      tableCode: updated.table_code,
    });
    await client.query('COMMIT');
    return fetchOrderWithItems(orderId);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function resolveWaiterCall(
  callId: number,
  status: 'acknowledged' | 'resolved',
  actor: StaffUserDto,
): Promise<WaiterCallDto | null> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireKitchenOrAdminInTx(client, actor);
    const found = await client.query<{ table_id: number }>(
      `SELECT table_id FROM waiter_calls WHERE id = $1`,
      [callId],
    );
    const tableId = found.rows[0]?.table_id;
    if (tableId === undefined) {
      await client.query('ROLLBACK');
      return null;
    }
    await lockTableInTx(client, tableId);
    const previous = await client.query<{ status: WaiterCallStatus }>(
      `SELECT status FROM waiter_calls WHERE id = $1`,
      [callId],
    );
    const res = await client.query<WaiterCallRow>(
      `UPDATE waiter_calls
       SET status = $1::text,
           resolved_at = CASE WHEN $1::text = 'resolved' THEN NOW() ELSE resolved_at END
       WHERE id = $2
       RETURNING id, table_code, table_label_en, table_label_tr, kind, status, note, created_at, resolved_at`,
      [status, callId],
    );
    const row = res.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return null;
    }
    // Only the first resolve ends the visit: a repeated request must not free
    // the table under the next guests.
    if (row.kind === 'bill' && status === 'resolved' && previous.rows[0]?.status !== 'resolved') {
      await endVisitAfterBillInTx(client, tableId);
    }
    await recordStaffAudit(client, actor, 'update', 'waiter_call', row.id, `${row.table_code} ${row.kind}`, {
      status: row.status,
    });
    await client.query('COMMIT');
    return mapWaiterCallRow(row);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
