import type {
  CreateOrderRequest,
  CreateWaiterCallRequest,
  OrderDto,
  OrderItemDto,
  OrderStatus,
  WaiterCallDto,
  WaiterCallKind,
  WaiterCallStatus,
} from '@/lib/contract';
import { db } from '@/lib/db';
import {
  computeOrderDigest,
  IdempotencyValidationError,
  normalizeIdempotencyKey,
  normalizeOrderItems,
} from './idempotency';
import { createOrderToken } from './order-token';
import {
  calculateOrderTotals,
  PricingValidationError,
  type PricedMenuItem,
  type PricedModifier,
} from './pricing';

export class OrderServiceError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface OrderRow {
  id: number;
  order_number: string;
  table_code: string;
  table_label_en: string;
  table_label_tr: string;
  status: OrderStatus;
  total_kurus: number;
  notes: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface OrderItemRow {
  id: number;
  order_id: number;
  menu_item_id: number;
  name_en: string;
  name_tr: string;
  unit_price_kurus: number;
  quantity: number;
  modifiers: OrderItemDto['modifiers'];
  line_total_kurus: number;
}

export interface WaiterCallRow {
  id: number;
  table_code: string;
  table_label_en: string;
  table_label_tr: string;
  kind: WaiterCallKind;
  status: WaiterCallStatus;
  note: string;
  created_at: Date | string;
  resolved_at: Date | string | null;
}

export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapOrderRow(row: OrderRow, items: OrderItemDto[]): OrderDto {
  return {
    id: row.id,
    orderNumber: row.order_number,
    tableCode: row.table_code,
    tableLabelEn: row.table_label_en,
    tableLabelTr: row.table_label_tr,
    status: row.status,
    totalKurus: row.total_kurus,
    notes: row.notes,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    items,
  };
}

export function mapOrderItemRow(row: OrderItemRow): OrderItemDto {
  return {
    id: row.id,
    menuItemId: row.menu_item_id,
    nameEn: row.name_en,
    nameTr: row.name_tr,
    unitPriceKurus: row.unit_price_kurus,
    quantity: row.quantity,
    modifiers: Array.isArray(row.modifiers) ? row.modifiers : [],
    lineTotalKurus: row.line_total_kurus,
  };
}

export function mapWaiterCallRow(row: WaiterCallRow): WaiterCallDto {
  return {
    id: row.id,
    tableCode: row.table_code,
    tableLabelEn: row.table_label_en,
    tableLabelTr: row.table_label_tr,
    kind: row.kind,
    status: row.status,
    note: row.note,
    createdAt: toIso(row.created_at),
    resolvedAt: row.resolved_at ? toIso(row.resolved_at) : null,
  };
}

export async function fetchOrderWithItems(orderId: number): Promise<OrderDto | null> {
  const pool = db();
  const orderRes = await pool.query<OrderRow>(
    `SELECT id, order_number, table_code, table_label_en, table_label_tr,
            status, total_kurus, notes, created_at, updated_at
     FROM orders
     WHERE id = $1
     LIMIT 1`,
    [orderId],
  );
  const orderRow = orderRes.rows[0];
  if (!orderRow) return null;

  const itemsRes = await pool.query<OrderItemRow>(
    `SELECT id, order_id, menu_item_id, name_en, name_tr, unit_price_kurus,
            quantity, modifiers, line_total_kurus
     FROM order_items
     WHERE order_id = $1
     ORDER BY id ASC`,
    [orderId],
  );

  return mapOrderRow(orderRow, itemsRes.rows.map(mapOrderItemRow));
}

type StoredOrderRow = OrderRow & { idempotency_digest: string };

function isPgUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
}

async function fetchExistingOrderByKey(
  key: string,
  tableCode: string,
  digest: string,
): Promise<{ order: OrderDto; trackingToken: string } | null> {
  const pool = db();
  const res = await pool.query<StoredOrderRow>(
    `SELECT id, order_number, table_code, table_label_en, table_label_tr,
            status, total_kurus, notes, created_at, updated_at, idempotency_digest
     FROM orders
     WHERE idempotency_key = $1
     LIMIT 1`,
    [key],
  );
  const row = res.rows[0];
  if (!row) return null;
  if (row.table_code !== tableCode || row.idempotency_digest !== digest) {
    throw new OrderServiceError(
      409,
      'Idempotency key was already used with different order details',
      'IDEMPOTENCY_CONFLICT',
    );
  }
  const itemsRes = await pool.query<OrderItemRow>(
    `SELECT id, order_id, menu_item_id, name_en, name_tr, unit_price_kurus,
            quantity, modifiers, line_total_kurus
     FROM order_items
     WHERE order_id = $1
     ORDER BY id ASC`,
    [row.id],
  );
  return {
    order: mapOrderRow(row, itemsRes.rows.map(mapOrderItemRow)),
    trackingToken: createOrderToken(row.id),
  };
}

export async function createOrder(
  input: CreateOrderRequest,
): Promise<{ order: OrderDto; trackingToken: string }> {
  const tableCode = typeof input.tableCode === 'string' ? input.tableCode.trim().toUpperCase() : '';
  const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, 500) : '';

  if (!tableCode || tableCode.length > 32) {
    throw new OrderServiceError(400, 'Valid tableCode is required', 'INVALID_TABLE_CODE');
  }
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) {
    throw new OrderServiceError(
      400,
      'A valid unguessable idempotencyKey (16-128 chars) is required',
      'INVALID_IDEMPOTENCY_KEY',
    );
  }
  let rawItems: CreateOrderRequest['items'];
  try {
    rawItems = normalizeOrderItems(input.items);
  } catch (err) {
    if (err instanceof IdempotencyValidationError) {
      throw new OrderServiceError(400, err.message, err.code);
    }
    throw err;
  }
  const payloadDigest = computeOrderDigest(tableCode, notes, rawItems);

  const client = await db().connect();
  try {
    await client.query('BEGIN');

    // Idempotency check: same key must match the same table and normalized payload
    const existingRes = await client.query<StoredOrderRow>(
      `SELECT id, order_number, table_code, table_label_en, table_label_tr,
              status, total_kurus, notes, created_at, updated_at, idempotency_digest
       FROM orders
       WHERE idempotency_key = $1
       LIMIT 1`,
      [idempotencyKey],
    );
    if (existingRes.rows[0]) {
      const existingOrder = existingRes.rows[0];
      if (existingOrder.table_code !== tableCode || existingOrder.idempotency_digest !== payloadDigest) {
        await client.query('ROLLBACK');
        throw new OrderServiceError(
          409,
          'Idempotency key was already used with different order details',
          'IDEMPOTENCY_CONFLICT',
        );
      }
      const existingItemsRes = await client.query<OrderItemRow>(
        `SELECT id, order_id, menu_item_id, name_en, name_tr, unit_price_kurus,
                quantity, modifiers, line_total_kurus
         FROM order_items
         WHERE order_id = $1
         ORDER BY id ASC`,
        [existingOrder.id],
      );
      await client.query('COMMIT');
      return {
        order: mapOrderRow(existingOrder, existingItemsRes.rows.map(mapOrderItemRow)),
        trackingToken: createOrderToken(existingOrder.id),
      };
    }

    // The share lock and the order's own clock time place it clearly before or
    // after a release of the table that happens at the same moment.
    const tableRes = await client.query<{
      id: number;
      code: string;
      label_en: string;
      label_tr: string;
    }>(
      `SELECT id, code, label_en, label_tr
       FROM restaurant_tables
       WHERE UPPER(code) = UPPER($1) AND active = TRUE
       LIMIT 1
       FOR SHARE`,
      [tableCode],
    );
    const table = tableRes.rows[0];
    if (!table) {
      throw new OrderServiceError(404, 'Table not found or inactive', 'TABLE_NOT_FOUND');
    }

    const itemIds = Array.from(
      new Set(rawItems.map((i) => i?.menuItemId).filter((id): id is number => Number.isInteger(id) && id > 0)),
    );

    const itemsById = new Map<number, PricedMenuItem>();
    const modifiersById = new Map<number, PricedModifier>();

    if (itemIds.length > 0) {
      const menuRes = await client.query<{
        id: number;
        name_en: string;
        name_tr: string;
        price_kurus: number;
        available: boolean;
      }>(
        `SELECT i.id, i.name_en, i.name_tr, i.price_kurus, i.available
         FROM menu_items i
         JOIN menu_categories c ON c.id = i.category_id
         WHERE i.id = ANY($1::int[]) AND c.active = TRUE`,
        [itemIds],
      );
      for (const row of menuRes.rows) {
        itemsById.set(row.id, {
          id: row.id,
          nameEn: row.name_en,
          nameTr: row.name_tr,
          priceKurus: row.price_kurus,
          available: row.available,
        });
      }

      const modRes = await client.query<{
        id: number;
        item_id: number;
        name_en: string;
        name_tr: string;
        price_kurus: number;
      }>(
        `SELECT id, item_id, name_en, name_tr, price_kurus
         FROM menu_modifiers
         WHERE item_id = ANY($1::int[])`,
        [itemIds],
      );
      for (const mod of modRes.rows) {
        modifiersById.set(mod.id, {
          id: mod.id,
          itemId: mod.item_id,
          nameEn: mod.name_en,
          nameTr: mod.name_tr,
          priceKurus: mod.price_kurus,
        });
      }
    }

    let pricing;
    try {
      pricing = calculateOrderTotals(rawItems, itemsById, modifiersById);
    } catch (err) {
      if (err instanceof PricingValidationError) {
        throw new OrderServiceError(400, err.message, err.code);
      }
      throw err;
    }

    const tempNumber = `VG-TMP-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
    const insertOrderRes = await client.query<{ id: number }>(
      `INSERT INTO orders (
        order_number, table_id, table_code, table_label_en, table_label_tr,
        status, total_kurus, notes, idempotency_key, idempotency_digest, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, clock_timestamp())
      RETURNING id`,
      [
        tempNumber,
        table.id,
        table.code,
        table.label_en,
        table.label_tr,
        pricing.totalKurus,
        notes,
        idempotencyKey,
        payloadDigest,
      ],
    );
    const orderId = insertOrderRes.rows[0].id;
    const orderNumber = `VG-${1000 + orderId}`;

    const updatedOrderRes = await client.query<OrderRow>(
      `UPDATE orders
       SET order_number = $1
       WHERE id = $2
       RETURNING id, order_number, table_code, table_label_en, table_label_tr,
                 status, total_kurus, notes, created_at, updated_at`,
      [orderNumber, orderId],
    );

    const insertedItems: OrderItemDto[] = [];
    for (const line of pricing.lines) {
      const itemInsert = await client.query<OrderItemRow>(
        `INSERT INTO order_items (
          order_id, menu_item_id, name_en, name_tr, unit_price_kurus, quantity, modifiers, line_total_kurus
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
        RETURNING id, order_id, menu_item_id, name_en, name_tr, unit_price_kurus,
                  quantity, modifiers, line_total_kurus`,
        [
          orderId,
          line.menuItemId,
          line.nameEn,
          line.nameTr,
          line.unitPriceKurus,
          line.quantity,
          JSON.stringify(line.modifiers),
          line.lineTotalKurus,
        ],
      );
      insertedItems.push(mapOrderItemRow(itemInsert.rows[0]));
    }

    await client.query('COMMIT');

    return {
      order: mapOrderRow(updatedOrderRes.rows[0], insertedItems),
      trackingToken: createOrderToken(orderId),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (isPgUniqueViolation(error)) {
      // Concurrent duplicate submission: return the already-stored order when it matches
      const existing = await fetchExistingOrderByKey(idempotencyKey, tableCode, payloadDigest).catch(
        (lookupError) => {
          if (lookupError instanceof OrderServiceError) throw lookupError;
          return null;
        },
      );
      if (existing) return existing;
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function createWaiterCall(input: CreateWaiterCallRequest): Promise<WaiterCallDto> {
  const tableCode = typeof input.tableCode === 'string' ? input.tableCode.trim().toUpperCase() : '';
  const kind = input.kind;
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 300) : '';

  if (!tableCode || tableCode.length > 32) {
    throw new OrderServiceError(400, 'Valid tableCode is required', 'INVALID_TABLE_CODE');
  }
  if (kind !== 'waiter' && kind !== 'bill') {
    throw new OrderServiceError(400, 'Kind must be waiter or bill', 'INVALID_WAITER_CALL_KIND');
  }

  const pool = db();
  const tableRes = await pool.query<{
    id: number;
    code: string;
    label_en: string;
    label_tr: string;
  }>(
    `SELECT id, code, label_en, label_tr
     FROM restaurant_tables
     WHERE UPPER(code) = UPPER($1) AND active = TRUE
     LIMIT 1`,
    [tableCode],
  );
  const table = tableRes.rows[0];
  if (!table) {
    throw new OrderServiceError(404, 'Table not found or inactive', 'TABLE_NOT_FOUND');
  }

  const insertRes = await pool.query<WaiterCallRow>(
    `INSERT INTO waiter_calls (table_id, table_code, table_label_en, table_label_tr, kind, status, note)
     VALUES ($1, $2, $3, $4, $5, 'open', $6)
     RETURNING id, table_code, table_label_en, table_label_tr, kind, status, note, created_at, resolved_at`,
    [table.id, table.code, table.label_en, table.label_tr, kind, note],
  );

  return mapWaiterCallRow(insertRes.rows[0]);
}
