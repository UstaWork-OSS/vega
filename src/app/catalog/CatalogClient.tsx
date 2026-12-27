'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { DishPhoto } from '@/components/DishPhoto';
import { StaffShell } from '@/components/StaffShell';
import type {
  AllergenCode,
  DietaryTag,
  Locale,
  MenuCategoryDto,
  MenuItemDto,
  MenuModifierDto,
  StaffUserDto,
  UpsertModifierInput,
} from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { formatTry, readClientLocale, writeClientLocale } from '@/lib/i18n';
import { resolveStaffError } from '@/lib/staff-errors';
import { vegaClient } from '@/lib/vega-client';

const DIETARY_TAGS: DietaryTag[] = ['vegan', 'vegetarian', 'gluten_free', 'spicy'];
const ALLERGEN_CODES: AllergenCode[] = ['gluten', 'dairy', 'nuts', 'eggs', 'soy', 'sesame'];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `item-${Date.now()}`;
}

/** Keeps the extra's id, so guest carts that already hold it stay valid after a save. */
function toModifierInput(mod: MenuModifierDto): UpsertModifierInput {
  return {
    id: mod.id,
    nameEn: mod.nameEn,
    nameTr: mod.nameTr,
    priceKurus: mod.priceKurus,
    isDefault: mod.isDefault,
  };
}

export function CatalogClient() {
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>('en');
  const [user, setUser] = useState<StaffUserDto | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  const [categories, setCategories] = useState<MenuCategoryDto[]>([]);
  const [items, setItems] = useState<MenuItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [view, setView] = useState<'items' | 'categories'>('items');
  const [search, setSearch] = useState('');
  const [filterCatId, setFilterCatId] = useState<number | 'all'>('all');
  const [availableOnly, setAvailableOnly] = useState(false);

  // Item drawer state
  const [itemDrawerOpen, setItemDrawerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItemDto | null>(null);
  const [itemNameEn, setItemNameEn] = useState('');
  const [itemNameTr, setItemNameTr] = useState('');
  const [itemDescEn, setItemDescEn] = useState('');
  const [itemDescTr, setItemDescTr] = useState('');
  const [itemCatId, setItemCatId] = useState<number>(0);
  const [itemPriceTry, setItemPriceTry] = useState('100');
  const [itemPhotoUrl, setItemPhotoUrl] = useState('');
  const [itemDietary, setItemDietary] = useState<DietaryTag[]>([]);
  const [itemAllergens, setItemAllergens] = useState<AllergenCode[]>([]);
  const [itemAvailable, setItemAvailable] = useState(true);
  const [itemSortOrder, setItemSortOrder] = useState('1');
  const [itemModifiers, setItemModifiers] = useState<UpsertModifierInput[]>([]);
  const [savingItem, setSavingItem] = useState(false);

  // Category modal state
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<MenuCategoryDto | null>(null);
  const [catNameEn, setCatNameEn] = useState('');
  const [catNameTr, setCatNameTr] = useState('');
  const [catSortOrder, setCatSortOrder] = useState('1');
  const [catActive, setCatActive] = useState(true);
  const [savingCat, setSavingCat] = useState(false);

  const t = getDict(locale);

  useEffect(() => {
    Promise.resolve().then(() => setLocale(readClientLocale()));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await vegaClient.getItems();
      setItems(res.items);
      setCategories(res.categories);
      setError(null);
    } catch (err) {
      const current = readClientLocale();
      setError(resolveStaffError(err, current, getDict(current).catalog.loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    vegaClient
      .me()
      .then((res) => {
        if (res.user.role !== 'admin') {
          router.replace('/kds');
          return;
        }
        setUser(res.user);
        setAuthLoading(false);
        void loadCatalog();
      })
      .catch(() => {
        router.replace('/login?next=%2Fcatalog');
      });
  }, [loadCatalog, router]);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    writeClientLocale(next);
  }

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filterCatId !== 'all' && item.categoryId !== filterCatId) return false;
      if (availableOnly && !item.available) return false;
      if (q) {
        const hay = `${item.nameEn} ${item.nameTr} ${item.descriptionEn} ${item.descriptionTr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, filterCatId, availableOnly, search]);

  function openNewItemDrawer() {
    setEditingItem(null);
    setItemNameEn('');
    setItemNameTr('');
    setItemDescEn('');
    setItemDescTr('');
    setItemCatId(categories[0]?.id ?? 0);
    setItemPriceTry('185');
    setItemPhotoUrl('');
    setItemDietary([]);
    setItemAllergens([]);
    setItemAvailable(true);
    setItemSortOrder(String(items.length + 1));
    setItemModifiers([]);
    setItemDrawerOpen(true);
  }

  function openEditItemDrawer(item: MenuItemDto) {
    setEditingItem(item);
    setItemNameEn(item.nameEn);
    setItemNameTr(item.nameTr);
    setItemDescEn(item.descriptionEn);
    setItemDescTr(item.descriptionTr);
    setItemCatId(item.categoryId);
    setItemPriceTry(String(Math.round(item.priceKurus / 100)));
    setItemPhotoUrl(item.photoUrl);
    setItemDietary(item.dietaryTags);
    setItemAllergens(item.allergens);
    setItemAvailable(item.available);
    setItemSortOrder(String(item.sortOrder));
    setItemModifiers(item.modifiers.map(toModifierInput));
    setItemDrawerOpen(true);
  }

  async function handleToggleAvailable(item: MenuItemDto) {
    try {
      const res = await vegaClient.updateItem(item.id, {
        categoryId: item.categoryId,
        slug: item.slug,
        nameEn: item.nameEn,
        nameTr: item.nameTr,
        descriptionEn: item.descriptionEn,
        descriptionTr: item.descriptionTr,
        priceKurus: item.priceKurus,
        photoUrl: item.photoUrl,
        dietaryTags: item.dietaryTags,
        allergens: item.allergens,
        available: !item.available,
        sortOrder: item.sortOrder,
        modifiers: item.modifiers.map(toModifierInput),
      });
      setItems((prev) => prev.map((x) => (x.id === item.id ? res.item : x)));
      setToast(t.catalog.statusUpdated);
    } catch (err) {
      setToast(resolveStaffError(err, locale, t.catalog.updateError));
    }
  }

  async function handleSaveItem(e: FormEvent) {
    e.preventDefault();
    if (!itemNameEn.trim() || !itemNameTr.trim() || !itemCatId) return;
    const trimmedPhoto = itemPhotoUrl.trim();
    if (trimmedPhoto) {
      const isHttp = /^https?:\/\//i.test(trimmedPhoto);
      const isRootRelative = trimmedPhoto.startsWith('/');
      if (trimmedPhoto.includes('\\') || trimmedPhoto.startsWith('//') || (!isHttp && !isRootRelative)) {
        setToast(t.catalog.invalidPhotoUrl);
        return;
      }
    }
    setSavingItem(true);
    const priceKurus = Math.max(100, Math.round(Number(itemPriceTry) * 100));
    const payload = {
      categoryId: itemCatId,
      slug: editingItem ? editingItem.slug : slugify(itemNameEn),
      nameEn: itemNameEn.trim(),
      nameTr: itemNameTr.trim(),
      descriptionEn: itemDescEn.trim(),
      descriptionTr: itemDescTr.trim(),
      priceKurus,
      photoUrl: trimmedPhoto,
      dietaryTags: itemDietary,
      allergens: itemAllergens,
      available: itemAvailable,
      sortOrder: Math.max(1, Number(itemSortOrder) || 1),
      modifiers: itemModifiers.filter((m) => m.nameEn.trim() && m.nameTr.trim()),
    };

    try {
      if (editingItem) {
        const res = await vegaClient.updateItem(editingItem.id, payload);
        setItems((prev) => prev.map((x) => (x.id === editingItem.id ? res.item : x)));
        setToast(t.catalog.itemUpdated);
      } else {
        const res = await vegaClient.createItem(payload);
        setItems((prev) => [...prev, res.item]);
        setToast(t.catalog.itemCreated);
      }
      setItemDrawerOpen(false);
    } catch (err) {
      setToast(resolveStaffError(err, locale, t.catalog.saveItemError));
    } finally {
      setSavingItem(false);
    }
  }

  async function handleDeleteItem() {
    if (!editingItem) return;
    if (!window.confirm(t.catalog.confirmDeleteItem)) return;
    try {
      await vegaClient.deleteItem(editingItem.id);
      setItems((prev) => prev.filter((x) => x.id !== editingItem.id));
      setItemDrawerOpen(false);
      setToast(t.catalog.itemDeleted);
    } catch (err) {
      setToast(resolveStaffError(err, locale, t.catalog.deleteItemError));
    }
  }

  function openNewCategoryModal() {
    setEditingCat(null);
    setCatNameEn('');
    setCatNameTr('');
    setCatSortOrder(String(categories.length + 1));
    setCatActive(true);
    setCatModalOpen(true);
  }

  function openEditCategoryModal(cat: MenuCategoryDto) {
    setEditingCat(cat);
    setCatNameEn(cat.nameEn);
    setCatNameTr(cat.nameTr);
    setCatSortOrder(String(cat.sortOrder));
    setCatActive(cat.active);
    setCatModalOpen(true);
  }

  async function handleSaveCategory(e: FormEvent) {
    e.preventDefault();
    if (!catNameEn.trim() || !catNameTr.trim()) return;
    setSavingCat(true);
    const payload = {
      slug: editingCat ? editingCat.slug : slugify(catNameEn),
      nameEn: catNameEn.trim(),
      nameTr: catNameTr.trim(),
      sortOrder: Math.max(1, Number(catSortOrder) || 1),
      active: catActive,
    };
    try {
      if (editingCat) {
        const res = await vegaClient.updateCategory(editingCat.id, payload);
        setCategories((prev) => prev.map((c) => (c.id === editingCat.id ? res.category : c)));
        setToast(t.catalog.categoryUpdated);
      } else {
        const res = await vegaClient.createCategory(payload);
        setCategories((prev) => [...prev, res.category]);
        setToast(t.catalog.categoryCreated);
      }
      setCatModalOpen(false);
    } catch (err) {
      setToast(resolveStaffError(err, locale, t.catalog.saveCategoryError));
    } finally {
      setSavingCat(false);
    }
  }

  async function handleDeleteCategory(cat: MenuCategoryDto) {
    if (!window.confirm(t.catalog.confirmDeleteCategory)) return;
    try {
      await vegaClient.deleteCategory(cat.id);
      setCategories((prev) => prev.filter((c) => c.id !== cat.id));
      setToast(t.catalog.categoryDeleted);
    } catch (err) {
      setToast(resolveStaffError(err, locale, t.catalog.deleteCategoryError));
    }
  }

  if (authLoading || !user) {
    return <main id="main" className="content" aria-busy="true" />;
  }

  return (
    <StaffShell user={user} locale={locale} onLocaleChange={handleLocaleChange}>
      <header className="page-header">
        <div>
          <p className="eyebrow">{t.catalog.eyebrow}</p>
          <h1>{t.staff.catalog}</h1>
          <p>{t.catalog.subtitle}</p>
        </div>
        <div className="cluster">
          <button type="button" className="btn btn-secondary" onClick={openNewCategoryModal}>
            {t.catalog.newCategory}
          </button>
          <button type="button" className="btn btn-primary" onClick={openNewItemDrawer}>
            {t.catalog.newItem}
          </button>
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label={t.catalog.viewsAria}>
        <button
          type="button"
          className="tab"
          role="tab"
          aria-selected={view === 'items'}
          onClick={() => setView('items')}
        >
          <span>{t.catalog.tabItems}</span>
          <span className="count" style={{ marginLeft: 6 }}>
            {items.length}
          </span>
        </button>
        <button
          type="button"
          className="tab"
          role="tab"
          aria-selected={view === 'categories'}
          onClick={() => setView('categories')}
        >
          <span>{t.catalog.tabCategories}</span>
          <span className="count" style={{ marginLeft: 6 }}>
            {categories.length}
          </span>
        </button>
      </div>

      {loading ? (
        <div className="card" style={{ padding: 'var(--space-6)' }} aria-busy="true">
          <p className="muted">{t.catalog.loading}</p>
        </div>
      ) : error ? (
        <div className="callout callout-negative" role="alert">
          <span>{error}</span>
        </div>
      ) : view === 'items' ? (
        <>
          <div className="spread">
            <label className="search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                className="input"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.catalog.searchPlaceholder}
                aria-label={t.catalog.searchAria}
              />
            </label>

            <div className="cluster">
              <button
                type="button"
                className="chip"
                aria-pressed={filterCatId === 'all'}
                onClick={() => setFilterCatId('all')}
              >
                {t.allCategories}
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className="chip"
                  aria-pressed={filterCatId === cat.id}
                  onClick={() => setFilterCatId(cat.id)}
                >
                  {locale === 'tr' ? cat.nameTr : cat.nameEn}
                </button>
              ))}
              <button
                type="button"
                className="chip"
                aria-pressed={availableOnly}
                onClick={() => setAvailableOnly((v) => !v)}
              >
                {t.catalog.availableOnly}
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h2 className="card-title">{t.catalog.allItemsTitle}</h2>
              <span className="mono small muted">{t.taxShort}</span>
            </div>
            {filteredItems.length === 0 ? (
              <div className="empty-state">
                <h3>{t.emptyTitle}</h3>
                <p>{t.emptyDesc}</p>
                <button type="button" className="btn btn-primary" onClick={openNewItemDrawer}>
                  {t.catalog.newItem}
                </button>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t.catalog.colDish}</th>
                      <th>{t.catalog.colCategory}</th>
                      <th>{t.catalog.colDietary}</th>
                      <th className="num">{t.catalog.colPrice}</th>
                      <th>{t.catalog.colAvailable}</th>
                      <th>
                        <span className="visually-hidden">{t.catalog.colActions}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((item) => {
                      const cat = categories.find((c) => c.id === item.categoryId);
                      return (
                        <tr key={item.id}>
                          <td>
                            <div className="catalog-item-cell">
                              <div className="catalog-thumb">
                                <DishPhoto
                                  slug={item.slug}
                                  src={item.photoUrl}
                                  alt={locale === 'tr' ? item.nameTr : item.nameEn}
                                  locale={locale}
                                />
                              </div>
                              <div>
                                <span className="cell-primary">
                                  {locale === 'tr' ? item.nameTr : item.nameEn}
                                </span>
                                <span className="cell-sub">
                                  {locale === 'tr' ? item.nameEn : item.nameTr}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td>{cat ? (locale === 'tr' ? cat.nameTr : cat.nameEn) : '—'}</td>
                          <td>
                            <div className="cluster" style={{ '--gap': '4px' } as React.CSSProperties}>
                              {item.dietaryTags.map((tag) => (
                                <span key={tag} className="badge badge-neutral">
                                  {t.dietary[tag]}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="num">{formatTry(item.priceKurus)}</td>
                          <td>
                            <input
                              type="checkbox"
                              className="switch"
                              role="switch"
                              aria-label={t.catalog.toggleAria(item.nameEn)}
                              checked={item.available}
                              onChange={() => void handleToggleAvailable(item)}
                            />
                          </td>
                          <td className="num">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openEditItemDrawer(item)}
                            >
                              {t.catalog.edit}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{t.catalog.categoriesTitle}</h2>
            <button type="button" className="btn btn-primary btn-sm" onClick={openNewCategoryModal}>
              {t.catalog.newCategory}
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.catalog.colOrder}</th>
                  <th>{t.catalog.colNameEn}</th>
                  <th>{t.catalog.colNameTr}</th>
                  <th>{t.catalog.colItems}</th>
                  <th>{t.catalog.colActive}</th>
                  <th>
                    <span className="visually-hidden">{t.catalog.colActions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {categories.map((cat) => (
                  <tr key={cat.id}>
                    <td className="mono">{cat.sortOrder}</td>
                    <td className="cell-primary">{cat.nameEn}</td>
                    <td>{cat.nameTr}</td>
                    <td className="mono">{items.filter((i) => i.categoryId === cat.id).length}</td>
                    <td>
                      <span className={`badge ${cat.active ? 'badge-positive' : 'badge-neutral'}`}>
                        {cat.active ? t.catalog.active : t.catalog.inactive}
                      </span>
                    </td>
                    <td className="num">
                      <div className="cluster" style={{ justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openEditCategoryModal(cat)}
                        >
                          {t.catalog.edit}
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void handleDeleteCategory(cat)}
                        >
                          {t.catalog.delete}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {itemDrawerOpen ? (
        <div className="drawer-backdrop" onClick={() => setItemDrawerOpen(false)}>
          <aside
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="catalog-drawer-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <h2 id="catalog-drawer-title">
                {editingItem ? t.catalog.editItemTitle : t.catalog.newItemTitle}
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label={t.close}
                onClick={() => setItemDrawerOpen(false)}
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveItem} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <div className="drawer-body">
                <div className="grid-2">
                  <div className="field">
                    <label className="label" htmlFor="item-name-en">
                      {t.catalog.nameEn}
                    </label>
                    <input
                      id="item-name-en"
                      className="input"
                      required
                      value={itemNameEn}
                      onChange={(e) => setItemNameEn(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="item-name-tr">
                      {t.catalog.nameTr}
                    </label>
                    <input
                      id="item-name-tr"
                      className="input"
                      required
                      value={itemNameTr}
                      onChange={(e) => setItemNameTr(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid-2">
                  <div className="field">
                    <label className="label" htmlFor="item-desc-en">
                      {t.catalog.descEn}
                    </label>
                    <textarea
                      id="item-desc-en"
                      className="textarea"
                      value={itemDescEn}
                      onChange={(e) => setItemDescEn(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="item-desc-tr">
                      {t.catalog.descTr}
                    </label>
                    <textarea
                      id="item-desc-tr"
                      className="textarea"
                      value={itemDescTr}
                      onChange={(e) => setItemDescTr(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label className="label" htmlFor="item-photo-url">
                    {t.catalog.photoLabel}
                  </label>
                  <input
                    id="item-photo-url"
                    className="input mono"
                    type="text"
                    inputMode="url"
                    value={itemPhotoUrl}
                    onChange={(e) => setItemPhotoUrl(e.target.value)}
                    placeholder={t.catalog.photoPlaceholder}
                  />
                  <p className="hint">{t.catalog.photoHint}</p>
                  {itemPhotoUrl.trim() ? (
                    <div className="catalog-photo-preview">
                      <DishPhoto
                        src={itemPhotoUrl}
                        alt={itemNameEn || (locale === 'tr' ? itemNameTr : t.catalog.photoAlt)}
                        locale={locale}
                      />
                    </div>
                  ) : null}
                </div>

                <div className="grid-2">
                  <div className="field">
                    <label className="label" htmlFor="item-cat">
                      {t.catalog.category}
                    </label>
                    <select
                      id="item-cat"
                      className="select"
                      value={itemCatId}
                      onChange={(e) => setItemCatId(Number(e.target.value))}
                    >
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {locale === 'tr' ? cat.nameTr : cat.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="item-price">
                      {t.catalog.price}
                    </label>
                    <input
                      id="item-price"
                      className="input num"
                      type="number"
                      min="1"
                      step="1"
                      required
                      value={itemPriceTry}
                      onChange={(e) => setItemPriceTry(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <span className="label">{t.catalog.dietaryTags}</span>
                  <div className="cluster">
                    {DIETARY_TAGS.map((tag) => (
                      <label key={tag} className="check">
                        <input
                          type="checkbox"
                          checked={itemDietary.includes(tag)}
                          onChange={() =>
                            setItemDietary((prev) =>
                              prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag],
                            )
                          }
                        />
                        <span>{t.dietary[tag]}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="field">
                  <span className="label">{t.allergensLabel}</span>
                  <div className="cluster">
                    {ALLERGEN_CODES.map((alg) => (
                      <label key={alg} className="check">
                        <input
                          type="checkbox"
                          checked={itemAllergens.includes(alg)}
                          onChange={() =>
                            setItemAllergens((prev) =>
                              prev.includes(alg) ? prev.filter((x) => x !== alg) : [...prev, alg],
                            )
                          }
                        />
                        <span>{t.allergens[alg]}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <label className="check">
                  <input
                    type="checkbox"
                    className="switch"
                    role="switch"
                    checked={itemAvailable}
                    onChange={(e) => setItemAvailable(e.target.checked)}
                  />
                  <span>{t.catalog.availableForOrdering}</span>
                </label>

                <div className="field">
                  <div className="spread">
                    <span className="label">{t.modifiersLabel}</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        setItemModifiers((prev) => [
                          ...prev,
                          { nameEn: '', nameTr: '', priceKurus: 2500, isDefault: false },
                        ])
                      }
                    >
                      + {t.catalog.addModifier}
                    </button>
                  </div>
                  <div className="stack" style={{ '--gap': 'var(--space-2)' } as React.CSSProperties}>
                    {itemModifiers.map((mod, idx) => (
                      <div key={idx} className="card" style={{ padding: 'var(--space-3)' }}>
                        <div className="grid-2" style={{ '--gap': 'var(--space-2)' } as React.CSSProperties}>
                          <input
                            className="input"
                            placeholder={t.catalog.modNameEnPlaceholder}
                            value={mod.nameEn}
                            onChange={(e) =>
                              setItemModifiers((prev) =>
                                prev.map((m, i) => (i === idx ? { ...m, nameEn: e.target.value } : m)),
                              )
                            }
                          />
                          <input
                            className="input"
                            placeholder={t.catalog.modNameTrPlaceholder}
                            value={mod.nameTr}
                            onChange={(e) =>
                              setItemModifiers((prev) =>
                                prev.map((m, i) => (i === idx ? { ...m, nameTr: e.target.value } : m)),
                              )
                            }
                          />
                        </div>
                        <div className="spread" style={{ marginTop: 'var(--space-2)' }}>
                          <input
                            className="input num"
                            type="number"
                            style={{ width: 120 }}
                            aria-label={t.catalog.modifierPriceAria}
                            value={Math.round(mod.priceKurus / 100)}
                            onChange={(e) =>
                              setItemModifiers((prev) =>
                                prev.map((m, i) =>
                                  i === idx ? { ...m, priceKurus: Math.max(0, Number(e.target.value) * 100) } : m,
                                ),
                              )
                            }
                          />
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setItemModifiers((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            {t.catalog.remove}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="drawer-footer spread">
                {editingItem ? (
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleDeleteItem()}>
                    {t.catalog.delete}
                  </button>
                ) : (
                  <span />
                )}
                <div className="cluster">
                  <button type="button" className="btn btn-secondary" onClick={() => setItemDrawerOpen(false)}>
                    {t.catalog.cancel}
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={savingItem}>
                    {savingItem ? t.catalog.saving : t.catalog.saveItem}
                  </button>
                </div>
              </div>
            </form>
          </aside>
        </div>
      ) : null}

      {catModalOpen ? (
        <div className="modal-backdrop" onClick={() => setCatModalOpen(false)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cat-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="cat-modal-title">
                {editingCat ? t.catalog.editCategoryTitle : t.catalog.newCategoryTitle}
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label={t.close}
                onClick={() => setCatModalOpen(false)}
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveCategory}>
              <div className="modal-body">
                <div className="field">
                  <label className="label" htmlFor="cat-name-en">
                    {t.catalog.nameEn}
                  </label>
                  <input
                    id="cat-name-en"
                    className="input"
                    required
                    value={catNameEn}
                    onChange={(e) => setCatNameEn(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="cat-name-tr">
                    {t.catalog.nameTr}
                  </label>
                  <input
                    id="cat-name-tr"
                    className="input"
                    required
                    value={catNameTr}
                    onChange={(e) => setCatNameTr(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="cat-order">
                    {t.catalog.sortOrder}
                  </label>
                  <input
                    id="cat-order"
                    className="input num"
                    type="number"
                    min="1"
                    value={catSortOrder}
                    onChange={(e) => setCatSortOrder(e.target.value)}
                  />
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    className="switch"
                    role="switch"
                    checked={catActive}
                    onChange={(e) => setCatActive(e.target.checked)}
                  />
                  <span>{t.catalog.activeOnGuestMenu}</span>
                </label>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setCatModalOpen(false)}>
                  {t.catalog.cancel}
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingCat}>
                  {savingCat ? t.catalog.saving : t.catalog.saveCategory}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <div className="toast-region" aria-live="polite">
        {toast ? <div className="toast">{toast}</div> : null}
      </div>
    </StaffShell>
  );
}
