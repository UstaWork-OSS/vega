import { randomBytes } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import type {
  ApiError,
  CategoryResponse,
  CreateOrderRequest,
  MenuItemResponse,
  TableResponse,
  UpsertCategoryRequest,
  UpsertMenuItemRequest,
  UpsertTableRequest,
} from '@/lib/contract';

// The journey changes the install it runs against, and its first test creates
// the owner. It needs an install without any staff account, thrown away after.
// E2E_DATABASE_URL is that install's own database: filling more than one page of
// the kitchen board takes more orders than the order rate limits let through.
const REQUIRED = [
  'OWNER_SETUP_CODE',
  'E2E_STAFF_EMAIL',
  'E2E_STAFF_PASSWORD',
  'E2E_DATABASE_URL',
] as const;

type RequiredName = (typeof REQUIRED)[number];

export const missingValues: readonly RequiredName[] = REQUIRED.filter(
  (name) => !process.env[name]?.trim(),
);

export function journeyValue(name: RequiredName): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment value for the journey: ${name}`);
  return value;
}

export interface ApiResult<T> {
  status: number;
  body: T;
}

/**
 * Calls the API from inside the page, so the request carries the browser's own
 * cookies and origin. The page must already be on the application.
 */
export async function callApi<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<ApiResult<T>> {
  const result = await page.evaluate(
    async (input) => {
      const response = await fetch(input.path, {
        method: input.method,
        headers: { 'Content-Type': 'application/json', ...input.headers },
        body: input.body ?? undefined,
        cache: 'no-store',
      });
      return { status: response.status, text: await response.text() };
    },
    { method, path, headers, body: body === undefined ? null : JSON.stringify(body) },
  );
  return {
    status: result.status,
    body: (result.text ? JSON.parse(result.text) : null) as T,
  };
}

export async function expectRefusal(
  result: Promise<ApiResult<ApiError>>,
  status: number,
  code: string,
): Promise<void> {
  const { status: actual, body } = await result;
  expect({ status: actual, code: body?.code }).toEqual({ status, code });
}

export interface Shop {
  tableId: number;
  tableCode: string;
  dishId: number;
  dishNameEn: string;
  dishNameTr: string;
}

async function create<T>(page: Page, path: string, body: unknown): Promise<T> {
  const result = await callApi<T>(page, 'POST', path, body);
  expect(result.status, `POST ${path}`).toBe(201);
  return result.body;
}

/** One category, dish and table of the journey's own; needs an admin session. */
export async function createShop(page: Page): Promise<Shop> {
  const tag = randomBytes(3).toString('hex');

  const category: UpsertCategoryRequest = {
    slug: `journey-${tag}`,
    nameEn: `Journey ${tag}`,
    nameTr: `Yolculuk ${tag}`,
    sortOrder: 0,
    active: true,
  };
  const { category: savedCategory } = await create<CategoryResponse>(
    page,
    '/api/admin/categories',
    category,
  );

  const dish: UpsertMenuItemRequest = {
    categoryId: savedCategory.id,
    slug: `journey-dish-${tag}`,
    nameEn: `Journey Dish ${tag}`,
    nameTr: `Yolculuk Tabağı ${tag}`,
    descriptionEn: 'A dish for the browser journey.',
    descriptionTr: 'Tarayıcı testi için bir tabak.',
    priceKurus: 12500,
    photoUrl: '',
    dietaryTags: [],
    allergens: [],
    available: true,
    sortOrder: 0,
    modifiers: [],
  };
  const { item } = await create<MenuItemResponse>(page, '/api/admin/items', dish);

  const table: UpsertTableRequest = {
    code: `E2E-${tag.toUpperCase()}`,
    labelEn: `Journey Table ${tag}`,
    labelTr: `Yolculuk Masası ${tag}`,
    seats: 4,
    active: true,
  };
  const { table: savedTable } = await create<TableResponse>(page, '/api/admin/tables', table);

  return {
    tableId: savedTable.id,
    tableCode: savedTable.code,
    dishId: item.id,
    dishNameEn: item.nameEn,
    dishNameTr: item.nameTr,
  };
}

export async function withDatabase<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: journeyValue('E2E_DATABASE_URL') });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Adds pending orders that are copies of an existing one, without its dishes. */
export async function addPendingOrders(
  client: pg.Client,
  likeOrderId: number,
  count: number,
): Promise<void> {
  await client.query(
    `INSERT INTO orders
     SELECT fresh.*
     FROM orders o
     CROSS JOIN generate_series(1, $2::int) AS n
     CROSS JOIN LATERAL jsonb_populate_record(
       NULL::orders,
       to_jsonb(o) || jsonb_build_object(
         'id', nextval(pg_get_serial_sequence('orders', 'id')),
         'order_number', $3::text || '-' || n,
         'idempotency_key', gen_random_uuid(),
         'status', 'pending',
         'created_at', clock_timestamp(),
         'updated_at', clock_timestamp()
       )
     ) AS fresh
     WHERE o.id = $1`,
    [likeOrderId, count, `E2E-${randomBytes(4).toString('hex')}`],
  );
}

export async function activeOrderNumbers(client: pg.Client): Promise<string[]> {
  const result = await client.query<{ order_number: string }>(
    `SELECT order_number FROM orders
     WHERE status IN ('pending', 'preparing', 'ready')
     ORDER BY id`,
  );
  return result.rows.map((row) => row.order_number);
}

export function orderFor(shop: Shop): CreateOrderRequest {
  return {
    tableCode: shop.tableCode,
    idempotencyKey: randomBytes(16).toString('hex'),
    items: [{ menuItemId: shop.dishId, quantity: 1, modifierIds: [] }],
  };
}
