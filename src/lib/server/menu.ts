import type {
  AllergenCode,
  DietaryTag,
  MenuCategoryDto,
  MenuItemDto,
  MenuModifierDto,
  MenuResponse,
  RestaurantTableDto,
  TableZone,
} from '@/lib/contract';
import { db } from '@/lib/db';

export interface TableRow {
  id: number;
  code: string;
  label_en: string;
  label_tr: string;
  seats: number;
  zone: TableZone;
  active: boolean;
}

interface CategoryRow {
  id: number;
  slug: string;
  name_en: string;
  name_tr: string;
  sort_order: number;
  active: boolean;
}

interface ItemRow {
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
}

export interface ModifierRow {
  id: number;
  item_id: number;
  name_en: string;
  name_tr: string;
  price_kurus: number;
  is_default: boolean;
}

export function mapTableRow(row: TableRow): RestaurantTableDto {
  return {
    id: row.id,
    code: row.code,
    labelEn: row.label_en,
    labelTr: row.label_tr,
    seats: row.seats,
    zone: row.zone,
    active: row.active,
  };
}

export function mapCategoryRow(row: CategoryRow): MenuCategoryDto {
  return {
    id: row.id,
    slug: row.slug,
    nameEn: row.name_en,
    nameTr: row.name_tr,
    sortOrder: row.sort_order,
    active: row.active,
  };
}

export function mapModifierRow(row: ModifierRow): MenuModifierDto {
  return {
    id: row.id,
    itemId: row.item_id,
    nameEn: row.name_en,
    nameTr: row.name_tr,
    priceKurus: row.price_kurus,
    isDefault: row.is_default,
  };
}

export function mapItemRow(row: ItemRow, modifiers: MenuModifierDto[]): MenuItemDto {
  return {
    id: row.id,
    categoryId: row.category_id,
    slug: row.slug,
    nameEn: row.name_en,
    nameTr: row.name_tr,
    descriptionEn: row.description_en,
    descriptionTr: row.description_tr,
    priceKurus: row.price_kurus,
    photoUrl: row.photo_url,
    dietaryTags: (row.dietary_tags ?? []) as DietaryTag[],
    allergens: (row.allergens ?? []) as AllergenCode[],
    available: row.available,
    sortOrder: row.sort_order,
    modifiers,
  };
}

export async function getPublicMenu(tableCode?: string | null): Promise<MenuResponse> {
  const pool = db();

  let table: RestaurantTableDto | null = null;
  if (tableCode && tableCode.trim()) {
    const tRes = await pool.query<TableRow>(
      `SELECT id, code, label_en, label_tr, seats, zone, active
       FROM restaurant_tables
       WHERE UPPER(code) = UPPER($1) AND active = TRUE
       LIMIT 1`,
      [tableCode.trim()],
    );
    if (tRes.rows[0]) {
      table = mapTableRow(tRes.rows[0]);
    }
  }

  const catRes = await pool.query<CategoryRow>(
    `SELECT id, slug, name_en, name_tr, sort_order, active
     FROM menu_categories
     WHERE active = TRUE
     ORDER BY sort_order ASC, id ASC
     LIMIT 200`,
  );
  const categories = catRes.rows.map(mapCategoryRow);

  const itemRes = await pool.query<ItemRow>(
    `SELECT i.id, i.category_id, i.slug, i.name_en, i.name_tr, i.description_en, i.description_tr,
            i.price_kurus, i.photo_url, i.dietary_tags, i.allergens, i.available, i.sort_order
     FROM menu_items i
     JOIN menu_categories c ON c.id = i.category_id
     WHERE c.active = TRUE
     ORDER BY i.sort_order ASC, i.id ASC
     LIMIT 500`,
  );

  const itemIds = itemRes.rows.map((r) => r.id);
  const modifiersByItem = new Map<number, MenuModifierDto[]>();

  if (itemIds.length > 0) {
    const modRes = await pool.query<ModifierRow>(
      `SELECT id, item_id, name_en, name_tr, price_kurus, is_default
       FROM menu_modifiers
       WHERE item_id = ANY($1::int[])
       ORDER BY id ASC`,
      [itemIds],
    );
    for (const modRow of modRes.rows) {
      const mapped = mapModifierRow(modRow);
      const list = modifiersByItem.get(mapped.itemId) ?? [];
      list.push(mapped);
      modifiersByItem.set(mapped.itemId, list);
    }
  }

  const items = itemRes.rows.map((row) => mapItemRow(row, modifiersByItem.get(row.id) ?? []));

  return {
    currency: 'TRY',
    taxInclusive: true,
    table,
    categories,
    items,
  };
}
