'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StaffShell } from '@/components/StaffShell';
import type {
  Locale,
  OrderDto,
  OrderStatus,
  StaffUserDto,
  WaiterCallDto,
} from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { formatTry, readClientLocale, writeClientLocale } from '@/lib/i18n';
import {
  FIRST_PAGES,
  loadBoardView,
  mergeCall,
  mergeOrder,
  pagesAfter,
  pagesBefore,
  type BoardList,
  type BoardPages,
  type BoardView,
} from '@/lib/kds-board';
import { resolveStaffError } from '@/lib/staff-errors';
import { ApiClientError, vegaClient } from '@/lib/vega-client';
import { BoardPager } from './_components/BoardPager';
import './kds.css';

const BOARD_COLUMNS: OrderStatus[] = ['pending', 'preparing', 'ready', 'served'];

function nextOrderStatus(status: OrderStatus): OrderStatus | null {
  if (status === 'pending') return 'preparing';
  if (status === 'preparing') return 'ready';
  if (status === 'ready') return 'served';
  return null;
}

export function KdsBoardClient() {
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>('en');
  const [user, setUser] = useState<StaffUserDto | null>(null);
  const [view, setView] = useState<BoardView | null>(null);
  // The pages to load next: polling refreshes them, not always the first ones.
  const pagesRef = useRef<BoardPages>(FIRST_PAGES);
  // Requests are numbered: an answer up to the settled number is out of date.
  const requestedRef = useRef(0);
  const settledRef = useRef(0);
  const [turningPage, setTurningPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Kept apart from the load error, which the next refresh clears.
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'active'>('all');
  const [busyOrderId, setBusyOrderId] = useState<number | null>(null);
  const [busyCallId, setBusyCallId] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    Promise.resolve().then(() => setLocale(readClientLocale()));
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const loadBoard = useCallback(async () => {
    requestedRef.current += 1;
    const request = requestedRef.current;
    try {
      const next = await loadBoardView(pagesRef.current, (cursors) => vegaClient.getKdsBoard(cursors));
      if (request <= settledRef.current) return;
      settledRef.current = request;
      pagesRef.current = next.pages;
      setView(next);
      setError(null);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace('/login?next=/kds');
        return;
      }
      if (request <= settledRef.current) return;
      const current = readClientLocale();
      setError(resolveStaffError(err, current, getDict(current).kds.loadError));
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    vegaClient
      .me()
      .then((res) => {
        if (cancelled) return;
        setUser(res.user);
        return loadBoard();
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiClientError && err.status === 401) {
          router.replace('/login?next=/kds');
          return;
        }
        setError(getDict(readClientLocale()).kds.sessionError);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadBoard, router]);

  useEffect(() => {
    if (!user) return;
    const interval = window.setInterval(() => {
      loadBoard();
    }, 5000);
    return () => window.clearInterval(interval);
  }, [user, loadBoard]);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    writeClientLocale(next);
  }

  /** Shows a confirmed change at once; answers asked for before it are dropped. */
  function applyChange(change: (prev: BoardView) => BoardView) {
    settledRef.current = requestedRef.current;
    setView((prev) => (prev ? change(prev) : prev));
  }

  async function showPages(pages: BoardPages) {
    if (turningPage) return;
    setTurningPage(true);
    pagesRef.current = pages;
    settledRef.current = requestedRef.current;
    await loadBoard();
    setTurningPage(false);
  }

  async function handleAdvanceOrder(order: OrderDto) {
    const next = nextOrderStatus(order.status);
    if (!next || busyOrderId === order.id) return;
    setBusyOrderId(order.id);
    setActionError(null);
    try {
      const res = await vegaClient.updateOrderStatus(order.id, { status: next });
      applyChange((prev) => mergeOrder(prev, res.order));
    } catch (err) {
      setActionError(resolveStaffError(err, locale, getDict(locale).kds.statusError));
    } finally {
      setBusyOrderId(null);
      void loadBoard();
    }
  }

  async function handleCallAction(call: WaiterCallDto, status: 'acknowledged' | 'resolved') {
    if (busyCallId === call.id) return;
    setBusyCallId(call.id);
    setActionError(null);
    try {
      const res = await vegaClient.resolveWaiterCall(call.id, { status });
      applyChange((prev) => mergeCall(prev, res.call));
    } catch (err) {
      setActionError(resolveStaffError(err, locale, getDict(locale).kds.callError));
    } finally {
      setBusyCallId(null);
      // Also after a failure: a call someone else resolved leaves the board.
      void loadBoard();
    }
  }

  const t = getDict(locale);
  const k = t.kds;

  const board = view?.board ?? null;
  const activeCalls = board?.waiterCalls ?? [];

  const visibleColumns = useMemo(() => {
    return filter === 'active' ? BOARD_COLUMNS.filter((c) => c !== 'served') : BOARD_COLUMNS;
  }, [filter]);

  function renderPager(list: BoardList, label: string) {
    if (!view) return null;
    const info = view.board.pages[list];
    return (
      <BoardPager
        label={label}
        locale={locale}
        page={view.pages[list].length + 1}
        total={info.total}
        hasNext={info.nextCursor !== null}
        busy={turningPage}
        onPrevious={() => void showPages(pagesBefore(view, list))}
        onNext={() => void showPages(pagesAfter(view, list))}
      />
    );
  }

  if (!user) {
    return (
      <main id="main" className="auth" aria-busy="true">
        <p className="muted">{k.loading}</p>
      </main>
    );
  }

  return (
    <StaffShell user={user} locale={locale} onLocaleChange={handleLocaleChange}>
      <section id="kds" data-screen="kds" aria-label={k.title}>
        <div className="stack" id="kds-root">
          <header className="page-header">
            <div>
              <p className="eyebrow" id="kds-eyebrow">
                {k.eyebrow}
              </p>
              <h1 id="kds-title">{k.title}</h1>
              <p id="kds-subtitle">{k.subtitle}</p>
            </div>
            <div className="cluster">
              <div className="segmented" role="group" aria-label={k.filterAria} id="kds-filter-group">
                <button
                  type="button"
                  aria-pressed={filter === 'all'}
                  onClick={() => setFilter('all')}
                >
                  {k.filterAll}
                </button>
                <button
                  type="button"
                  aria-pressed={filter === 'active'}
                  onClick={() => setFilter('active')}
                >
                  {k.filterActive}
                </button>
              </div>
              {user.role === 'admin' ? (
                <Link className="btn btn-secondary btn-sm" href="/admin">
                  {k.backOverview}
                </Link>
              ) : null}
            </div>
          </header>

          {error ? (
            <div className="callout callout-negative spread" role="alert">
              <span>{error}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={loadBoard}>
                {k.retry}
              </button>
            </div>
          ) : null}

          {actionError ? (
            <div className="callout callout-negative spread" role="alert">
              <span>{actionError}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActionError(null)}>
                {t.close}
              </button>
            </div>
          ) : null}

          <section className="stack" aria-labelledby="kds-alerts-heading">
            <div className="spread">
              <h2 className="kicker" id="kds-alerts-heading">
                {k.alertsHeading}
              </h2>
              <span className="mono small muted">{k.alertsActive(board?.pages.waiterCalls.total ?? 0)}</span>
            </div>

            {activeCalls.length === 0 ? (
              <p className="small muted">{k.noAlerts}</p>
            ) : (
              <div className="kds-alerts">
                {activeCalls.map((call) => (
                  <div
                    key={call.id}
                    className={`kds-alert-card ${call.kind === 'bill' ? 'is-bill' : 'is-waiter'}`}
                  >
                    <div className="stack" style={{ '--gap': '2px' } as React.CSSProperties}>
                      <div className="cluster">
                        <span className="kds-table-pill">{call.tableCode}</span>
                        <strong>{t.waiterCallKind[call.kind]}</strong>
                      </div>
                      <span className="small muted">
                        {locale === 'tr' ? call.tableLabelTr : call.tableLabelEn} ·{' '}
                        {t.waiterCallStatus[call.status]}
                      </span>
                    </div>
                    <div className="cluster">
                      {call.status === 'open' ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busyCallId === call.id}
                          onClick={() => handleCallAction(call, 'acknowledged')}
                        >
                          {k.acknowledge}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyCallId === call.id}
                        onClick={() => handleCallAction(call, 'resolved')}
                      >
                        {k.resolve}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {activeCalls.length > 0 ? renderPager('waiterCalls', k.calls) : null}
          </section>

          <section className="stack" aria-labelledby="kds-board-heading">
            <h2 className="visually-hidden" id="kds-board-heading">
              {k.title}
            </h2>
            {renderPager('orders', k.activeOrders)}
            {!board ? (
              loading ? (
                <p className="muted" role="status">
                  {k.loading}
                </p>
              ) : null
            ) : (
              <div className="kds-board">
                {visibleColumns.map((colStatus) => {
                  const isHistory = colStatus === 'served';
                  const colOrders = isHistory
                    ? board.recentOrders
                    : board.orders.filter((o) => o.status === colStatus);
                  return (
                    <div key={colStatus} className="kds-col">
                      <div className="kds-col-head">
                        <h3 className="kds-col-title">{t.orderStatus[colStatus]}</h3>
                        <span className="badge badge-neutral">
                          {isHistory ? board.pages.recentOrders.total : colOrders.length}
                        </span>
                      </div>

                      {colOrders.length === 0 ? (
                        <div className="kds-col-empty">{k.colEmpty}</div>
                      ) : (
                        colOrders.map((order) => {
                          const elapsedMins = Math.max(
                            0,
                            Math.floor((nowMs - new Date(order.createdAt).getTime()) / 60000),
                          );
                          const isUrgent =
                            elapsedMins >= 15 && order.status !== 'served' && order.status !== 'cancelled';
                          const next = nextOrderStatus(order.status);
                          const actionLabel =
                            order.status === 'pending'
                              ? k.startPreparing
                              : order.status === 'preparing'
                                ? k.markReady
                                : order.status === 'ready'
                                  ? k.markServed
                                  : null;

                          return (
                            <article
                              key={order.id}
                              className={`kds-ticket${isUrgent ? ' is-urgent' : ''}`}
                            >
                              <div className="kds-ticket-head">
                                <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
                                  <span className="kds-order-no">{order.orderNumber}</span>
                                  <span className="kds-table-pill">{order.tableCode}</span>
                                </div>
                                <span className={`kds-timer${isUrgent ? ' is-urgent' : ''}`}>
                                  {k.minsAgo(elapsedMins)}
                                </span>
                              </div>

                              <ul className="kds-items">
                                {order.items.map((item) => (
                                  <li key={item.id} className="kds-item">
                                    <div className="kds-item-row">
                                      <span className="kds-qty">{item.quantity}×</span>
                                      <span>{locale === 'tr' ? item.nameTr : item.nameEn}</span>
                                    </div>
                                    {item.modifiers.map((mod) => (
                                      <span key={mod.id} className="kds-mod">
                                        + {locale === 'tr' ? mod.nameTr : mod.nameEn}
                                      </span>
                                    ))}
                                  </li>
                                ))}
                              </ul>

                              {order.notes ? (
                                <div className="kds-note">
                                  {k.notePrefix} {order.notes}
                                </div>
                              ) : null}

                              <div className="kds-ticket-foot">
                                <span className="mono small num">{formatTry(order.totalKurus)}</span>
                                {next && actionLabel ? (
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={busyOrderId === order.id}
                                    onClick={() => handleAdvanceOrder(order)}
                                  >
                                    {actionLabel}
                                  </button>
                                ) : (
                                  <span
                                    className={`badge ${order.status === 'cancelled' ? 'badge-negative' : 'badge-positive'}`}
                                  >
                                    {t.orderStatus[order.status]}
                                  </span>
                                )}
                              </div>
                            </article>
                          );
                        })
                      )}
                      {isHistory ? renderPager('recentOrders', k.history) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </section>
    </StaffShell>
  );
}
