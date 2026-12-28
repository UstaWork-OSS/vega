import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET as boardRoute } from '@/app/api/kds/orders/route';
import { PATCH as patchCallRoute } from '@/app/api/kds/waiter-calls/[id]/route';
import type { KdsBoardResponse, WaiterCallResponse } from '@/lib/contract';
import { createTable } from '@/lib/server/admin';
import {
  addStaff,
  apiRequest,
  openTestDatabase,
  readJson,
  testDatabaseUrl,
  withId,
  type TestStaff,
} from './test-database';

describe.skipIf(!testDatabaseUrl)('kitchen board against PostgreSQL', () => {
  let client: pg.Client;
  let close: () => Promise<void>;
  let kitchen: TestStaff;
  let tableId = 0;

  beforeAll(async () => {
    ({ client, close } = await openTestDatabase());
    const admin = await addStaff(client, 'admin');
    kitchen = await addStaff(client, 'kitchen');
    const input = { code: 'K1', labelEn: 'K1', labelTr: 'K1', seats: 2, active: true };
    tableId = (await createTable(input, admin.user)).id;
  }, 30_000);

  afterAll(() => close());

  const addOrders = async (prefix: string, count: number, status: string, age = '0 hours') => {
    // Later ids get earlier times, so an order by time would differ from one by id.
    const res = await client.query<{ id: number }>(
      `INSERT INTO orders (order_number, table_id, table_code, table_label_en, table_label_tr,
                           status, total_kurus, idempotency_key, created_at, updated_at)
       SELECT $1::text || n, $2::int, 'K1', 'K1', 'K1', $4::text, 100, $1::text || n,
              NOW() - n * INTERVAL '1 minute', NOW() - $5::interval
       FROM generate_series(1, $3::int) AS n
       RETURNING id`,
      [prefix, tableId, count, status, age],
    );
    return res.rows.map((row) => row.id).sort((a, b) => a - b);
  };
  const addCalls = async (count: number, status = 'open') => {
    const res = await client.query<{ id: number }>(
      `INSERT INTO waiter_calls (table_id, table_code, table_label_en, table_label_tr, kind, status)
       SELECT $1::int, 'K1', 'K1', 'K1', 'waiter', $3::text FROM generate_series(1, $2::int)
       RETURNING id`,
      [tableId, count, status],
    );
    return res.rows.map((row) => row.id).sort((a, b) => a - b);
  };
  const board = (query = '', cookie = kitchen.cookie) =>
    boardRoute(apiRequest(`/api/kds/orders${query}`, { headers: { cookie } }));
  const readBoard = async (query = '') => {
    const response = await board(query);
    expect(response.status).toBe(200);
    return readJson<KdsBoardResponse>(response);
  };
  const patchCall = (id: number, status: string) =>
    patchCallRoute(
      apiRequest(`/api/kds/waiter-calls/${id}`, {
        method: 'PATCH',
        headers: { cookie: kitchen.cookie },
        body: { status },
      }),
      withId(id),
    );

  it('reaches every active order and call by page, apart from recent history', async () => {
    const active = await addOrders('A', 230, 'pending');
    const recent = await addOrders('R', 60, 'served');
    await addOrders('O', 3, 'cancelled', '5 hours');
    const calls = await addCalls(120);
    await addCalls(2, 'resolved');

    const first = await readBoard();
    expect(first.orders).toHaveLength(50);
    expect(first.pages.orders).toEqual({ nextCursor: active[49], total: 230 });
    expect(first.pages.waiterCalls).toEqual({ nextCursor: calls[49], total: 120 });
    expect(first.pages.recentOrders.total).toBe(60);
    expect(first.recentOrders.map((order) => order.id)).toEqual([...recent].reverse().slice(0, 50));

    const seenOrders = first.orders.map((order) => order.id);
    const seenCalls = first.waiterCalls.map((call) => call.id);
    let { orders, waiterCalls } = first.pages;
    // An order that leaves the first page meanwhile must not make one be skipped.
    await client.query(`UPDATE orders SET status = 'served' WHERE id = $1`, [active[0]]);
    while (orders.nextCursor !== null) {
      const page = await readBoard(`?ordersAfter=${orders.nextCursor}`);
      seenOrders.push(...page.orders.map((order) => order.id));
      orders = page.pages.orders;
    }
    while (waiterCalls.nextCursor !== null) {
      const page = await readBoard(`?callsAfter=${waiterCalls.nextCursor}`);
      seenCalls.push(...page.waiterCalls.map((call) => call.id));
      waiterCalls = page.pages.waiterCalls;
    }
    expect(seenOrders).toEqual(active);
    expect(seenCalls).toEqual(calls);

    const last = await readBoard(`?recentAfter=${first.pages.recentOrders.nextCursor}`);
    expect(last.recentOrders.map((order) => order.id)).toEqual([...recent.slice(0, 10).reverse(), active[0]]);
    expect(last.pages.recentOrders.nextCursor).toBeNull();
  });

  it('refuses a cursor that is not a positive integer, and guests', async () => {
    for (const cursor of ['', '0', '-1', '1.5', 'abc', '99999999999']) {
      for (const name of ['ordersAfter', 'callsAfter', 'recentAfter']) {
        const response = await board(`?${name}=${cursor}`);
        expect(response.status, `${name}=${cursor}`).toBe(400);
        expect(await response.json()).toMatchObject({ code: 'INVALID_CURSOR' });
      }
    }
    expect((await board('', '')).status).toBe(401);
  });

  it('never reopens a resolved call, and repeats a resolve without a trace', async () => {
    const [id] = await addCalls(1);
    const audits = async () =>
      (await client.query(`SELECT 1 FROM admin_audit WHERE entity_type = 'waiter_call' AND entity_id = $1`, [id]))
        .rows.length;
    expect((await patchCall(id, 'acknowledged')).status).toBe(200);
    const resolved = await readJson<WaiterCallResponse>(await patchCall(id, 'resolved'));
    expect(resolved.call.status).toBe('resolved');
    expect(await audits()).toBe(2);

    const reopened = await patchCall(id, 'acknowledged');
    expect(reopened.status).toBe(409);
    expect(await reopened.json()).toMatchObject({ code: 'CALL_RESOLVED' });
    const repeated = await patchCall(id, 'resolved');
    expect(repeated.status).toBe(200);
    expect(await readJson<WaiterCallResponse>(repeated)).toEqual(resolved);
    expect(await audits()).toBe(2);
  });
});
