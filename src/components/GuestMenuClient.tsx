'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DishPhoto } from '@/components/DishPhoto';
import { VisitCodeDialog } from '@/components/VisitCodeDialog';
import type {
  DietaryTag,
  Locale,
  MenuItemDto,
  MenuResponse,
  OrderDto,
  OrderStatus,
  VisitGrantDto,
  WaiterCallKind,
} from '@/lib/contract';
import {
  buildCartKey,
  MAX_LINE_QUANTITY,
  restoreCart,
  serializeCart,
  type CartEntry,
} from '@/lib/cart';
import { getDict } from '@/lib/copy';
import { isOrderAccessLost, isVisitRequired, resolveGuestError } from '@/lib/guest-errors';
import { formatTry, readClientLocale, writeClientLocale } from '@/lib/i18n';
import {
  deleteLegacyOrderRefs,
  readOrderRefs,
  writeOrderRefs,
  type TrackedOrderRef,
} from '@/lib/order-refs';
import { HERO_PHOTO_URL } from '@/lib/photos';
import { ApiClientError, vegaClient } from '@/lib/vega-client';

interface GuestMenuClientProps {
  initialTableCode?: string;
}

const DIETARY_OPTIONS: DietaryTag[] = ['vegan', 'vegetarian', 'gluten_free', 'spicy'];
const TRACKER_STEPS: OrderStatus[] = ['pending', 'preparing', 'ready', 'served'];
const MAX_ORDER_LINES = 50;
// The cart no longer matches the menu: loading the menu again repairs it.
const STALE_MENU_CODES = ['INVALID_MODIFIER', 'ITEM_NOT_FOUND', 'ITEM_UNAVAILABLE'];

function getCartStorageKey(tableCode: string | null) {
  return `vega_cart_${tableCode ?? 'preview'}`;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildOrderFingerprint(tableCode: string, notes: string, entries: CartEntry[]): string {
  const lines = entries
    .map(
      (entry) =>
        `${entry.menuItem.id}:${[...entry.modifierIds].sort((a, b) => a - b).join(',')}x${entry.quantity}`,
    )
    .sort();
  return JSON.stringify({ table: tableCode.toUpperCase(), notes: notes.trim(), lines });
}

export function GuestMenuClient({ initialTableCode }: GuestMenuClientProps) {
  const [locale, setLocale] = useState<Locale>('en');
  const [tableCode, setTableCode] = useState<string | null>(initialTableCode ?? null);
  const [menu, setMenu] = useState<MenuResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [selectedCategoryId, setSelectedCategoryId] = useState<number | 'all'>('all');
  const [selectedDietary, setSelectedDietary] = useState<DietaryTag[]>([]);
  const [search, setSearch] = useState('');

  const [activeDish, setActiveDish] = useState<MenuItemDto | null>(null);
  const [dishModifiers, setDishModifiers] = useState<number[]>([]);
  const [dishQty, setDishQty] = useState(1);

  const [cart, setCart] = useState<CartEntry[]>([]);
  // Which stored cart `cart` was loaded from: another table's is never written.
  const [loadedCartKey, setLoadedCartKey] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [orderNotes, setOrderNotes] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  const [trackedRefs, setTrackedRefs] = useState<TrackedOrderRef[]>([]);
  const [trackedOrders, setTrackedOrders] = useState<OrderDto[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [pendingCallKind, setPendingCallKind] = useState<WaiterCallKind | null>(null);
  const pendingIdempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  // Undefined until the server has answered: the write itself then decides.
  const [visitGrant, setVisitGrant] = useState<VisitGrantDto | null | undefined>(undefined);
  const [visitPrompt, setVisitPrompt] = useState<{ accessEnded: boolean } | null>(null);
  const visitOpenerRef = useRef<HTMLElement | null>(null);

  const t = getDict(locale);
  const isTableMode = Boolean(tableCode && menu?.table);

  useEffect(() => {
    Promise.resolve().then(() => setLocale(readClientLocale()));
    deleteLegacyOrderRefs();
  }, []);

  useEffect(() => {
    if (!tableCode) return;
    let cancelled = false;
    vegaClient
      .getVisit(tableCode)
      .then((res) => {
        if (!cancelled) setVisitGrant(res.grant);
      })
      .catch(() => {
        // Without an answer the server decides when the guest orders or calls.
      });
    return () => {
      cancelled = true;
    };
  }, [tableCode]);

  useEffect(() => {
    // Keeps screen readers and Turkish capitals (i -> İ) right after a reload.
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    // The code dialog lies on top of the order and handles its own Escape.
    if ((!activeDish && !cartOpen) || visitPrompt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveDish(null);
        setCartOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDish, cartOpen, visitPrompt]);

  useEffect(() => {
    let cancelled = false;
    vegaClient
      .getMenu(tableCode ?? undefined)
      .then((data) => {
        if (cancelled) return;
        setMenu(data);
        setError(null);
        const cartKey = getCartStorageKey(tableCode);
        let rawCart: string | null = null;
        try {
          rawCart = window.localStorage.getItem(cartKey);
        } catch {
          // Ignore storage errors
        }
        const restored = restoreCart(rawCart, data.items);
        setCart(restored.entries);
        setLoadedCartKey(cartKey);
        if (restored.extrasRemoved || restored.dishesRemoved) {
          const current = getDict(readClientLocale());
          setToast(restored.dishesRemoved ? current.cartDishesRemoved : current.cartExtrasRemoved);
        }
        setTrackedRefs(readOrderRefs(tableCode));
      })
      .catch((err) => {
        if (!cancelled) {
          const current = getDict(readClientLocale());
          setError(resolveGuestError(err, current, current.loadMenuError));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tableCode, reloadKey]);

  useEffect(() => {
    const cartKey = getCartStorageKey(tableCode);
    if (loadedCartKey !== cartKey) return;
    try {
      window.localStorage.setItem(cartKey, serializeCart(cart));
    } catch {
      // Ignore storage errors
    }
  }, [cart, loadedCartKey, tableCode]);

  useEffect(() => {
    if (trackedRefs.length === 0) {
      return;
    }

    let cancelled = false;
    async function pollOrders() {
      const fetched = new Map<number, OrderDto>();
      const lost = new Set<number>();
      await Promise.all(
        trackedRefs.map(async (ref) => {
          try {
            const res = await vegaClient.getOrder(ref.id, ref.token);
            fetched.set(ref.id, res.order);
          } catch (err) {
            if (isOrderAccessLost(err)) lost.add(ref.id);
          }
        }),
      );
      if (cancelled) return;
      const kept = trackedRefs.filter((ref) => !lost.has(ref.id));
      // After a passing failure the last known status stays in view.
      setTrackedOrders((prev) =>
        kept.flatMap((ref) => fetched.get(ref.id) ?? prev.find((order) => order.id === ref.id) ?? []),
      );
      if (lost.size > 0) {
        setTrackedRefs(tableCode ? writeOrderRefs(tableCode, kept) : kept);
      }
    }

    pollOrders();
    const interval = window.setInterval(pollOrders, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [trackedRefs, tableCode]);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    writeClientLocale(next);
  }

  function toggleDietary(tag: DietaryTag) {
    setSelectedDietary((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));
  }

  function openDishDrawer(item: MenuItemDto) {
    setActiveDish(item);
    setDishModifiers(item.modifiers.filter((m) => m.isDefault).map((m) => m.id));
    setDishQty(1);
  }

  function addActiveDishToCart() {
    if (!activeDish || !activeDish.available) return;
    const key = buildCartKey(activeDish.id, dishModifiers);
    const alreadyInCart = cart.some((e) => e.key === key);
    if (!alreadyInCart && cart.length >= MAX_ORDER_LINES) {
      setActiveDish(null);
      setToast(getDict(locale).cartLimitReached);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((e) => e.key === key);
      if (existing) {
        return prev.map((e) =>
          e.key === key ? { ...e, quantity: Math.min(MAX_LINE_QUANTITY, e.quantity + dishQty) } : e,
        );
      }
      return [
        ...prev,
        {
          key,
          menuItem: activeDish,
          modifierIds: dishModifiers,
          quantity: Math.min(MAX_LINE_QUANTITY, dishQty),
        },
      ];
    });
    setActiveDish(null);
  }

  function updateCartQty(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((e) =>
          e.key === key ? { ...e, quantity: Math.min(MAX_LINE_QUANTITY, e.quantity + delta) } : e,
        )
        .filter((e) => e.quantity > 0),
    );
  }

  function askForVisitCode(opener: HTMLElement, accessEnded: boolean) {
    visitOpenerRef.current = opener;
    setVisitPrompt({ accessEnded });
  }

  /** The server refused a write: the grant is gone, the order stays. */
  function handleVisitEnded(opener: HTMLElement) {
    const accessEnded = Boolean(visitGrant);
    setVisitGrant(null);
    askForVisitCode(opener, accessEnded);
  }

  const closeVisitDialog = useCallback(() => {
    setVisitPrompt(null);
    // Back to the button the guest came from; sending stays their decision.
    visitOpenerRef.current?.focus();
    visitOpenerRef.current = null;
  }, []);

  function handleVisitGranted(grant: VisitGrantDto) {
    setVisitGrant(grant);
    closeVisitDialog();
    setToast(getDict(locale).visit.granted);
  }

  async function handleWaiterCall(kind: WaiterCallKind, opener: HTMLElement) {
    if (!tableCode || pendingCallKind) return;
    if (visitGrant === null) {
      askForVisitCode(opener, false);
      return;
    }
    setPendingCallKind(kind);
    try {
      await vegaClient.createWaiterCall({ tableCode, kind });
      const current = getDict(locale);
      setToast(kind === 'waiter' ? current.waiterSent : current.billSent);
    } catch (err) {
      if (isVisitRequired(err)) {
        handleVisitEnded(opener);
        return;
      }
      const current = getDict(locale);
      setToast(resolveGuestError(err, current, current.sendError));
    } finally {
      setPendingCallKind(null);
    }
  }

  async function handleSubmitOrder(opener: HTMLElement) {
    if (!tableCode || cart.length === 0 || submittingOrder) return;
    if (visitGrant === null) {
      askForVisitCode(opener, false);
      return;
    }
    setSubmittingOrder(true);
    const fingerprint = buildOrderFingerprint(tableCode, orderNotes, cart);
    const pending = pendingIdempotencyRef.current;
    const idempotencyKey =
      pending && pending.fingerprint === fingerprint ? pending.key : generateIdempotencyKey();
    pendingIdempotencyRef.current = { fingerprint, key: idempotencyKey };
    try {
      const res = await vegaClient.createOrder({
        tableCode,
        notes: orderNotes.trim() || undefined,
        idempotencyKey,
        items: cart.map((c) => ({
          menuItemId: c.menuItem.id,
          quantity: c.quantity,
          modifierIds: c.modifierIds,
        })),
      });
      const newRef = { id: res.order.id, token: res.trackingToken };
      setTrackedRefs(writeOrderRefs(tableCode, [newRef, ...trackedRefs.filter((ref) => ref.id !== newRef.id)]));
      pendingIdempotencyRef.current = null;
      setCart([]);
      setOrderNotes('');
      setCartOpen(false);
      setToast(t.orderSent(res.order.orderNumber));
    } catch (err) {
      if (isVisitRequired(err)) {
        handleVisitEnded(opener);
        return;
      }
      if (err instanceof ApiClientError && err.code === 'IDEMPOTENCY_CONFLICT') {
        pendingIdempotencyRef.current = null;
      }
      if (err instanceof ApiClientError && err.code && STALE_MENU_CODES.includes(err.code)) {
        setReloadKey((key) => key + 1);
      }
      const current = getDict(locale);
      setToast(resolveGuestError(err, current, current.submitError));
    } finally {
      setSubmittingOrder(false);
    }
  }

  const filteredItems = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    return menu.items.filter((item) => {
      if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) return false;
      if (selectedDietary.length > 0 && !selectedDietary.every((tag) => item.dietaryTags.includes(tag))) {
        return false;
      }
      if (q) {
        const hay = `${item.nameEn} ${item.nameTr} ${item.descriptionEn} ${item.descriptionTr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [menu, selectedCategoryId, selectedDietary, search]);

  const signatureItems = useMemo(() => {
    if (!menu) return [];
    return menu.items.slice(0, 4);
  }, [menu]);

  const visibleTrackedOrders = trackedRefs.length === 0 ? [] : trackedOrders;

  const cartCount = cart.reduce((sum, e) => sum + e.quantity, 0);
  const cartTotalKurus = cart.reduce((sum, e) => {
    const modsTotal = e.modifierIds.reduce((mSum, mId) => {
      const mod = e.menuItem.modifiers.find((m) => m.id === mId);
      return mSum + (mod?.priceKurus ?? 0);
    }, 0);
    return sum + (e.menuItem.priceKurus + modsTotal) * e.quantity;
  }, 0);

  return (
    <div id="menu">
      <div className="menu-mode-bar">
        <div className="menu-mode-inner">
          <div className="cluster">
            <span className="badge badge-accent">
              {isTableMode && tableCode ? t.tableBadge(tableCode) : t.previewBadge}
            </span>
            <span className="mono small">{t.taxNote}</span>
          </div>
          <div className="cluster">
            <div className="segmented" role="group" aria-label={t.entryModeAria}>
              <button
                type="button"
                aria-pressed={Boolean(tableCode)}
                disabled={!initialTableCode}
                onClick={() => setTableCode(initialTableCode ?? null)}
              >
                {t.modeTable}
              </button>
              <button type="button" aria-pressed={!tableCode} onClick={() => setTableCode(null)}>
                {t.modePreview}
              </button>
            </div>
            <div className="lang-toggle" role="group" aria-label={t.languageAria}>
              <button type="button" aria-pressed={locale === 'en'} onClick={() => handleLocaleChange('en')}>
                EN
              </button>
              <button type="button" aria-pressed={locale === 'tr'} onClick={() => handleLocaleChange('tr')}>
                TR
              </button>
            </div>
          </div>
        </div>
      </div>

      <section className="hero">
        <header className="nav">
          <div className="brand">
            <span className="brand-dot" />
            <span>{t.brand}</span>
          </div>
          <nav className="nav-links" aria-label={t.guestSectionsAria}>
            <a href="#menu-signatures">{t.navSignatures}</a>
            <a href="#menu-catalog">{t.navFullMenu}</a>
            <a href="#menu-tracker-sec">{t.navOrderStatus}</a>
          </nav>
          <div className="nav-right">
            <button
              type="button"
              id="menu-waiter-btn"
              className="pill-out"
              disabled={!isTableMode || pendingCallKind !== null}
              onClick={(e) => void handleWaiterCall('waiter', e.currentTarget)}
            >
              {t.callWaiter}
            </button>
            <button
              type="button"
              className="pill-y"
              disabled={!isTableMode || pendingCallKind !== null}
              onClick={(e) => void handleWaiterCall('bill', e.currentTarget)}
            >
              {t.requestBill}
            </button>
          </div>
        </header>

        <div className="hero-stage">
          <div className="bg-words" aria-hidden="true">
            <div className="w-row w-solid">{t.heroWall1}</div>
            <div className="w-row w-stroke">{t.heroWallMid}</div>
            <div className="w-row w-solid">{t.heroWall2}</div>
          </div>
          <div className="burger-wrap">
            <DishPhoto src={HERO_PHOTO_URL} alt={t.brand} locale={locale} variant="hero" />
          </div>
          <a className="tilted t-left" href="#menu-catalog">
            {t.heroCta}
          </a>
          <span className="tilted t-right">{t.heroSticker}</span>
        </div>

        <footer className="hero-foot">
          <div className="stack" style={{ '--gap': '8px' } as React.CSSProperties}>
            <h1 className="display" style={{ fontSize: 'var(--text-2xl)', margin: 0 }}>
              {t.heroTitlePrefix} <em>{t.heroTitleEm}</em>
            </h1>
            <p className="hf-copy">{t.heroCopy}</p>
          </div>
          <div className="hf-meta">
            {t.heroMeta1}
            <br />
            {t.heroMeta2}
          </div>
        </footer>
      </section>

      <main id="main">
        <div className="menu-sticky-bar">
          <div className="menu-sticky-inner">
            {!isTableMode ? (
              tableCode && menu ? (
                <div className="callout callout-negative" role="alert">
                  <div>{t.tableNotFound}</div>
                </div>
              ) : (
                <div className="callout callout-warning" role="note">
                  <div>
                    <strong>{t.previewCalloutTitle}</strong> {t.previewCalloutBody}
                  </div>
                </div>
              )
            ) : null}

            <div className="menu-filter-row">
              <div className="menu-cat-scroll" role="tablist" aria-label={t.categoriesAria}>
                <button
                  type="button"
                  role="tab"
                  className="tab"
                  aria-selected={selectedCategoryId === 'all'}
                  onClick={() => setSelectedCategoryId('all')}
                >
                  {t.allCategories}
                </button>
                {menu?.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    className="tab"
                    aria-selected={selectedCategoryId === cat.id}
                    onClick={() => setSelectedCategoryId(cat.id)}
                  >
                    {locale === 'tr' ? cat.nameTr : cat.nameEn}
                  </button>
                ))}
              </div>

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
                  placeholder={t.searchPlaceholder}
                  aria-label={t.searchPlaceholder}
                />
              </label>
            </div>

            <div className="cluster" role="group" aria-label={t.dietaryFiltersAria}>
              {DIETARY_OPTIONS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="chip"
                  aria-pressed={selectedDietary.includes(tag)}
                  onClick={() => toggleDietary(tag)}
                >
                  {t.dietary[tag]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <section className="cream-sec" aria-busy="true">
            <div className="wrap">
              <p className="visually-hidden" role="status">
                {t.loadingMenu}
              </p>
              <div className="plates-grid" aria-hidden="true">
                {[0, 1, 2, 3].map((slot) => (
                  <div key={slot} className="plate-card">
                    <div className="skeleton skeleton-photo" />
                    <div className="skeleton skeleton-line" style={{ width: '55%' }} />
                    <div className="skeleton skeleton-line" style={{ width: '85%' }} />
                    <div className="skeleton skeleton-line" style={{ width: '70%' }} />
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : error ? (
          <section className="cream-sec">
            <div className="wrap">
              <div className="callout callout-negative spread" role="alert">
                <span>{error}</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setError(null);
                    setLoading(true);
                    setReloadKey((k) => k + 1);
                  }}
                >
                  {t.retry}
                </button>
              </div>
            </div>
          </section>
        ) : (
          <>
            <section className="cream-sec" id="menu-signatures">
              <div className="wrap">
                <div className="sec-head">
                  <div>
                    <span className="kicker">{t.sigKicker}</span>
                    <h2 className="big-h2">
                      {t.sigHeading1}
                      <br />
                      {t.sigHeading2}
                    </h2>
                  </div>
                  <p className="sec-lead">{t.sigLead}</p>
                </div>

                {signatureItems.length === 0 ? (
                  <div className="empty-state">
                    <h3>{t.emptyMenuTitle}</h3>
                    <p>{t.emptyMenuDesc}</p>
                  </div>
                ) : (
                <div className="plates-grid">
                  {signatureItems.map((item, idx) => {
                    const title = locale === 'tr' ? item.nameTr : item.nameEn;
                    return (
                      <article
                        key={item.id}
                        className={`plate-card menu-dish-card${!item.available ? ' is-sold-out' : ''}`}
                        onClick={() => openDishDrawer(item)}
                      >
                        <div className="stack" style={{ '--gap': '10px' } as React.CSSProperties}>
                          <DishPhoto slug={item.slug} src={item.photoUrl} alt={title} locale={locale} />
                          <div className="pc-top">
                            <span className="pc-num">0{idx + 1}</span>
                            <span className="pc-price num">{formatTry(item.priceKurus)}</span>
                          </div>
                          <h3 className="pc-title">
                            {/* The click bubbles to the card, which opens the drawer. */}
                            <button type="button" className="pc-title-btn" aria-haspopup="dialog">
                              {title}
                            </button>
                          </h3>
                          <p className="pc-desc">{locale === 'tr' ? item.descriptionTr : item.descriptionEn}</p>
                        </div>
                        <div className="pc-tags">
                          {!item.available ? <span className="d-pill out">{t.soldOut}</span> : null}
                          {item.dietaryTags.map((tag) => (
                            <span key={tag} className="d-pill">
                              {t.dietary[tag]}
                            </span>
                          ))}
                        </div>
                      </article>
                    );
                  })}
                </div>
                )}
              </div>
            </section>

            <section className="cream-sec" id="menu-catalog" style={{ paddingTop: 0 }}>
              <div className="wrap">
                <div className="sec-head">
                  <div>
                    <span className="kicker">{t.catKicker}</span>
                    <h2 className="big-h2">
                      {t.catHeading1}
                      <br />
                      {t.catHeading2}
                    </h2>
                  </div>
                  <p className="sec-lead">{t.dishCount(filteredItems.length)}</p>
                </div>

                {filteredItems.length === 0 ? (
                  <div className="empty-state">
                    <h3>{t.emptyTitle}</h3>
                    <p>{t.emptyDesc}</p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        setSelectedCategoryId('all');
                        setSelectedDietary([]);
                        setSearch('');
                      }}
                    >
                      {t.resetFilters}
                    </button>
                  </div>
                ) : (
                  <div className="plates-grid">
                    {filteredItems.map((item, idx) => {
                      const title = locale === 'tr' ? item.nameTr : item.nameEn;
                      return (
                        <article
                          key={item.id}
                          className={`plate-card menu-dish-card${!item.available ? ' is-sold-out' : ''}`}
                          onClick={() => openDishDrawer(item)}
                        >
                          <div className="stack" style={{ '--gap': '10px' } as React.CSSProperties}>
                            <DishPhoto slug={item.slug} src={item.photoUrl} alt={title} locale={locale} />
                            <div className="pc-top">
                              <span className="pc-num">{String(idx + 1).padStart(2, '0')}</span>
                              <span className="pc-price num">{formatTry(item.priceKurus)}</span>
                            </div>
                            <h3 className="pc-title">
                              {/* The click bubbles to the card, which opens the drawer. */}
                              <button type="button" className="pc-title-btn" aria-haspopup="dialog">
                                {title}
                              </button>
                            </h3>
                            <p className="pc-desc">{locale === 'tr' ? item.descriptionTr : item.descriptionEn}</p>
                          </div>
                          <div className="pc-tags">
                            {!item.available ? <span className="d-pill out">{t.soldOut}</span> : null}
                            {item.dietaryTags.map((tag) => (
                              <span key={tag} className="d-pill">
                                {t.dietary[tag]}
                              </span>
                            ))}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        <section className="emerald-sec" id="menu-tracker-sec">
          <div className="em-grid">
            <div>
              <span className="kicker">{t.trackKicker}</span>
              <h2 className="em-h2">
                {t.trackH2Line1}
                <br />
                <span>{t.trackH2Line2}</span>
              </h2>
              <p className="em-p">{t.trackP}</p>
              <div className="em-list">
                <span>{t.trackBullet1}</span>
                <span>{t.trackBullet2}</span>
                <span>{t.trackBullet3}</span>
              </div>
            </div>

            <div className="qr-sheet">
              <div className="qr-top">
                <span className="qr-t">{tableCode ? t.trackerTitle(tableCode) : t.previewBadge}</span>
                <span className="badge badge-positive">{visibleTrackedOrders.length}</span>
              </div>

              {!isTableMode ? (
                <p className="muted small">{t.trackerPreviewHint}</p>
              ) : visibleTrackedOrders.length === 0 ? (
                <p className="muted small">{t.trackerEmpty}</p>
              ) : (
                <div className="stack">
                  {visibleTrackedOrders.map((order) => {
                    const currentIdx = TRACKER_STEPS.indexOf(order.status);
                    return (
                      <div key={order.id} className="card" style={{ padding: 'var(--space-4)' }}>
                        <div className="spread">
                          <span className="mono small">
                            <strong>{order.orderNumber}</strong>
                          </span>
                          <span className="badge badge-accent">{t.orderStatus[order.status]}</span>
                        </div>
                        <div className="menu-tracker-steps">
                          {TRACKER_STEPS.map((step, sIdx) => {
                            const cls =
                              sIdx < currentIdx
                                ? 'menu-tracker-step is-done'
                                : sIdx === currentIdx
                                  ? 'menu-tracker-step is-current'
                                  : 'menu-tracker-step';
                            return (
                              <div key={step} className={cls}>
                                {t.orderStatus[step]}
                              </div>
                            );
                          })}
                        </div>
                        <div className="spread" style={{ marginTop: 'var(--space-3)' }}>
                          <span className="small muted">{t.dishCount(order.items.length)}</span>
                          <span className="pc-price num" style={{ fontSize: '20px' }}>
                            {formatTry(order.totalKurus)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="mustard-foot">
        <div className="mf-inner">
          <div>
            <div className="mf-title">{t.footTitle}</div>
            <div className="mf-sub">{t.footSub}</div>
          </div>
          <div className="cluster">
            <Link className="mf-btn" href="/kds">
              {t.footKds}
            </Link>
            <Link className="mf-btn" href="/admin">
              {t.footAdmin}
            </Link>
          </div>
        </div>
      </footer>

      {isTableMode && cartCount > 0 ? (
        <div className="menu-floating-cart">
          <button type="button" className="btn btn-primary btn-lg menu-floating-cart-btn" onClick={() => setCartOpen(true)}>
            <span>{t.viewOrder(cartCount)}</span>
            <span className="num">{formatTry(cartTotalKurus)}</span>
          </button>
        </div>
      ) : null}

      {activeDish ? (
        <div className="drawer-backdrop" onClick={() => setActiveDish(null)}>
          <aside
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="menu-dish-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <h2 id="menu-dish-title">{locale === 'tr' ? activeDish.nameTr : activeDish.nameEn}</h2>
              <button type="button" className="btn btn-ghost btn-icon" aria-label={t.close} onClick={() => setActiveDish(null)}>
                ✕
              </button>
            </div>
            <div className="drawer-body">
              <DishPhoto
                slug={activeDish.slug}
                src={activeDish.photoUrl}
                alt={locale === 'tr' ? activeDish.nameTr : activeDish.nameEn}
                locale={locale}
              />
              <p className="muted">{locale === 'tr' ? activeDish.descriptionTr : activeDish.descriptionEn}</p>
              <div className="spread">
                <span className="eyebrow">{t.totalLabel}</span>
                <span className="pc-price num">{formatTry(activeDish.priceKurus)}</span>
              </div>

              {activeDish.modifiers.length > 0 ? (
                <div className="stack" style={{ '--gap': 'var(--space-2)' } as React.CSSProperties}>
                  <span className="eyebrow">{t.modifiersLabel}</span>
                  {activeDish.modifiers.map((mod) => {
                    const checked = dishModifiers.includes(mod.id);
                    return (
                      <label key={mod.id} className="check spread">
                        <span className="cluster">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setDishModifiers((prev) =>
                                checked ? prev.filter((id) => id !== mod.id) : [...prev, mod.id],
                              )
                            }
                          />
                          <span>{locale === 'tr' ? mod.nameTr : mod.nameEn}</span>
                        </span>
                        <span className="mono small num">+{formatTry(mod.priceKurus)}</span>
                      </label>
                    );
                  })}
                </div>
              ) : null}

              <div className="stack" style={{ '--gap': 'var(--space-2)' } as React.CSSProperties}>
                <span className="eyebrow">{t.allergensLabel}</span>
                <p className="small muted">
                  {activeDish.allergens.length > 0
                    ? activeDish.allergens.map((a) => t.allergens[a]).join(', ')
                    : t.noAllergens}
                </p>
              </div>

              <div className="spread">
                <span className="eyebrow">{t.quantityLabel}</span>
                <div className="cluster">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-label={t.decreaseQty}
                    disabled={dishQty <= 1}
                    onClick={() => setDishQty((q) => Math.max(1, q - 1))}
                  >
                    −
                  </button>
                  <span className="mono num">{dishQty}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-label={t.increaseQty}
                    disabled={dishQty >= MAX_LINE_QUANTITY}
                    onClick={() => setDishQty((q) => Math.min(MAX_LINE_QUANTITY, q + 1))}
                  >
                    +
                  </button>
                </div>
              </div>
            </div>
            <div className="drawer-footer spread">
              <button type="button" className="btn btn-secondary" onClick={() => setActiveDish(null)}>
                {t.close}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!isTableMode || !activeDish.available}
                onClick={addActiveDishToCart}
              >
                {activeDish.available ? t.addToOrder : t.soldOut}
              </button>
            </div>
          </aside>
        </div>
      ) : null}

      {cartOpen ? (
        <div className="drawer-backdrop" onClick={() => setCartOpen(false)}>
          <aside
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="menu-cart-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <h2 id="menu-cart-title">{t.yourOrder}</h2>
              <button type="button" className="btn btn-ghost btn-icon" aria-label={t.close} onClick={() => setCartOpen(false)}>
                ✕
              </button>
            </div>
            <div className="drawer-body">
              {cart.length === 0 ? (
                <p className="muted">{t.cartEmpty}</p>
              ) : (
                <>
                  {cart.map((entry) => {
                    const selectedModifiers = entry.menuItem.modifiers.filter((m) =>
                      entry.modifierIds.includes(m.id),
                    );
                    const modifiersTotalKurus = selectedModifiers.reduce(
                      (sum, m) => sum + m.priceKurus,
                      0,
                    );
                    const lineTotalKurus =
                      (entry.menuItem.priceKurus + modifiersTotalKurus) * entry.quantity;
                    const entryTitle =
                      locale === 'tr' ? entry.menuItem.nameTr : entry.menuItem.nameEn;
                    return (
                      <div key={entry.key} className="card" style={{ padding: 'var(--space-4)' }}>
                        <div className="spread">
                          <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
                            <strong>{entryTitle}</strong>
                            {selectedModifiers.length > 0 ? (
                              <span className="small muted">
                                {selectedModifiers
                                  .map((m) => (locale === 'tr' ? m.nameTr : m.nameEn))
                                  .join(', ')}
                              </span>
                            ) : null}
                            <span className="mono small muted num">
                              {formatTry(entry.menuItem.priceKurus)}
                              {modifiersTotalKurus > 0
                                ? ` + ${formatTry(modifiersTotalKurus)}`
                                : ''}{' '}
                              × {entry.quantity}
                            </span>
                          </div>
                          <div className="cluster">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              aria-label={t.decreaseQty}
                              onClick={() => updateCartQty(entry.key, -1)}
                            >
                              −
                            </button>
                            <span className="mono num">{entry.quantity}</span>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              aria-label={t.increaseQty}
                              disabled={entry.quantity >= MAX_LINE_QUANTITY}
                              onClick={() => updateCartQty(entry.key, 1)}
                            >
                              +
                            </button>
                            <span className="mono small num">{formatTry(lineTotalKurus)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <div className="field">
                    <label className="label" htmlFor="order-notes">
                      {t.orderNotesLabel}
                    </label>
                    <textarea
                      id="order-notes"
                      className="textarea"
                      maxLength={500}
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      placeholder={t.orderNotesPlaceholder}
                    />
                  </div>
                </>
              )}
            </div>
            <div className="drawer-footer stack">
              <div className="spread">
                <span className="eyebrow">{t.totalLabel}</span>
                <span className="pc-price num">{formatTry(cartTotalKurus)}</span>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={cart.length === 0 || submittingOrder}
                onClick={(e) => void handleSubmitOrder(e.currentTarget)}
              >
                {submittingOrder ? t.sendingOrder : t.placeOrder}
              </button>
            </div>
          </aside>
        </div>
      ) : null}

      {visitPrompt && tableCode ? (
        <VisitCodeDialog
          tableCode={tableCode}
          locale={locale}
          accessEnded={visitPrompt.accessEnded}
          onGranted={handleVisitGranted}
          onClose={closeVisitDialog}
        />
      ) : null}

      <div className="toast-region" aria-live="polite">
        {toast ? <div className="toast">{toast}</div> : null}
      </div>
    </div>
  );
}
