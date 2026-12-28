import type {
  AdminOverviewResponse,
  AdminTableDto,
  AllergenCode,
  DietaryTag,
  MenuCategoryDto,
  MenuItemDto,
  MenuModifierDto,
  OpenTableVisitResponse,
  OrderDto,
  OrderItemDto,
  OrderStatus,
  StaffUserDto,
  TableOccupancy,
  TableZone,
  UpsertCategoryRequest,
  UpsertMenuItemRequest,
  UpsertTableRequest,
  WaiterCallKind,
} from '@/lib/contract';
import type { PoolClient } from 'pg';
import { RESTAURANT_TIME_ZONE } from '@/lib/contract';
import { db } from '@/lib/db';
import { appUrl } from '@/lib/env';
import {
  mapCategoryRow,
  mapItemRow,
  mapModifierRow,
  mapTableRow,
  type ModifierRow,
  type TableRow,
} from './menu';
import { recordStaffAudit } from './audit';
import { hasStaffRoleInTx, type TxClient } from './auth';
import {
  mapOrderItemRow,
  mapOrderRow,
  mapWaiterCallRow,
  type OrderItemRow,
  type OrderRow,
  type WaiterCallRow,
} from './orders';
import {
  isTableOccupancy,
  lockTableInTx,
  setTableOccupancyInTx,
  TABLE_OCCUPANCY_SQL,
} from './table-status';
import { issueVisitCodeInTx } from './visits';

const VALID_DIETARY_TAGS: readonly DietaryTag[] = ['vegan', 'vegetarian', 'gluten_free', 'spicy'];
const VALID_ALLERGENS: readonly AllergenCode[] = ['gluten', 'dairy', 'nuts', 'eggs', 'soy', 'sesame'];
const VALID_ZONES: readonly TableZone[] = ['main_hall', 'garden'];

const ADMIN_TABLE_COLUMNS = `t.id, t.code, t.label_en, t.label_tr, t.seats, t.zone, t.active,
  ${TABLE_OCCUPANCY_SQL} AS occupancy`;

type AdminTableRow = TableRow & { occupancy: TableOccupancy };

function mapAdminTableRow(row: AdminTableRow): AdminTableDto {
  return { ...mapTableRow(row), occupancy: row.occupancy };
}

export class AdminServiceError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isPgCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === code;
}

export async function requireAdminInTx(client: TxClient, actor: StaffUserDto): Promise<void> {
  if (!(await hasStaffRoleInTx(client, actor.id, ['admin']))) {
    throw new AdminServiceError(403, 'Forbidden: admin role required', 'FORBIDDEN');
  }
}

function sanitizeSlug(raw: unknown, field = 'slug'): string {
  if (typeof raw !== 'string') {
    throw new AdminServiceError(400, `${field} is required`, 'INVALID_INPUT');
  }
  const slug = raw.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) {
    throw new AdminServiceError(400, `${field} must be lowercase letters, digits, or dashes`, 'INVALID_SLUG');
  }
  return slug;
}

function sanitizeText(raw: unknown, field: string, maxLen = 200, required = true): string {
  if (typeof raw !== 'string') {
    if (!required) return '';
    throw new AdminServiceError(400, `${field} is required`, 'INVALID_INPUT');
  }
  const trimmed = raw.trim();
  if (required && trimmed.length === 0) {
    throw new AdminServiceError(400, `${field} cannot be empty`, 'INVALID_INPUT');
  }
  return trimmed.slice(0, maxLen);
}

export function sanitizePhotoUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 500);
  if (!trimmed) return '';
  if (trimmed.includes('\\') || trimmed.startsWith('//')) {
    throw new AdminServiceError(400, 'photoUrl must be a relative path or http(s) URL', 'INVALID_PHOTO_URL');
  }
  if (trimmed.startsWith('/')) {
    try {
      const parsed = new URL(trimmed, 'https://localhost');
      if (parsed.origin !== 'https://localhost') {
        throw new AdminServiceError(400, 'photoUrl must be a relative path or http(s) URL', 'INVALID_PHOTO_URL');
      }
      return `${parsed.pathname}${parsed.search}`;
    } catch {
      throw new AdminServiceError(400, 'photoUrl must be a relative path or http(s) URL', 'INVALID_PHOTO_URL');
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // fall through
  }
  throw new AdminServiceError(400, 'photoUrl must be a relative path or http(s) URL', 'INVALID_PHOTO_URL');
}

export async function getAdminOverview(): Promise<AdminOverviewResponse> {
  const pool = db();

  const dayRes = await pool.query<{ day_start: Date }>(
    `SELECT DATE_TRUNC('day', NOW() AT TIME ZONE $1::text) AT TIME ZONE $1::text AS day_start`,
    [RESTAURANT_TIME_ZONE],
  );
  const dayStart = dayRes.rows[0].day_start;

  const summaryRes = await pool.query<{
    today_orders: string;
    today_revenue: string;
    active_orders: string;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE created_at >= $1::timestamptz AND status <> 'cancelled')::text AS today_orders,
       COALESCE(SUM(total_kurus) FILTER (WHERE created_at >= $1::timestamptz AND status <> 'cancelled'), 0)::text AS today_revenue,
       COUNT(*) FILTER (WHERE status IN ('pending', 'preparing', 'ready'))::text AS active_orders
     FROM orders`,
    [dayStart],
  );
  const summary = summaryRes.rows[0];

  const statusRes = await pool.query<{ status: OrderStatus; cnt: string }>(
    `SELECT status, COUNT(*)::text AS cnt FROM orders GROUP BY status`,
  );
  const statusCounts: Record<OrderStatus, number> = {
    pending: 0,
    preparing: 0,
    ready: 0,
    served: 0,
    cancelled: 0,
  };
  for (const row of statusRes.rows) {
    if (row.status in statusCounts) {
      statusCounts[row.status] = Number.parseInt(row.cnt, 10) || 0;
    }
  }

  const hourlyRes = await pool.query<{ hour: number; cnt: string }>(
    `SELECT EXTRACT(HOUR FROM created_at AT TIME ZONE $2::text)::int AS hour, COUNT(*)::text AS cnt
     FROM orders
     WHERE created_at >= $1::timestamptz AND status <> 'cancelled'
     GROUP BY 1
     ORDER BY 1`,
    [dayStart, RESTAURANT_TIME_ZONE],
  );
  const hourlyMap = new Map<number, number>();
  for (const row of hourlyRes.rows) {
    hourlyMap.set(Number(row.hour), Number.parseInt(row.cnt, 10) || 0);
  }
  const hourlyOrders = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: hourlyMap.get(hour) ?? 0,
  }));

  const openCallsRes = await pool.query<WaiterCallRow>(
    `SELECT id, table_code, table_label_en, table_label_tr, kind, status, note, created_at, resolved_at
     FROM waiter_calls
     WHERE status IN ('open', 'acknowledged')
     ORDER BY created_at DESC
     LIMIT 50`,
  );

  const callCountRes = await pool.query<{ kind: WaiterCallKind; cnt: string }>(
    `SELECT kind, COUNT(*)::text AS cnt
     FROM waiter_calls
     WHERE status IN ('open', 'acknowledged')
     GROUP BY kind`,
  );
  const openCallCounts: Record<WaiterCallKind, number> = { waiter: 0, bill: 0 };
  for (const row of callCountRes.rows) {
    openCallCounts[row.kind] = Number.parseInt(row.cnt, 10) || 0;
  }

  const floorRes = await pool.query<{
    tables_total: string;
    tables_occupied: string;
    items_total: string;
    items_available: string;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM restaurant_tables t WHERE t.active)::text AS tables_total,
       (SELECT COUNT(*) FROM restaurant_tables t
        WHERE t.active AND ${TABLE_OCCUPANCY_SQL} <> 'available')::text AS tables_occupied,
       (SELECT COUNT(*) FROM menu_items)::text AS items_total,
       (SELECT COUNT(*) FROM menu_items WHERE available)::text AS items_available`,
  );
  const floor = floorRes.rows[0];

  const topItemsRes = await pool.query<{
    menu_item_id: number;
    name_en: string;
    name_tr: string;
    qty_sold: string;
    revenue: string;
  }>(
    `SELECT oi.menu_item_id,
            MAX(oi.name_en) AS name_en,
            MAX(oi.name_tr) AS name_tr,
            SUM(oi.quantity)::text AS qty_sold,
            SUM(oi.line_total_kurus)::text AS revenue
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.status <> 'cancelled' AND o.created_at >= $1::timestamptz
     GROUP BY oi.menu_item_id
     ORDER BY SUM(oi.quantity) DESC, SUM(oi.line_total_kurus) DESC
     LIMIT 6`,
    [dayStart],
  );

  const recentOrdersRes = await pool.query<OrderRow>(
    `SELECT id, order_number, table_code, table_label_en, table_label_tr,
            status, total_kurus, notes, created_at, updated_at
     FROM orders
     ORDER BY created_at DESC
     LIMIT 12`,
  );

  const orderIds = recentOrdersRes.rows.map((r) => r.id);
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

  const recentOrders: OrderDto[] = recentOrdersRes.rows.map((row) =>
    mapOrderRow(row, itemsByOrder.get(row.id) ?? []),
  );

  return {
    todayOrderCount: Number.parseInt(summary?.today_orders ?? '0', 10) || 0,
    todayRevenueKurus: Number.parseInt(summary?.today_revenue ?? '0', 10) || 0,
    activeOrderCount: Number.parseInt(summary?.active_orders ?? '0', 10) || 0,
    openWaiterCallCount: openCallCounts.waiter + openCallCounts.bill,
    openCallCounts,
    tablesOccupied: Number.parseInt(floor?.tables_occupied ?? '0', 10) || 0,
    tablesTotal: Number.parseInt(floor?.tables_total ?? '0', 10) || 0,
    itemsAvailable: Number.parseInt(floor?.items_available ?? '0', 10) || 0,
    itemsTotal: Number.parseInt(floor?.items_total ?? '0', 10) || 0,
    statusCounts,
    hourlyOrders,
    topItems: topItemsRes.rows.map((r) => ({
      menuItemId: r.menu_item_id,
      nameEn: r.name_en,
      nameTr: r.name_tr,
      quantitySold: Number.parseInt(r.qty_sold, 10) || 0,
      revenueKurus: Number.parseInt(r.revenue, 10) || 0,
    })),
    recentOrders,
    openCalls: openCallsRes.rows.map(mapWaiterCallRow),
  };
}

export async function listCategories(): Promise<MenuCategoryDto[]> {
  const res = await db().query<{
    id: number;
    slug: string;
    name_en: string;
    name_tr: string;
    sort_order: number;
    active: boolean;
  }>(
    `SELECT id, slug, name_en, name_tr, sort_order, active
     FROM menu_categories
     ORDER BY sort_order ASC, id ASC
     LIMIT 200`,
  );
  return res.rows.map(mapCategoryRow);
}

export async function createCategory(
  input: UpsertCategoryRequest,
  actor: StaffUserDto,
): Promise<MenuCategoryDto> {
  const slug = sanitizeSlug(input.slug);
  const nameEn = sanitizeText(input.nameEn, 'nameEn', 120);
  const nameTr = sanitizeText(input.nameTr, 'nameTr', 120);
  const sortOrder = Number.isInteger(input.sortOrder) ? input.sortOrder : 0;
  const active = Boolean(input.active ?? true);

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const res = await client.query<{
      id: number;
      slug: string;
      name_en: string;
      name_tr: string;
      sort_order: number;
      active: boolean;
    }>(
      `INSERT INTO menu_categories (slug, name_en, name_tr, sort_order, active)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, slug, name_en, name_tr, sort_order, active`,
      [slug, nameEn, nameTr, sortOrder, active],
    );
    const category = mapCategoryRow(res.rows[0]);
    await recordStaffAudit(client, actor, 'create', 'category', category.id, category.nameEn, { slug });
    await client.query('COMMIT');
    return category;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23505')) {
      throw new AdminServiceError(409, 'A category with this slug already exists', 'DUPLICATE_SLUG');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function updateCategory(
  id: number,
  input: UpsertCategoryRequest,
  actor: StaffUserDto,
): Promise<MenuCategoryDto> {
  const slug = sanitizeSlug(input.slug);
  const nameEn = sanitizeText(input.nameEn, 'nameEn', 120);
  const nameTr = sanitizeText(input.nameTr, 'nameTr', 120);
  const sortOrder = Number.isInteger(input.sortOrder) ? input.sortOrder : 0;
  const active = Boolean(input.active);

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const res = await client.query<{
      id: number;
      slug: string;
      name_en: string;
      name_tr: string;
      sort_order: number;
      active: boolean;
    }>(
      `UPDATE menu_categories
       SET slug = $1, name_en = $2, name_tr = $3, sort_order = $4, active = $5, updated_at = NOW()
       WHERE id = $6
       RETURNING id, slug, name_en, name_tr, sort_order, active`,
      [slug, nameEn, nameTr, sortOrder, active, id],
    );
    if (res.rows.length === 0) {
      throw new AdminServiceError(404, 'Category not found', 'CATEGORY_NOT_FOUND');
    }
    const category = mapCategoryRow(res.rows[0]);
    await recordStaffAudit(client, actor, 'update', 'category', category.id, category.nameEn, {
      slug,
      active,
    });
    await client.query('COMMIT');
    return category;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23505')) {
      throw new AdminServiceError(409, 'A category with this slug already exists', 'DUPLICATE_SLUG');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteCategory(id: number, actor: StaffUserDto): Promise<void> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const res = await client.query<{ id: number; slug: string; name_en: string }>(
      `DELETE FROM menu_categories WHERE id = $1 RETURNING id, slug, name_en`,
      [id],
    );
    if (res.rows.length === 0) {
      await client.query('ROLLBACK');
      throw new AdminServiceError(404, 'Category not found', 'CATEGORY_NOT_FOUND');
    }
    const removed = res.rows[0];
    await recordStaffAudit(client, actor, 'delete', 'category', removed.id, removed.name_en, {
      slug: removed.slug,
    });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23503')) {
      throw new AdminServiceError(409, 'Cannot delete category that still has menu items', 'CATEGORY_IN_USE');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function listItems(): Promise<{ items: MenuItemDto[]; categories: MenuCategoryDto[] }> {
  const pool = db();
  const categories = await listCategories();

  const itemRes = await pool.query<{
    id: number;
    category_id: number;
    slug: string;
    name_en: string;
    name_tr: string;
    description_en: string;
    description_tr: string;
    price_kurus: number;
    photo_url: string;
    dietary_tags: string[];
    allergens: string[];
    available: boolean;
    sort_order: number;
  }>(
    `SELECT id, category_id, slug, name_en, name_tr, description_en, description_tr,
            price_kurus, photo_url, dietary_tags, allergens, available, sort_order
     FROM menu_items
     ORDER BY sort_order ASC, id ASC
     LIMIT 500`,
  );

  const itemIds = itemRes.rows.map((r) => r.id);
  const modifiersByItem = new Map<number, MenuModifierDto[]>();

  if (itemIds.length > 0) {
    const modRes = await pool.query<{
      id: number;
      item_id: number;
      name_en: string;
      name_tr: string;
      price_kurus: number;
      is_default: boolean;
    }>(
      `SELECT id, item_id, name_en, name_tr, price_kurus, is_default
       FROM menu_modifiers
       WHERE item_id = ANY($1::int[])
       ORDER BY id ASC`,
      [itemIds],
    );
    for (const row of modRes.rows) {
      const list = modifiersByItem.get(row.item_id) ?? [];
      list.push(mapModifierRow(row));
      modifiersByItem.set(row.item_id, list);
    }
  }

  return {
    items: itemRes.rows.map((row) => mapItemRow(row, modifiersByItem.get(row.id) ?? [])),
    categories,
  };
}

interface ModifierData {
  id?: number;
  nameEn: string;
  nameTr: string;
  priceKurus: number;
  isDefault: boolean;
}

async function insertModifier(
  client: PoolClient,
  itemId: number,
  mod: ModifierData,
): Promise<MenuModifierDto> {
  const res = await client.query<ModifierRow>(
    `INSERT INTO menu_modifiers (item_id, name_en, name_tr, price_kurus, is_default)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, item_id, name_en, name_tr, price_kurus, is_default`,
    [itemId, mod.nameEn, mod.nameTr, mod.priceKurus, mod.isDefault],
  );
  return mapModifierRow(res.rows[0]);
}

/**
 * Brings an item's modifiers to the given list and keeps the id of every one
 * that stays: guests hold these ids in their carts.
 */
async function syncModifiers(
  client: PoolClient,
  itemId: number,
  modifiers: ModifierData[],
): Promise<MenuModifierDto[]> {
  const existing = await client.query<{ id: number }>(
    `SELECT id FROM menu_modifiers WHERE item_id = $1 FOR UPDATE`,
    [itemId],
  );
  const existingIds = new Set(existing.rows.map((row) => row.id));
  const keptIds = modifiers.flatMap((mod) => (mod.id === undefined ? [] : [mod.id]));
  if (keptIds.some((modId) => !existingIds.has(modId))) {
    throw new AdminServiceError(
      409,
      'A modifier no longer belongs to this item; reload and try again',
      'MODIFIER_NOT_FOUND',
    );
  }
  await client.query(
    `DELETE FROM menu_modifiers WHERE item_id = $1 AND NOT (id = ANY($2::int[]))`,
    [itemId, keptIds],
  );

  const saved: MenuModifierDto[] = [];
  for (const mod of modifiers) {
    if (mod.id === undefined) {
      saved.push(await insertModifier(client, itemId, mod));
      continue;
    }
    const res = await client.query<ModifierRow>(
      `UPDATE menu_modifiers
       SET name_en = $1, name_tr = $2, price_kurus = $3, is_default = $4
       WHERE id = $5 AND item_id = $6
       RETURNING id, item_id, name_en, name_tr, price_kurus, is_default`,
      [mod.nameEn, mod.nameTr, mod.priceKurus, mod.isDefault, mod.id, itemId],
    );
    saved.push(mapModifierRow(res.rows[0]));
  }
  return saved.sort((a, b) => a.id - b.id);
}

function validateItemInput(input: UpsertMenuItemRequest) {
  if (!Number.isInteger(input.categoryId) || input.categoryId <= 0) {
    throw new AdminServiceError(400, 'Valid categoryId is required', 'INVALID_CATEGORY');
  }
  const slug = sanitizeSlug(input.slug);
  const nameEn = sanitizeText(input.nameEn, 'nameEn', 150);
  const nameTr = sanitizeText(input.nameTr, 'nameTr', 150);
  const descriptionEn = sanitizeText(input.descriptionEn, 'descriptionEn', 500, false);
  const descriptionTr = sanitizeText(input.descriptionTr, 'descriptionTr', 500, false);
  if (!Number.isInteger(input.priceKurus) || input.priceKurus <= 0) {
    throw new AdminServiceError(400, 'priceKurus must be a positive integer', 'INVALID_PRICE');
  }
  const photoUrl = sanitizePhotoUrl(input.photoUrl);
  const dietaryTags = Array.isArray(input.dietaryTags)
    ? input.dietaryTags.filter((t): t is DietaryTag => (VALID_DIETARY_TAGS as readonly string[]).includes(t))
    : [];
  const allergens = Array.isArray(input.allergens)
    ? input.allergens.filter((a): a is AllergenCode => (VALID_ALLERGENS as readonly string[]).includes(a))
    : [];
  const available = Boolean(input.available ?? true);
  const sortOrder = Number.isInteger(input.sortOrder) ? input.sortOrder : 0;

  const rawModifiers = Array.isArray(input.modifiers) ? input.modifiers : [];
  if (rawModifiers.length > 30) {
    throw new AdminServiceError(400, 'Too many modifiers', 'TOO_MANY_MODIFIERS');
  }
  const seenModifierIds = new Set<number>();
  const modifiers = rawModifiers.map((mod): ModifierData => {
    const modId = mod.id ?? undefined;
    if (modId !== undefined) {
      if (!Number.isInteger(modId) || modId <= 0 || seenModifierIds.has(modId)) {
        throw new AdminServiceError(400, 'Modifier id is not valid', 'INVALID_INPUT');
      }
      seenModifierIds.add(modId);
    }
    const modNameEn = sanitizeText(mod.nameEn, 'modifier.nameEn', 100);
    const modNameTr = sanitizeText(mod.nameTr, 'modifier.nameTr', 100);
    if (!Number.isInteger(mod.priceKurus) || mod.priceKurus < 0) {
      throw new AdminServiceError(400, 'Modifier priceKurus must be >= 0', 'INVALID_PRICE');
    }
    return {
      id: modId,
      nameEn: modNameEn,
      nameTr: modNameTr,
      priceKurus: mod.priceKurus,
      isDefault: Boolean(mod.isDefault),
    };
  });

  return {
    categoryId: input.categoryId,
    slug,
    nameEn,
    nameTr,
    descriptionEn,
    descriptionTr,
    priceKurus: input.priceKurus,
    photoUrl,
    dietaryTags,
    allergens,
    available,
    sortOrder,
    modifiers,
  };
}

export async function createItem(
  input: UpsertMenuItemRequest,
  actor: StaffUserDto,
): Promise<MenuItemDto> {
  const data = validateItemInput(input);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const itemRes = await client.query<{
      id: number;
      category_id: number;
      slug: string;
      name_en: string;
      name_tr: string;
      description_en: string;
      description_tr: string;
      price_kurus: number;
      photo_url: string;
      dietary_tags: string[];
      allergens: string[];
      available: boolean;
      sort_order: number;
    }>(
      `INSERT INTO menu_items (
        category_id, slug, name_en, name_tr, description_en, description_tr,
        price_kurus, photo_url, dietary_tags, allergens, available, sort_order
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING id, category_id, slug, name_en, name_tr, description_en, description_tr,
                price_kurus, photo_url, dietary_tags, allergens, available, sort_order`,
      [
        data.categoryId,
        data.slug,
        data.nameEn,
        data.nameTr,
        data.descriptionEn,
        data.descriptionTr,
        data.priceKurus,
        data.photoUrl,
        data.dietaryTags,
        data.allergens,
        data.available,
        data.sortOrder,
      ],
    );
    const item = itemRes.rows[0];
    const mods: MenuModifierDto[] = [];
    for (const mod of data.modifiers) {
      mods.push(await insertModifier(client, item.id, mod));
    }
    const created = mapItemRow(item, mods);
    await recordStaffAudit(client, actor, 'create', 'item', created.id, created.nameEn, {
      slug: created.slug,
      priceKurus: created.priceKurus,
      available: created.available,
    });
    await client.query('COMMIT');
    return created;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23505')) {
      throw new AdminServiceError(409, 'A menu item with this slug already exists', 'DUPLICATE_SLUG');
    }
    if (isPgCode(err, '23503')) {
      throw new AdminServiceError(400, 'Referenced category does not exist', 'INVALID_CATEGORY');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function updateItem(
  id: number,
  input: UpsertMenuItemRequest,
  actor: StaffUserDto,
): Promise<MenuItemDto> {
  const data = validateItemInput(input);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const itemRes = await client.query<{
      id: number;
      category_id: number;
      slug: string;
      name_en: string;
      name_tr: string;
      description_en: string;
      description_tr: string;
      price_kurus: number;
      photo_url: string;
      dietary_tags: string[];
      allergens: string[];
      available: boolean;
      sort_order: number;
    }>(
      `UPDATE menu_items
       SET category_id = $1, slug = $2, name_en = $3, name_tr = $4,
           description_en = $5, description_tr = $6, price_kurus = $7,
           photo_url = $8, dietary_tags = $9, allergens = $10,
           available = $11, sort_order = $12, updated_at = NOW()
       WHERE id = $13
       RETURNING id, category_id, slug, name_en, name_tr, description_en, description_tr,
                 price_kurus, photo_url, dietary_tags, allergens, available, sort_order`,
      [
        data.categoryId,
        data.slug,
        data.nameEn,
        data.nameTr,
        data.descriptionEn,
        data.descriptionTr,
        data.priceKurus,
        data.photoUrl,
        data.dietaryTags,
        data.allergens,
        data.available,
        data.sortOrder,
        id,
      ],
    );
    if (itemRes.rows.length === 0) {
      await client.query('ROLLBACK');
      throw new AdminServiceError(404, 'Menu item not found', 'ITEM_NOT_FOUND');
    }

    const mods = await syncModifiers(client, id, data.modifiers);
    const updated = mapItemRow(itemRes.rows[0], mods);
    await recordStaffAudit(client, actor, 'update', 'item', updated.id, updated.nameEn, {
      slug: updated.slug,
      priceKurus: updated.priceKurus,
      available: updated.available,
    });
    await client.query('COMMIT');
    return updated;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23505')) {
      throw new AdminServiceError(409, 'A menu item with this slug already exists', 'DUPLICATE_SLUG');
    }
    if (isPgCode(err, '23503')) {
      throw new AdminServiceError(400, 'Referenced category does not exist', 'INVALID_CATEGORY');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteItem(id: number, actor: StaffUserDto): Promise<void> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const res = await client.query<{ id: number; slug: string; name_en: string }>(
      `DELETE FROM menu_items WHERE id = $1 RETURNING id, slug, name_en`,
      [id],
    );
    if (res.rows.length === 0) {
      await client.query('ROLLBACK');
      throw new AdminServiceError(404, 'Menu item not found', 'ITEM_NOT_FOUND');
    }
    const removed = res.rows[0];
    await recordStaffAudit(client, actor, 'delete', 'item', removed.id, removed.name_en, {
      slug: removed.slug,
    });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23503')) {
      throw new AdminServiceError(
        409,
        'Cannot delete menu item that appears in existing orders; mark it unavailable instead',
        'ITEM_IN_USE',
      );
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function listTables(): Promise<{ tables: AdminTableDto[]; appUrl: string }> {
  const res = await db().query<AdminTableRow>(
    `SELECT ${ADMIN_TABLE_COLUMNS}
     FROM restaurant_tables t
     ORDER BY t.code ASC, t.id ASC
     LIMIT 200`,
  );
  let publicUrl = 'http://localhost:3000';
  try {
    publicUrl = appUrl().origin;
  } catch {
    // fallback if APP_URL is not set in unit tests
  }
  return { tables: res.rows.map(mapAdminTableRow), appUrl: publicUrl };
}

function validateTableInput(input: UpsertTableRequest) {
  const code = sanitizeText(input.code, 'code', 32).toUpperCase();
  if (!/^[A-Z0-9_-]{1,32}$/.test(code)) {
    throw new AdminServiceError(400, 'Table code must be alphanumeric (e.g. T01)', 'INVALID_TABLE_CODE');
  }
  const labelEn = sanitizeText(input.labelEn, 'labelEn', 120);
  const labelTr = sanitizeText(input.labelTr, 'labelTr', 120);
  if (!Number.isInteger(input.seats) || input.seats <= 0 || input.seats > 50) {
    throw new AdminServiceError(400, 'Seats must be between 1 and 50', 'INVALID_SEATS');
  }
  const zone = input.zone ?? undefined;
  if (zone !== undefined && !VALID_ZONES.includes(zone)) {
    throw new AdminServiceError(400, 'Zone must be main_hall or garden', 'INVALID_ZONE');
  }
  const chosen = input.occupancy ?? undefined;
  if (chosen !== undefined && !isTableOccupancy(chosen)) {
    throw new AdminServiceError(
      400,
      'Occupancy must be available, occupied or bill_requested',
      'INVALID_OCCUPANCY',
    );
  }
  const active = Boolean(input.active ?? true);
  // A table that is switched off is always released in full, whatever status
  // came with it: no old bill call or order may count for its next guests.
  const occupancy: TableOccupancy | undefined = active ? chosen : 'available';
  return { code, labelEn, labelTr, seats: input.seats, zone, occupancy, active };
}

export async function createTable(
  input: UpsertTableRequest,
  actor: StaffUserDto,
): Promise<AdminTableDto> {
  const data = validateTableInput(input);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const res = await client.query<AdminTableRow>(
      `INSERT INTO restaurant_tables AS t (code, label_en, label_tr, seats, zone, active, manual_occupancy)
       VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7::text, 'available'))
       RETURNING ${ADMIN_TABLE_COLUMNS}`,
      [
        data.code,
        data.labelEn,
        data.labelTr,
        data.seats,
        data.zone ?? 'main_hall',
        data.active,
        data.occupancy ?? null,
      ],
    );
    const created = mapAdminTableRow(res.rows[0]);
    await recordStaffAudit(client, actor, 'create', 'table', created.id, created.labelEn, {
      code: created.code,
      seats: created.seats,
      zone: created.zone,
      active: created.active,
    });
    await client.query('COMMIT');
    return created;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23505')) {
      throw new AdminServiceError(409, 'A table with this code already exists', 'DUPLICATE_TABLE_CODE');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function updateTable(
  id: number,
  input: UpsertTableRequest,
  actor: StaffUserDto,
): Promise<AdminTableDto> {
  const data = validateTableInput(input);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    if (!(await lockTableInTx(client, id))) {
      throw new AdminServiceError(404, 'Table not found', 'TABLE_NOT_FOUND');
    }
    if (data.occupancy) {
      await setTableOccupancyInTx(client, id, data.occupancy);
    }
    const res = await client.query<AdminTableRow>(
      `UPDATE restaurant_tables AS t
       SET code = $1, label_en = $2, label_tr = $3, seats = $4,
           zone = COALESCE($5::text, t.zone), active = $6, updated_at = NOW()
       WHERE t.id = $7
       RETURNING ${ADMIN_TABLE_COLUMNS}`,
      [data.code, data.labelEn, data.labelTr, data.seats, data.zone ?? null, data.active, id],
    );
    const updated = mapAdminTableRow(res.rows[0]);
    await recordStaffAudit(client, actor, 'update', 'table', updated.id, updated.labelEn, {
      code: updated.code,
      seats: updated.seats,
      zone: updated.zone,
      active: updated.active,
      ...(data.occupancy ? { occupancy: updated.occupancy } : {}),
    });
    await client.query('COMMIT');
    return updated;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23505')) {
      throw new AdminServiceError(409, 'A table with this code already exists', 'DUPLICATE_TABLE_CODE');
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Opens the table for its guests, or keeps the open visit, and issues a new code. */
export async function openTableVisit(id: number, actor: StaffUserDto): Promise<OpenTableVisitResponse> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    if (!(await lockTableInTx(client, id))) {
      throw new AdminServiceError(404, 'Table not found', 'TABLE_NOT_FOUND');
    }
    // Set by hand even when an order already makes the table occupied, so that
    // cancelling that order cannot show a table with an open visit as free.
    const res = await client.query<AdminTableRow>(
      `UPDATE restaurant_tables AS t
       SET manual_occupancy = COALESCE(t.manual_occupancy, 'occupied')
       WHERE t.id = $1 AND t.active
       RETURNING ${ADMIN_TABLE_COLUMNS}`,
      [id],
    );
    if (res.rows.length === 0) {
      throw new AdminServiceError(409, 'An inactive table cannot be opened', 'TABLE_INACTIVE');
    }
    const table = mapAdminTableRow(res.rows[0]);
    const { visitId, opened, code, expiresAt } = await issueVisitCodeInTx(client, id);
    // The code itself stays out of the audit trail.
    await recordStaffAudit(client, actor, 'update', 'table', table.id, table.labelEn, {
      tableCode: table.code,
      visitId,
      visit: opened ? 'opened' : 'code_replaced',
    });
    await client.query('COMMIT');
    return { code, expiresAt, table };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteTable(id: number, actor: StaffUserDto): Promise<void> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const res = await client.query<{ id: number; code: string; label_en: string }>(
      `DELETE FROM restaurant_tables WHERE id = $1 RETURNING id, code, label_en`,
      [id],
    );
    if (res.rows.length === 0) {
      await client.query('ROLLBACK');
      throw new AdminServiceError(404, 'Table not found', 'TABLE_NOT_FOUND');
    }
    const removed = res.rows[0];
    await recordStaffAudit(client, actor, 'delete', 'table', removed.id, removed.label_en, {
      code: removed.code,
    });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AdminServiceError) throw err;
    if (isPgCode(err, '23503')) {
      throw new AdminServiceError(
        409,
        'Cannot delete table with existing orders or waiter calls; deactivate it instead',
        'TABLE_IN_USE',
      );
    }
    throw err;
  } finally {
    client.release();
  }
}
