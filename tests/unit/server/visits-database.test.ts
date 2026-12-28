import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DELETE as deleteTableRoute, PATCH as patchTableRoute } from '@/app/api/admin/tables/[id]/route';
import { POST as openVisitRoute } from '@/app/api/admin/tables/[id]/visit/route';
import { PATCH as patchCallRoute } from '@/app/api/kds/waiter-calls/[id]/route';
import { GET as getOrderRoute } from '@/app/api/orders/[id]/route';
import { POST as orderRoute } from '@/app/api/orders/route';
import { GET as visitStatusRoute, POST as redeemRoute } from '@/app/api/visits/route';
import { POST as callRoute } from '@/app/api/waiter-calls/route';
import type {
  AdminTableDto,
  CreateOrderResponse,
  OpenTableVisitResponse,
  TableOccupancy,
  VisitStatusResponse,
  WaiterCallKind,
  WaiterCallResponse,
} from '@/lib/contract';
import { db } from '@/lib/db';
import { createTable, listTables } from '@/lib/server/admin';
import { resetRateLimitsForTest } from '@/lib/server/rate-limit';
import { lockTableInTx, setTableOccupancyInTx } from '@/lib/server/table-status';
import { MAX_WRONG_CODE_TRIES } from '@/lib/server/visits';
import { demoData } from '../../../scripts/demo-data.mjs';
import {
  addStaff,
  apiRequest,
  openTestDatabase,
  readJson,
  testDatabaseUrl,
  withId,
  type TestStaff,
} from './test-database';

const BLOCKED_BY_ME = `SELECT pid FROM pg_locks
  WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;

describe.skipIf(!testDatabaseUrl)('table visits against PostgreSQL', () => {
  let client: pg.Client;
  let close: () => Promise<void>;
  let admin: TestStaff;
  let kitchen: TestStaff;
  let dishId = 0;
  let table: AdminTableDto;
  let tableCount = 0;

  beforeAll(async () => {
    ({ client, close } = await openTestDatabase());
    await demoData(client, {});
    admin = await addStaff(client, 'admin');
    kitchen = await addStaff(client, 'kitchen');
    dishId = (await client.query(`SELECT id FROM menu_items WHERE slug = 'truffle-parmesan-fries'`)).rows[0].id;
  }, 30_000);

  afterAll(() => close());

  const newTable = () => {
    tableCount += 1;
    const code = `V${tableCount}`;
    return createTable({ code, labelEn: code, labelTr: code, seats: 2, active: true }, admin.user);
  };

  beforeEach(async () => {
    resetRateLimitsForTest();
    table = await newTable();
  });

  const openVisit = (id = table.id, cookie = admin.cookie) =>
    openVisitRoute(
      apiRequest(`/api/admin/tables/${id}/visit`, { method: 'POST', headers: { cookie } }),
      withId(id),
    );
  const redeem = (code: string, tableCode = table.code, ip = '10.9.0.1') =>
    redeemRoute(
      apiRequest('/api/visits', {
        method: 'POST',
        headers: { 'x-forwarded-for': ip },
        body: { tableCode, code },
      }),
    );
  /** Tries a wrong code, each time from another address, and expects a plain refusal. */
  const tryWrongCodes = async (code: string, times: number) => {
    const wrong = code === '222222' ? '333333' : '222222';
    for (let i = 0; i < times; i += 1) {
      const response = await redeem(wrong, table.code, `10.0.${i >> 8}.${i & 255}`);
      expect(response.status).toBe(403);
    }
  };
  const cookieOf = (response: Response) => (response.headers.get('set-cookie') ?? '').split(';')[0];
  const enter = async (target = table) => {
    const { code } = await readJson<OpenTableVisitResponse>(await openVisit(target.id));
    const response = await redeem(code, target.code);
    expect(response.status).toBe(201);
    return cookieOf(response);
  };
  const order = (cookie: string, key: string = randomUUID(), headers: Record<string, string> = {}) =>
    orderRoute(
      apiRequest('/api/orders', {
        method: 'POST',
        headers: { cookie, ...headers },
        body: {
          tableCode: table.code,
          idempotencyKey: key,
          items: [{ menuItemId: dishId, quantity: 1, modifierIds: [] }],
        },
      }),
    );
  const call = (cookie: string, kind: WaiterCallKind = 'waiter') =>
    callRoute(
      apiRequest('/api/waiter-calls', { method: 'POST', headers: { cookie }, body: { tableCode: table.code, kind } }),
    );
  const readOrder = (id: number, headers: Record<string, string>, query = '') =>
    getOrderRoute(apiRequest(`/api/orders/${id}${query}`, { headers }), withId(id));
  const save = (change: { occupancy?: TableOccupancy; active?: boolean }) =>
    patchTableRoute(
      apiRequest(`/api/admin/tables/${table.id}`, {
        method: 'PATCH',
        headers: { cookie: admin.cookie },
        body: { code: table.code, labelEn: 'T', labelTr: 'M', seats: 2, active: true, ...change },
      }),
      withId(table.id),
    );
  const callBill = async (cookie: string) =>
    (await readJson<WaiterCallResponse>(await call(cookie, 'bill'))).call.id;
  const resolveCall = (id: number) =>
    patchCallRoute(
      apiRequest(`/api/kds/waiter-calls/${id}`, {
        method: 'PATCH',
        headers: { cookie: kitchen.cookie },
        body: { status: 'resolved' },
      }),
      withId(id),
    );
  const settleBill = async (cookie: string) => resolveCall(await callBill(cookie));
  const occupancy = async () => (await listTables()).tables.find((entry) => entry.id === table.id)?.occupancy;
  const orderCount = async () =>
    (await client.query(`SELECT id FROM orders WHERE table_id = $1`, [table.id])).rows.length;
  const expectRefused = async (response: Response, status = 403, code = 'VISIT_REQUIRED') => {
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code });
  };
  const waitFor = async (sql: string) => {
    for (let i = 0; i < 200; i += 1) {
      if ((await client.query(sql)).rows.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Nothing waited for the lock');
  };

  it('lets only an admin open an active table, and keeps the code out of storage', async () => {
    await expectRefused(await openVisit(table.id, ''), 401, 'UNAUTHORIZED');
    await expectRefused(await openVisit(table.id, kitchen.cookie), 403, 'FORBIDDEN');
    await expectRefused(await openVisit(999_999), 404, 'TABLE_NOT_FOUND');

    const response = await openVisit();
    expect(response.status).toBe(201);
    const opened = await readJson<OpenTableVisitResponse>(response);
    expect(opened.code).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
    expect(opened.table.occupancy).toBe('occupied');
    const minutes = (Date.parse(opened.expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThan(11);
    const stored = await client.query(
      `SELECT details::text AS value FROM admin_audit WHERE entity_type = 'table'
       UNION ALL SELECT code_hash FROM visit_codes`,
    );
    for (const { value } of stored.rows) expect(value).not.toContain(opened.code);

    await save({ active: false });
    await expectRefused(await openVisit(), 409, 'TABLE_INACTIVE');
  });

  it('exchanges a code for a session cookie, for the whole party but one table', async () => {
    const { code } = await readJson<OpenTableVisitResponse>(await openVisit());
    const other = await newTable();
    await openVisit(other.id);
    for (const [value, tableCode] of [['222222', table.code], [code, other.code], [code, 'NOPE'], ['', table.code]]) {
      await expectRefused(await redeem(value, tableCode), 403, 'INVALID_VISIT_CODE');
    }
    const first = await redeem(` ${code.slice(0, 3)}-${code.slice(3)} `.toLowerCase());
    expect(first.status).toBe(201);
    const header = first.headers.get('set-cookie') ?? '';
    for (const flag of ['HttpOnly', 'SameSite=Lax', 'Path=/api', 'Secure']) expect(header).toContain(flag);
    expect(header).not.toMatch(/expires|max-age/i);
    expect((await redeem(code)).status).toBe(201);

    const token = cookieOf(first).split('=')[1];
    expect((await client.query(`SELECT 1 FROM visit_grants WHERE token_hash = $1`, [token])).rows).toHaveLength(0);
    const status = async (tableCode: string, cookie = cookieOf(first)) =>
      readJson<VisitStatusResponse>(
        await visitStatusRoute(apiRequest(`/api/visits?tableCode=${tableCode}`, { headers: { cookie } })),
      );
    expect((await status(table.code)).grant?.tableCode).toBe(table.code);
    expect((await status(other.code)).grant).toBeNull();
    expect((await status(table.code, '')).grant).toBeNull();

    // A new code replaces the old one and keeps the grants of the visit.
    const next = await readJson<OpenTableVisitResponse>(await openVisit());
    expect((await redeem(next.code)).status).toBe(201);
    if (next.code !== code) await expectRefused(await redeem(code), 403, 'INVALID_VISIT_CODE');
    expect((await order(cookieOf(first))).status).toBe(201);

    await client.query(`UPDATE visit_codes SET expires_at = NOW() - INTERVAL '1 second'`);
    await expectRefused(await redeem(next.code), 403, 'INVALID_VISIT_CODE');
  });

  it('limits wrong tries of one code from any address, and a new code starts afresh', async () => {
    const { code } = await readJson<OpenTableVisitResponse>(await openVisit());
    await tryWrongCodes(code, MAX_WRONG_CODE_TRIES);
    // Even the right code is refused now, or guessing could simply go on.
    await expectRefused(await redeem(code), 429, 'RATE_LIMITED');

    const next = await readJson<OpenTableVisitResponse>(await openVisit());
    await tryWrongCodes(next.code, 1);
    expect((await redeem(next.code)).status).toBe(201);
  }, 60_000);

  it('does not count correct entries or tries made before a code exists', async () => {
    await tryWrongCodes('', 30);
    const { code } = await readJson<OpenTableVisitResponse>(await openVisit());
    await tryWrongCodes(code, MAX_WRONG_CODE_TRIES - 1);
    for (let i = 0; i < 25; i += 1) expect((await redeem(code)).status).toBe(201);
    await tryWrongCodes(code, 1);
    await expectRefused(await redeem(code), 429, 'RATE_LIMITED');
  }, 60_000);

  it('still limits the code attempts of one address', async () => {
    for (let i = 0; i < 60; i += 1) expect((await redeem('222222', 'NOPE')).status).toBe(403);
    await expectRefused(await redeem('222222', 'NOPE'), 429, 'RATE_LIMITED');
  });

  it('needs a live grant of the same table for orders and calls', async () => {
    const elsewhere = await enter(await newTable());
    const guest = await enter();
    for (const cookie of ['', 'vega_visit=unknown', elsewhere]) {
      await expectRefused(await order(cookie));
      await expectRefused(await call(cookie));
    }
    expect(await orderCount()).toBe(0);
    expect((await order(guest)).status).toBe(201);
    expect((await call(guest)).status).toBe(201);
    await client.query(`UPDATE visit_grants SET expires_at = NOW() - INTERVAL '1 second'`);
    await expectRefused(await order(guest));
    await expectRefused(await call(guest));
  });

  it('does not let refused requests use up the limit of a table', async () => {
    const guest = await enter();
    for (let i = 0; i < 61; i += 1) {
      await expectRefused(await order('', randomUUID(), { 'x-forwarded-for': `10.1.0.${i}` }));
    }
    expect((await order(guest)).status).toBe(201);
  });

  it('ends the visit on every kind of release, for reads and retries too', async () => {
    const releases: Array<(cookie: string) => Promise<Response>> = [
      () => save({ occupancy: 'available' }),
      () => save({ active: false }),
      (cookie) => settleBill(cookie),
    ];
    for (const release of releases) {
      table = await newTable();
      const guest = await enter();
      const key = randomUUID();
      const placed = await readJson<CreateOrderResponse>(await order(guest, key));
      const headers = { cookie: guest, 'x-order-token': placed.trackingToken };
      const retry = await order(guest, key);
      expect(retry.status).toBe(201);
      expect((await readJson<CreateOrderResponse>(retry)).order.id).toBe(placed.order.id);
      expect((await readOrder(placed.order.id, headers)).status).toBe(200);
      await client.query(`UPDATE orders SET status = 'served' WHERE id = $1`, [placed.order.id]);

      expect((await release(guest)).status).toBe(200);
      await expectRefused(await readOrder(placed.order.id, headers));
      expect((await readOrder(placed.order.id, { cookie: kitchen.cookie })).status).toBe(200);
      const live = await client.query(
        `SELECT 1 FROM table_visits v
         LEFT JOIN visit_codes c ON c.visit_id = v.id
         LEFT JOIN visit_grants g ON g.visit_id = v.id
         WHERE v.table_id = $1 AND (v.ended_at IS NULL OR c.revoked_at IS NULL OR g.revoked_at IS NULL)`,
        [table.id],
      );
      expect(live.rows).toHaveLength(0);
      // Back in service, the next party does not inherit the old access.
      await save({ active: true });
      await enter();
      await expectRefused(await order(guest, key));
      await expectRefused(await call(guest));
    }
  });

  it('revokes grants when a table that already shows as available is set to available', async () => {
    const guest = await enter();
    await client.query(`UPDATE restaurant_tables SET manual_occupancy = NULL WHERE id = $1`, [table.id]);
    expect(await occupancy()).toBe('available');
    expect((await save({ occupancy: 'available' })).status).toBe(200);
    await expectRefused(await order(guest));
  });

  it('settles an open bill call when the table is switched off, so it cannot end the next visit', async () => {
    const bill = await callBill(await enter());
    expect((await save({ active: false })).status).toBe(200);
    expect((await save({ active: true })).status).toBe(200);
    const guest = await enter();
    expect((await resolveCall(bill)).status).toBe(200);
    expect(await occupancy()).toBe('occupied');
    expect((await order(guest)).status).toBe(201);
  });

  it('frees a table that is switched off, whatever status is sent with it', async () => {
    for (const chosen of [undefined, 'occupied', 'bill_requested'] as const) {
      table = await newTable();
      expect((await order(await enter())).status).toBe(201);
      expect((await save({ active: false, occupancy: chosen })).status).toBe(200);
      expect(await occupancy()).toBe('available');
      // The old party's order does not count for the next one either.
      expect((await save({ active: true })).status).toBe(200);
      expect(await occupancy()).toBe('available');
    }
  });

  it('keeps the visit when the bill is settled while the kitchen still cooks', async () => {
    const guest = await enter();
    expect((await order(guest)).status).toBe(201);
    expect((await settleBill(guest)).status).toBe(200);
    expect(await occupancy()).toBe('occupied');
    expect((await order(guest)).status).toBe(201);
  });

  it('takes the tracking token only from its header', async () => {
    const guest = await enter();
    const { order: placed, trackingToken } = await readJson<CreateOrderResponse>(await order(guest));
    const inUrl = `?token=${encodeURIComponent(trackingToken)}`;
    await expectRefused(await readOrder(placed.id, { cookie: guest }, inUrl), 401, 'UNAUTHORIZED');
    await expectRefused(await readOrder(placed.id, { 'x-order-token': trackingToken }));
  });

  it('refuses an order that waited for a release, and stores nothing', async () => {
    const guest = await enter();
    await client.query('BEGIN');
    await lockTableInTx(client, table.id);
    const pending = order(guest);
    await waitFor(BLOCKED_BY_ME);
    await setTableOccupancyInTx(client, table.id, 'available');
    await client.query('COMMIT');
    await expectRefused(await pending);
    expect(await orderCount()).toBe(0);
  });

  it('lets a release wait for an order that came first, and then covers it', async () => {
    const guest = await enter();
    await client.query('BEGIN');
    await client.query('LOCK TABLE menu_items IN ACCESS EXCLUSIVE MODE');
    const pending = order(guest);
    await waitFor(BLOCKED_BY_ME);
    const release = save({ occupancy: 'available' });
    await waitFor(
      `SELECT 1 FROM pg_locks l JOIN (${BLOCKED_BY_ME}) m ON m.pid = ANY(pg_blocking_pids(l.pid))
       WHERE NOT l.granted`,
    );
    await client.query('COMMIT');
    const placed = await pending;
    expect(placed.status).toBe(201);
    expect((await release).status).toBe(200);
    expect(await occupancy()).toBe('available');
    const { order: stored, trackingToken } = await readJson<CreateOrderResponse>(placed);
    await expectRefused(await readOrder(stored.id, { cookie: guest, 'x-order-token': trackingToken }));
  });

  it('checks the grant again when the same order was stored meanwhile', async () => {
    for (const revoked of [false, true]) {
      const guest = await enter();
      const { order: stored } = await readJson<CreateOrderResponse>(await order(guest));
      const key = randomUUID();
      // The stored order gets the key of the request that is about to insert.
      await client.query('BEGIN');
      await client.query(`UPDATE orders SET idempotency_key = $1 WHERE id = $2`, [key, stored.id]);
      const pending = order(guest, key);
      await waitFor(BLOCKED_BY_ME);
      if (revoked) await db().query(`UPDATE visit_grants SET revoked_at = NOW()`);
      await client.query('COMMIT');
      const response = await pending;
      if (revoked) {
        await expectRefused(response);
      } else {
        expect(response.status).toBe(201);
        expect((await readJson<CreateOrderResponse>(response)).order.id).toBe(stored.id);
      }
    }
  });

  it('still deletes a table that was opened but never used', async () => {
    await enter();
    const response = await deleteTableRoute(
      apiRequest(`/api/admin/tables/${table.id}`, { method: 'DELETE', headers: { cookie: admin.cookie } }),
      withId(table.id),
    );
    expect(response.status).toBe(200);
  });
});
