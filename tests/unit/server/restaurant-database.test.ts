import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StaffUserDto, TableOccupancy, UpsertMenuItemRequest } from '@/lib/contract';
import { db } from '@/lib/db';
import {
  createItem,
  createTable,
  getAdminOverview,
  listItems,
  listTables,
  openTableVisit,
  updateItem,
  updateTable,
} from '@/lib/server/admin';
import { loginWithPassword } from '@/lib/server/auth';
import { resolveWaiterCall, updateOrderStatus } from '@/lib/server/kds';
import { getPublicMenu } from '@/lib/server/menu';
import { createOrder, createWaiterCall } from '@/lib/server/orders';
import { createKitchenAccount, createFirstOwner, listStaff } from '@/lib/server/staff';
import { isStaffSetupOpen } from '@/lib/server/staff-setup';
import { redeemVisitCode } from '@/lib/server/visits';
import { demoData } from '../../../scripts/demo-data.mjs';
import { migrate } from '../../../scripts/migrate.mjs';

// Runs against a real PostgreSQL when TEST_DATABASE_URL names one. Everything
// happens in a schema of its own that is dropped at the end.
const baseUrl = process.env.TEST_DATABASE_URL;
const schema = `vega_test_${randomBytes(6).toString('hex')}`;
const password = randomBytes(12).toString('hex');
const operatorCode = randomBytes(16).toString('hex');

describe.skipIf(!baseUrl)('against PostgreSQL', () => {
  let client: pg.Client;
  let owner: StaffUserDto;

  beforeAll(async () => {
    const url = new URL(baseUrl ?? '');
    // UTC is what the application's own sessions use by default.
    url.searchParams.set('options', `-c search_path=${schema} -c TimeZone=UTC`);
    vi.stubEnv('DATABASE_URL', url.href);
    vi.stubEnv('APP_SECRET', randomBytes(32).toString('hex'));
    vi.stubEnv('OWNER_SETUP_CODE', operatorCode);
    for (const role of ['ADMIN', 'KITCHEN']) vi.stubEnv(`DEMO_${role}_PASSWORD`, '');
    vi.spyOn(console, 'info').mockImplementation(() => {});
    client = new pg.Client({ connectionString: url.href });
    await client.connect();
    await client.query(`CREATE SCHEMA ${schema}`);
    await migrate(client);
  }, 30_000);

  afterAll(async () => {
    await db().end();
    await client.query(`DROP SCHEMA ${schema} CASCADE`);
    await client.end();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('lets exactly one owner in, only with the setup code, then stays closed', async () => {
    expect(await isStaffSetupOpen()).toBe(true);
    const input = (email: string, setupCode = operatorCode) => ({
      setupCode,
      name: 'Owner',
      email,
      password,
    });

    await expect(createFirstOwner(input('a@vega.example', 'wrong'), '', '')).rejects.toMatchObject({
      code: 'INVALID_SETUP_CODE',
    });
    const results = await Promise.allSettled(
      ['a', 'b', 'c'].map((name) => createFirstOwner(input(`${name}@vega.example`), '', '')),
    );
    const created = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    expect(created).toHaveLength(1);
    owner = created[0].user;
    expect(owner.role).toBe('admin');
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'SETUP_CLOSED' });
    }
    expect(await isStaffSetupOpen()).toBe(false);
    await expect(createFirstOwner(input('d@vega.example'), '', '')).rejects.toMatchObject({
      code: 'SETUP_CLOSED',
    });
  });

  it('gives accounts an admin creates the kitchen role, whatever the body says', async () => {
    const body = { name: 'Cook', email: 'Cook@vega.example', password, role: 'admin' };
    const cook = await createKitchenAccount(body, owner);
    expect(cook).toMatchObject({ email: 'cook@vega.example', role: 'kitchen', active: true });
    await expect(createKitchenAccount(body, owner)).rejects.toMatchObject({ code: 'DUPLICATE_EMAIL' });
    await expect(createKitchenAccount({ ...body, email: 'x@vega.example' }, cook)).rejects.toMatchObject({
      status: 403,
    });
    expect(await loginWithPassword('cook@vega.example', password, '', '')).toMatchObject({ ok: true });
    expect(await listStaff()).toHaveLength(2);
    const audit = await client.query(`SELECT entity_id FROM admin_audit WHERE entity_type = 'staff'`);
    expect(audit.rows).toHaveLength(2);
  });

  it('keeps modifier ids when an item is saved again', async () => {
    const category = await client.query<{ id: number }>(
      `INSERT INTO menu_categories (slug, name_en, name_tr) VALUES ('test', 'Test', 'Test') RETURNING id`,
    );
    const extra = (nameEn: string) => ({ nameEn, nameTr: nameEn, priceKurus: 100, isDefault: false });
    const input: UpsertMenuItemRequest = {
      categoryId: category.rows[0].id,
      slug: 'test-dish',
      nameEn: 'Dish',
      nameTr: 'Yemek',
      descriptionEn: '',
      descriptionTr: '',
      priceKurus: 1000,
      photoUrl: '',
      dietaryTags: [],
      allergens: [],
      available: true,
      sortOrder: 0,
      modifiers: [extra('One'), extra('Two')],
    };
    const item = await createItem(input, owner);
    const other = await createItem({ ...input, slug: 'other-dish' }, owner);
    const [one, two] = item.modifiers;

    const toggled = await updateItem(item.id, { ...item, available: false }, owner);
    expect(toggled.modifiers).toEqual(item.modifiers);

    const changed = await updateItem(
      item.id,
      { ...item, modifiers: [{ ...two, priceKurus: 250 }, extra('Three')] },
      owner,
    );
    expect(changed.modifiers.map((m) => m.nameEn)).toEqual(['Two', 'Three']);
    expect(changed.modifiers[0]).toMatchObject({ id: two.id, priceKurus: 250 });
    expect(changed.modifiers.some((m) => m.id === one.id)).toBe(false);

    await expect(
      updateItem(item.id, { ...item, modifiers: [other.modifiers[0]] }, owner),
    ).rejects.toMatchObject({ code: 'MODIFIER_NOT_FOUND' });
    const stored = (await listItems()).items.find((i) => i.id === item.id);
    expect(stored?.modifiers).toEqual(changed.modifiers);
    await client.query(`DELETE FROM menu_items`);
  });

  it('seeds twice without changes and corrects only an untouched cauliflower', async () => {
    await demoData(client, {});
    await demoData(client, {});
    expect(await listStaff()).toHaveLength(2);

    const slug = 'crispy-cauliflower-harissa';
    const read = async () =>
      (await client.query(`SELECT dietary_tags, allergens FROM menu_items WHERE slug = $1`, [slug])).rows[0];
    const current = await read();
    expect(current.dietary_tags).not.toContain('vegan');
    expect(current.allergens).toContain('dairy');

    const restoreOldSeed = `UPDATE menu_items
      SET dietary_tags = '{vegan,spicy,gluten_free}', allergens = '{sesame}' WHERE slug = $1`;
    await client.query(restoreOldSeed, [slug]);
    await demoData(client, {});
    expect(await read()).toEqual(current);

    await client.query(restoreOldSeed, [slug]);
    await client.query(`UPDATE menu_items SET description_en = 'Dairy-free tahini' WHERE slug = $1`, [slug]);
    await demoData(client, {});
    expect((await read()).allergens).toEqual(['sesame']);
  });

  const tableByCode = async (code: string) => {
    const table = (await listTables()).tables.find((entry) => entry.code === code);
    if (!table) throw new Error(`No table ${code}`);
    return table;
  };
  const occupancyOf = async (code: string) => (await tableByCode(code)).occupancy;
  /** Staff open the table and a guest redeems the code. */
  const enter = async (tableCode: string) => {
    const { code } = await openTableVisit((await tableByCode(tableCode)).id, owner);
    const redeemed = await redeemVisitCode({ tableCode, code });
    if (!redeemed) throw new Error(`No grant for ${tableCode}`);
    return redeemed.token;
  };
  const placeOrder = async (tableCode: string, token: string) => {
    const item = await client.query(`SELECT id FROM menu_items WHERE slug = 'truffle-parmesan-fries'`);
    const items = [{ menuItemId: item.rows[0].id, quantity: 1, modifierIds: [] }];
    return (await createOrder({ tableCode, idempotencyKey: randomUUID(), items }, token)).order;
  };

  it('stores zones and counts tables with a served order as occupied', async () => {
    expect(await occupancyOf('T01')).toBe('occupied');
    expect(await occupancyOf('T02')).toBe('occupied');
    expect(await occupancyOf('T03')).toBe('available');

    const input = { code: 'T90', labelEn: 'T', labelTr: 'M', seats: 2, active: true };
    const table = await createTable({ ...input, zone: 'garden' }, owner);
    expect(table).toMatchObject({ zone: 'garden', occupancy: 'available' });
    expect((await updateTable(table.id, input, owner)).zone).toBe('garden');
    expect((await updateTable(table.id, { ...input, zone: 'main_hall' }, owner)).zone).toBe('main_hall');
    expect((await getPublicMenu('t06')).table?.zone).toBe('garden');

    const overview = await getAdminOverview();
    expect(overview).toMatchObject({
      tablesOccupied: 3,
      tablesTotal: 7,
      openWaiterCallCount: 1,
      openCallCounts: { waiter: 1, bill: 0 },
    });
    expect(overview.itemsAvailable).toBe(overview.itemsTotal);
  });

  it('keeps a table occupied until its bill is resolved', async () => {
    const guest = await enter('T03');
    const order = await placeOrder('T03', guest);
    expect(await occupancyOf('T03')).toBe('occupied');

    // Paying early does not end the visit while the kitchen still cooks.
    const early = await createWaiterCall({ tableCode: 'T03', kind: 'bill' }, guest);
    expect(await occupancyOf('T03')).toBe('bill_requested');
    await resolveWaiterCall(early.id, 'resolved', owner);
    expect(await occupancyOf('T03')).toBe('occupied');

    await updateOrderStatus(order.id, 'served', owner);
    expect(await occupancyOf('T03')).toBe('occupied');
    const waiter = await createWaiterCall({ tableCode: 'T03', kind: 'waiter' }, guest);
    await resolveWaiterCall(waiter.id, 'resolved', owner);
    expect(await occupancyOf('T03')).toBe('occupied');

    const bill = await createWaiterCall({ tableCode: 'T03', kind: 'bill' }, guest);
    await resolveWaiterCall(bill.id, 'acknowledged', owner);
    expect(await occupancyOf('T03')).toBe('bill_requested');
    await resolveWaiterCall(bill.id, 'resolved', owner);
    expect(await occupancyOf('T03')).toBe('available');

    // The next guests keep the table when the old call is resolved again.
    const next = await placeOrder('T03', await enter('T03'));
    await updateOrderStatus(next.id, 'served', owner);
    await resolveWaiterCall(bill.id, 'resolved', owner);
    expect(await occupancyOf('T03')).toBe('occupied');
    // The open visit keeps the table even when its only order is cancelled.
    await updateOrderStatus(next.id, 'cancelled', owner);
    expect(await occupancyOf('T03')).toBe('occupied');
  });

  it('lets an admin correct the status by hand', async () => {
    const save = async (code: string, occupancy?: TableOccupancy) => {
      const table = await tableByCode(code);
      return (await updateTable(table.id, { ...table, occupancy }, owner)).occupancy;
    };
    const before = (await getAdminOverview()).tablesOccupied;
    expect(await save('T01')).toBe('occupied');
    expect(await save('T01', 'available')).toBe('available');
    expect((await getAdminOverview()).tablesOccupied).toBe(before - 1);

    expect(await save('T01', 'occupied')).toBe('occupied');
    expect(await save('T01')).toBe('occupied');
    expect(await save('T01', 'bill_requested')).toBe('bill_requested');
    expect(await save('T01', 'available')).toBe('available');
    const guest = await enter('T01');
    await placeOrder('T01', guest);
    expect(await occupancyOf('T01')).toBe('occupied');

    // An open bill call gives way to the admin's choice.
    await createWaiterCall({ tableCode: 'T01', kind: 'bill' }, guest);
    expect(await save('T01', 'occupied')).toBe('occupied');
    await createWaiterCall({ tableCode: 'T01', kind: 'bill' }, guest);
    expect(await save('T01', 'available')).toBe('available');
    expect((await getAdminOverview()).openCallCounts.bill).toBe(0);

    const table = await tableByCode('T01');
    await expect(
      updateTable(table.id, { ...table, occupancy: 'reserved' as TableOccupancy }, owner),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_OCCUPANCY' });
    const audit = await client.query(
      `SELECT 1 FROM admin_audit WHERE entity_type = 'table' AND details->>'occupancy' = 'available'`,
    );
    expect(audit.rows).toHaveLength(3);
  });

  it('releases tables with only old served orders when the visit columns are added', async () => {
    const sql = readFileSync(join(process.cwd(), 'db/migrations/0007_table_visits.sql'), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(`UPDATE orders SET status = 'served' WHERE table_code = 'T01'`);
      await client.query(`UPDATE orders SET status = 'preparing' WHERE table_code = 'T04'`);
      await client.query(`UPDATE restaurant_tables SET released_at = NULL`);
      await client.query(sql);
      const res = await client.query(
        `SELECT t.code, COUNT(o.id)::int AS visit_orders
         FROM restaurant_tables t
         LEFT JOIN orders o ON o.table_id = t.id AND o.created_at > t.released_at
         WHERE t.code IN ('T01', 'T04')
         GROUP BY t.code ORDER BY t.code`,
      );
      expect(res.rows).toEqual([
        { code: 'T01', visit_orders: 0 },
        { code: 'T04', visit_orders: 1 },
      ]);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('counts today by Istanbul time', async () => {
    await client.query(`DELETE FROM orders`);
    const item = (await client.query(`SELECT id FROM menu_items WHERE slug = 'vega-double-smash'`)).rows[0];
    const orders: Array<[string, string, number]> = [
      ['late-yesterday', '-1 minute', 9],
      ['after-midnight', '1 minute', 1],
      ['noon', '12 hours', 2],
    ];
    for (const [key, offset, quantity] of orders) {
      await client.query(
        `WITH placed AS (
           INSERT INTO orders (order_number, table_id, table_code, table_label_en, table_label_tr,
                               status, total_kurus, idempotency_key, created_at)
           SELECT $1::text, id, code, label_en, label_tr, 'served', $3::int * 100, $1::text,
                  (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') + $2::interval)
                    AT TIME ZONE 'Europe/Istanbul'
           FROM restaurant_tables WHERE code = 'T01'
           RETURNING id
         )
         INSERT INTO order_items (order_id, menu_item_id, name_en, name_tr, unit_price_kurus,
                                  quantity, line_total_kurus)
         SELECT id, $4::int, 'Burger', 'Burger', 100, $3::int, $3::int * 100 FROM placed`,
        [key, offset, quantity, item.id],
      );
    }

    const overview = await getAdminOverview();
    expect(overview.todayOrderCount).toBe(2);
    expect(overview.todayRevenueKurus).toBe(300);
    expect(overview.hourlyOrders.filter((entry) => entry.count > 0)).toEqual([
      { hour: 0, count: 1 },
      { hour: 12, count: 1 },
    ]);
    expect(overview.topItems).toMatchObject([{ menuItemId: item.id, quantitySold: 3 }]);

    await client.query(`DELETE FROM orders WHERE order_number <> 'late-yesterday'`);
    expect((await getAdminOverview()).topItems).toEqual([]);
  });
});
