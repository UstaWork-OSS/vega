import type { TableOccupancy } from '@/lib/contract';
import type { TxClient } from './auth';
import { endVisitInTx } from './visits';

const TABLE_OCCUPANCIES: readonly TableOccupancy[] = ['available', 'occupied', 'bill_requested'];

export function isTableOccupancy(value: unknown): value is TableOccupancy {
  return typeof value === 'string' && (TABLE_OCCUPANCIES as readonly string[]).includes(value);
}

// Orders "o" of the current visit at a table aliased "t".
const VISIT_ORDERS_SQL = `SELECT 1 FROM orders o
    WHERE o.table_id = t.id AND (t.released_at IS NULL OR o.created_at > t.released_at)`;

/**
 * The status of a table aliased "t". An unresolved bill call wins, then what
 * staff set by hand, then any order of the current visit, served ones included.
 * A fixed fragment, never built from input.
 */
export const TABLE_OCCUPANCY_SQL = `(CASE
  WHEN EXISTS (
    SELECT 1 FROM waiter_calls w
    WHERE w.table_id = t.id AND w.kind = 'bill' AND w.status IN ('open', 'acknowledged')
  ) THEN 'bill_requested'
  WHEN t.manual_occupancy IS NOT NULL THEN t.manual_occupancy
  WHEN EXISTS (
    ${VISIT_ORDERS_SQL} AND o.status <> 'cancelled'
  ) THEN 'occupied'
  ELSE 'available'
END)`;

/**
 * Locks a table so its status changes one at a time. New orders hold a share
 * lock on it, so an order is either seen by a release or placed after it.
 * Always taken before any lock on the table's calls.
 */
export async function lockTableInTx(client: TxClient, tableId: number): Promise<boolean> {
  const res = await client.query(
    `SELECT id FROM restaurant_tables WHERE id = $1 FOR NO KEY UPDATE`,
    [tableId],
  );
  return res.rows.length > 0;
}

async function resolveBillCallsInTx(client: TxClient, tableId: number): Promise<void> {
  await client.query(
    `UPDATE waiter_calls
     SET status = 'resolved', resolved_at = NOW()
     WHERE table_id = $1 AND kind = 'bill' AND status IN ('open', 'acknowledged')`,
    [tableId],
  );
}

/**
 * Frees the table: its visit ends with every code and grant, and a second bill
 * call of the same party cannot end the visit of the next one.
 */
async function releaseTableInTx(client: TxClient, tableId: number): Promise<void> {
  await resolveBillCallsInTx(client, tableId);
  await client.query(
    `UPDATE restaurant_tables
     SET manual_occupancy = NULL, released_at = clock_timestamp()
     WHERE id = $1`,
    [tableId],
  );
  await endVisitInTx(client, tableId);
}

/**
 * Ends the visit once the bill is settled. While the kitchen still has an
 * order of this visit the guests are still there, so the visit goes on and the
 * table stays taken. The caller holds the lock of lockTableInTx.
 */
export async function endVisitAfterBillInTx(client: TxClient, tableId: number): Promise<void> {
  const kept = await client.query(
    `UPDATE restaurant_tables AS t
     SET manual_occupancy = 'occupied'
     WHERE t.id = $1 AND EXISTS (
       ${VISIT_ORDERS_SQL} AND o.status IN ('pending', 'preparing', 'ready')
     )
     RETURNING t.id`,
    [tableId],
  );
  if (kept.rows.length === 0) await releaseTableInTx(client, tableId);
}

/**
 * Applies the status an admin chose. 'available' always releases the table, so
 * no grant outlives it. Otherwise choosing the status the table already has
 * changes nothing. A bill call that contradicts the choice is resolved, since
 * it would otherwise win. The caller holds the lock of lockTableInTx.
 */
export async function setTableOccupancyInTx(
  client: TxClient,
  tableId: number,
  occupancy: TableOccupancy,
): Promise<void> {
  if (occupancy === 'available') {
    await releaseTableInTx(client, tableId);
    return;
  }
  const current = await client.query(
    `SELECT ${TABLE_OCCUPANCY_SQL} AS occupancy FROM restaurant_tables t WHERE t.id = $1`,
    [tableId],
  );
  if (current.rows[0]?.occupancy === occupancy) return;

  if (occupancy === 'occupied') await resolveBillCallsInTx(client, tableId);
  await client.query(`UPDATE restaurant_tables SET manual_occupancy = $2 WHERE id = $1`, [
    tableId,
    occupancy,
  ]);
}
