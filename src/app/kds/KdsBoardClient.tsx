'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StaffShell } from '@/components/StaffShell';
import type {
  KdsBoardResponse,
  Locale,
  OrderDto,
  OrderStatus,
  StaffUserDto,
  WaiterCallDto,
} from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { formatTry, readClientLocale, writeClientLocale } from '@/lib/i18n';
import { resolveStaffError } from '@/lib/staff-errors';
import { ApiClientError, vegaClient } from '@/lib/vega-client';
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
  const [board, setBoard] = useState<KdsBoardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
    try {
      const data = await vegaClient.getKdsBoard();
      setBoard(data);
      setError(null);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace('/login?next=/kds');
        return;
      }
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

  async function handleAdvanceOrder(order: OrderDto) {
    const next = nextOrderStatus(order.status);
    if (!next || busyOrderId === order.id) return;
    setBusyOrderId(order.id);
    try {
      const res = await vegaClient.updateOrderStatus(order.id, { status: next });
      setBoard((prev) =>
        prev
          ? {
              ...prev,
              orders: prev.orders.map((o) => (o.id === order.id ? res.order : o)),
            }
          : prev,
      );
    } catch (err) {
      setError(resolveStaffError(err, locale, getDict(locale).kds.statusError));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleCallAction(call: WaiterCallDto, status: 'acknowledged' | 'resolved') {
    if (busyCallId === call.id) return;
    setBusyCallId(call.id);
    try {
      const res = await vegaClient.resolveWaiterCall(call.id, { status });
      setBoard((prev) =>
        prev
          ? {
              ...prev,
              waiterCalls: prev.waiterCalls.map((c) => (c.id === call.id ? res.call : c)),
            }
          : prev,
      );
    } catch (err) {
      setError(resolveStaffError(err, locale, getDict(locale).kds.callError));
    } finally {
      setBusyCallId(null);
    }
  }

  const t = getDict(locale);
  const k = t.kds;

  const activeCalls = useMemo(() => {
    if (!board) return [];
    return board.waiterCalls.filter((c) => c.status !== 'resolved');
  }, [board]);

  const visibleColumns = useMemo(() => {
    return filter === 'active' ? BOARD_COLUMNS.filter((c) => c !== 'served') : BOARD_COLUMNS;
  }, [filter]);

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

          <section aria-labelledby="kds-alerts-heading">
            <div className="spread" style={{ marginBottom: 'var(--space-2)' }}>
              <h2 className="kicker" id="kds-alerts-heading">
                {k.alertsHeading}
              </h2>
              <span className="mono small muted">{k.alertsActive(activeCalls.length)}</span>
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
          </section>

          <section aria-labelledby="kds-board-heading">
            <h2 className="visually-hidden" id="kds-board-heading">
              {k.title}
            </h2>
            {loading && !board ? (
              <p className="muted" role="status">
                {k.loading}
              </p>
            ) : (
              <div className="kds-board">
                {visibleColumns.map((colStatus) => {
                  const colOrders = (board?.orders ?? []).filter((o) => o.status === colStatus);
                  return (
                    <div key={colStatus} className="kds-col">
                      <div className="kds-col-head">
                        <h3 className="kds-col-title">{t.orderStatus[colStatus]}</h3>
                        <span className="badge badge-neutral">{colOrders.length}</span>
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
                                  <span className="badge badge-positive">
                                    {t.orderStatus[order.status]}
                                  </span>
                                )}
                              </div>
                            </article>
                          );
                        })
                      )}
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
