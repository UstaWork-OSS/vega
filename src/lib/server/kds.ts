import type {
  KdsBoardResponse,
  KdsPageInfo,
  OrderDto,
  OrderItemDto,
  OrderStatus,
  StaffUserDto,
  WaiterCallDto,
} from '@/lib/contract';
import type { PoolClient } from 'pg';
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

const KDS_PAGE_SIZE = 50;
const MAX_ID = 2_147_483_647;

export interface KdsBoardCursors {
  ordersAfter: number | null;
  callsAfter: number | null;
  recentAfter: number | null;
}

function parseCursor(raw: string | null): number | null {
  if (raw === null) return null;
  const id = /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : 0;
  if (id < 1 || id > MAX_ID) {
    throw new KdsServiceError(400, 'A cursor must be a positive integer', 'INVALID_CURSOR');
  }
  return id;
}

export function parseKdsCursors(params: URLSearchParams): KdsBoardCursors {
  return {
    ordersAfter: parseCursor(params.get('ordersAfter')),
    callsAfter: parseCursor(params.get('callsAfter')),
    recentAfter: parseCursor(params.get('recentAfter')),
  };
}

interface KdsPage<Row> {
  rows: Row[];
  info: KdsPageInfo;
}

/**
 * One page of a list by id, which never changes, so a row cannot move between
 * pages. The table, columns and condition are fixed text, never input.
 */
async function readPage<Row extends { id: number }>(
  client: PoolClient,
  list: { table: string; columns: string; where: string; newestFirst: boolean },
  after: number | null,
): Promise<KdsPage<Row>> {
  const [compare, direction] = list.newestFirst ? ['<', 'DESC'] : ['>', 'ASC'];
  const res = await client.query<Row>(
    `SELECT ${list.columns}
     FROM ${list.table}
     WHERE (${list.where}) AND ($1::int IS NULL OR id ${compare} $1::int)
     ORDER BY id ${direction}
     LIMIT $2`,
    [after, KDS_PAGE_SIZE + 1],
  );
  const count = await client.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM ${list.table} WHERE ${list.where}`,
  );
  const rows = res.rows.slice(0, KDS_PAGE_SIZE);
  const hasMore = res.rows.length > KDS_PAGE_SIZE;
  return {
    rows,
    info: { nextCursor: hasMore ? rows[rows.length - 1].id : null, total: count.rows[0].total },
  };
}

const ORDER_COLUMNS = `id, order_number, table_code, table_label_en, table_label_tr,
  status, total_kurus, notes, created_at, updated_at`;
const CALL_COLUMNS = `id, table_code, table_label_en, table_label_tr, kind, status, note,
  created_at, resolved_at`;

export async function getKdsBoard(cursors: KdsBoardCursors): Promise<KdsBoardResponse> {
  const client = await db().connect();
  try {
    // One snapshot for all lists: an order served meanwhile is still in one.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const active = await readPage<OrderRow>(
      client,
      {
        table: 'orders',
        columns: ORDER_COLUMNS,
        where: `status IN ('pending', 'preparing', 'ready')`,
        newestFirst: false,
      },
      cursors.ordersAfter,
    );
    const recent = await readPage<OrderRow>(
      client,
      {
        table: 'orders',
        columns: ORDER_COLUMNS,
        where: `status IN ('served', 'cancelled') AND updated_at >= NOW() - INTERVAL '4 hours'`,
        newestFirst: true,
      },
      cursors.recentAfter,
    );
    const calls = await readPage<WaiterCallRow>(
      client,
      {
        table: 'waiter_calls',
        columns: CALL_COLUMNS,
        where: `status IN ('open', 'acknowledged')`,
        newestFirst: false,
      },
      cursors.callsAfter,
    );
    const itemsRes = await client.query<OrderItemRow>(
      `SELECT id, order_id, menu_item_id, name_en, name_tr, unit_price_kurus,
              quantity, modifiers, line_total_kurus
       FROM order_items
       WHERE order_id = ANY($1::int[])
       ORDER BY id ASC`,
      [[...active.rows, ...recent.rows].map((row) => row.id)],
    );
    await client.query('COMMIT');

    const itemsByOrder = new Map<number, OrderItemDto[]>();
    for (const row of itemsRes.rows) {
      const list = itemsByOrder.get(row.order_id) ?? [];
      list.push(mapOrderItemRow(row));
      itemsByOrder.set(row.order_id, list);
    }
    const toOrder = (row: OrderRow) => mapOrderRow(row, itemsByOrder.get(row.id) ?? []);
    return {
      orders: active.rows.map(toOrder),
      waiterCalls: calls.rows.map(mapWaiterCallRow),
      recentOrders: recent.rows.map(toOrder),
      pages: { orders: active.info, waiterCalls: calls.info, recentOrders: recent.info },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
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
    // Every change of a call's status holds the table's lock, so this is current.
    const current = await client.query<WaiterCallRow>(
      `SELECT ${CALL_COLUMNS} FROM waiter_calls WHERE id = $1`,
      [callId],
    );
    const call = current.rows[0];
    if (!call) {
      await client.query('ROLLBACK');
      return null;
    }
    // Resolved is final. A repeated resolve changes nothing, so it cannot free
    // the table under the next guests.
    if (call.status === 'resolved') {
      await client.query('ROLLBACK');
      if (status === 'acknowledged') {
        throw new KdsServiceError(409, 'This call is already resolved', 'CALL_RESOLVED');
      }
      return mapWaiterCallRow(call);
    }
    const res = await client.query<WaiterCallRow>(
      `UPDATE waiter_calls
       SET status = $1::text,
           resolved_at = CASE WHEN $1::text = 'resolved' THEN NOW() ELSE NULL END
       WHERE id = $2
       RETURNING ${CALL_COLUMNS}`,
      [status, callId],
    );
    const row = res.rows[0];
    if (row.kind === 'bill' && status === 'resolved') {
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
