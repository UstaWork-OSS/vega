'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StaffShell } from '@/components/StaffShell';
import type { AdminOverviewResponse, Locale, StaffUserDto } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { formatTry, readClientLocale, writeClientLocale } from '@/lib/i18n';
import { resolveStaffError } from '@/lib/staff-errors';
import { ApiClientError, vegaClient } from '@/lib/vega-client';
import './admin.css';

const SERVICE_START_HOUR = 11;
const SERVICE_END_HOUR = 23;
const CHART_BASELINE_Y = 180;
const CHART_PLOT_HEIGHT = 150;
const CHART_BAR_SLOT = 44;

export function AdminOverviewClient() {
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>('en');
  const [user, setUser] = useState<StaffUserDto | null>(null);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.resolve().then(() => setLocale(readClientLocale()));
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await vegaClient.getAdminOverview());
      setError(null);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace('/login?next=/admin');
        return;
      }
      if (err instanceof ApiClientError && err.status === 403) {
        router.replace('/kds');
        return;
      }
      const current = readClientLocale();
      setError(resolveStaffError(err, current, getDict(current).admin.loadError));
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
        if (res.user.role !== 'admin') {
          router.replace('/kds');
          return;
        }
        setUser(res.user);
        return loadOverview();
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiClientError && err.status === 401) {
          router.replace('/login?next=/admin');
          return;
        }
        setError(getDict(readClientLocale()).admin.sessionError);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadOverview, router]);

  useEffect(() => {
    if (!user) return;
    const interval = window.setInterval(() => {
      loadOverview();
    }, 10000);
    return () => window.clearInterval(interval);
  }, [user, loadOverview]);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    writeClientLocale(next);
  }

  const t = getDict(locale);
  const a = t.admin;

  const serviceHours = useMemo(() => {
    const rows = overview?.hourlyOrders ?? [];
    return rows.filter((r) => r.hour >= SERVICE_START_HOUR && r.hour <= SERVICE_END_HOUR);
  }, [overview]);

  const chartMax = useMemo(() => {
    const rawMax = Math.max(1, ...serviceHours.map((r) => r.count));
    return Math.max(3, Math.ceil(rawMax / 3) * 3);
  }, [serviceHours]);

  const hourlyBars = useMemo(() => {
    const rawMax = Math.max(1, ...serviceHours.map((r) => r.count));
    return serviceHours.map((row, idx) => {
      const height =
        row.count > 0 ? Math.max(8, Math.round((row.count / chartMax) * CHART_PLOT_HEIGHT)) : 1;
      return {
        hour: row.hour,
        label: `${row.hour}:00`,
        val: row.count,
        x: 56 + idx * CHART_BAR_SLOT,
        y: CHART_BASELINE_Y - height,
        height,
        isPeak: row.count > 0 && row.count === rawMax,
      };
    });
  }, [serviceHours, chartMax]);

  const yAxisTicks = [chartMax, (chartMax * 2) / 3, chartMax / 3, 0].map((value, idx) => ({
    value: Math.round(value),
    y: 30 + idx * 50,
  }));

  if (!user) {
    return (
      <main id="main" className="auth" aria-busy="true">
        <p className="muted">{a.loading}</p>
      </main>
    );
  }

  const topItem = overview?.topItems[0] ?? null;

  return (
    <StaffShell user={user} locale={locale} onLocaleChange={handleLocaleChange}>
      <section id="admin" data-screen="admin" aria-label={a.title}>
        <div className="stack" style={{ '--gap': 'var(--space-6)' } as React.CSSProperties}>
          <header className="page-header">
            <div>
              <p className="eyebrow">{a.eyebrow}</p>
              <h1>{a.title}</h1>
              <p>{a.subtitle}</p>
            </div>
            <div className="cluster">
              <Link className="btn btn-secondary" href="/kds">
                {a.openKds}
              </Link>
              <Link className="btn btn-primary" href="/catalog">
                {a.manageMenu}
              </Link>
            </div>
          </header>

          {error ? (
            <div className="callout callout-negative spread" role="alert">
              <span>{error}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={loadOverview}>
                {a.retry}
              </button>
            </div>
          ) : null}

          {loading && !overview ? (
            <p className="muted" role="status">
              {a.loading}
            </p>
          ) : overview ? (
            <>
              <section className="kpi-grid" aria-label={a.summaryAria}>
                <div className="kpi">
                  <span className="kpi-label">{a.kpiRevLabel}</span>
                  <span className="kpi-value num">{formatTry(overview.todayRevenueKurus)}</span>
                  <span className="kpi-delta">{a.kpiRevNote}</span>
                </div>
                <div className="kpi">
                  <span className="kpi-label">{a.kpiOrdLabel}</span>
                  <span className="kpi-value num">{overview.todayOrderCount}</span>
                  <span className="kpi-delta">{a.kpiOrdNote(overview.activeOrderCount)}</span>
                </div>
                <div className="kpi">
                  <span className="kpi-label">{a.kpiTablesLabel}</span>
                  <span className="kpi-value num">
                    {overview.tablesOccupied} / {overview.tablesTotal}
                  </span>
                  <span className="kpi-delta">{a.kpiTablesNote(overview.openWaiterCallCount)}</span>
                </div>
                <div className="kpi">
                  <span className="kpi-label">{a.kpiMenuLabel}</span>
                  <span className="kpi-value num">
                    {overview.itemsAvailable} / {overview.itemsTotal}
                  </span>
                  <span className="kpi-delta">{a.kpiMenuNote}</span>
                </div>
              </section>

              <div className="grid-2">
                <article className="card">
                  <div className="card-header">
                    <h2 className="card-title">{a.ordersTitle}</h2>
                    <Link className="btn btn-ghost btn-sm" href="/kds">
                      {a.viewKds}
                    </Link>
                  </div>
                  <div className="card-body">
                    {overview.recentOrders.length === 0 ? (
                      <p className="small muted">{a.noOrders}</p>
                    ) : (
                      <div className="admin-feed-list">
                        {overview.recentOrders.slice(0, 6).map((order) => (
                          <div key={order.id} className="admin-feed-row">
                            <div className="admin-feed-meta">
                              <span className="admin-feed-title">
                                {order.orderNumber} · {order.tableCode}
                              </span>
                              <span className="admin-feed-sub">
                                {a.itemsCount(order.items.length)} ·{' '}
                                {locale === 'tr' ? order.tableLabelTr : order.tableLabelEn}
                              </span>
                            </div>
                            <div className="admin-feed-right">
                              <span className="badge badge-neutral">{t.orderStatus[order.status]}</span>
                              <span className="mono small num">{formatTry(order.totalKurus)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </article>

                <article className="card">
                  <div className="card-header">
                    <h2 className="card-title">{a.callsTitle}</h2>
                    <Link className="btn btn-ghost btn-sm" href="/tables">
                      {a.tablesLink}
                    </Link>
                  </div>
                  <div className="card-body">
                    {overview.openCalls.length === 0 ? (
                      <p className="small muted">{a.noCalls}</p>
                    ) : (
                      <div className="admin-feed-list">
                        {overview.openCalls.map((call) => (
                          <div key={call.id} className="admin-feed-row">
                            <div className="admin-feed-meta">
                              <span className="admin-feed-title">
                                {call.tableCode} · {t.waiterCallKind[call.kind]}
                              </span>
                              <span className="admin-feed-sub">
                                {locale === 'tr' ? call.tableLabelTr : call.tableLabelEn}
                              </span>
                            </div>
                            <div className="admin-feed-right">
                              <span
                                className={`badge ${call.kind === 'bill' ? 'badge-negative' : 'badge-warning'}`}
                              >
                                {t.waiterCallStatus[call.status]}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              </div>

              <article className="card">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">{a.chartTitle}</h2>
                    <p className="small muted">{a.chartSub}</p>
                  </div>
                  <span className="badge badge-accent">{a.chartBadge}</span>
                </div>
                <div className="card-body">
                  <div className="admin-chart-wrap" role="group" aria-label={a.chartTitle} tabIndex={0}>
                    <svg
                      className="admin-chart-svg"
                      viewBox="0 0 640 220"
                      role="img"
                      aria-label={a.chartAria}
                    >
                      <g stroke="var(--color-border-strong)" strokeDasharray="4 4" strokeWidth="1">
                        {yAxisTicks.map((tick) => (
                          <line key={tick.y} x1="44" y1={tick.y} x2="620" y2={tick.y} />
                        ))}
                      </g>
                      <g
                        fontFamily="var(--font-mono)"
                        fontSize="11"
                        fontWeight="700"
                        fill="var(--color-text-muted)"
                        textAnchor="end"
                      >
                        {yAxisTicks.map((tick) => (
                          <text key={`label-${tick.y}`} x="36" y={tick.y + 4}>
                            {tick.value}
                          </text>
                        ))}
                      </g>
                      <g>
                        {hourlyBars.map((bar) => (
                          <rect
                            key={bar.hour}
                            x={bar.x}
                            y={bar.y}
                            width="28"
                            height={bar.height}
                            rx="6"
                            fill={bar.isPeak ? 'var(--color-highlight)' : 'var(--color-accent)'}
                            stroke={bar.isPeak ? 'var(--color-text)' : 'none'}
                            strokeWidth={bar.isPeak ? '2' : '0'}
                          >
                            <title>
                              {bar.label} · {bar.val}
                            </title>
                          </rect>
                        ))}
                      </g>
                      <g
                        fontFamily="var(--font-mono)"
                        fontSize="10"
                        fontWeight="700"
                        fill="var(--color-text-muted)"
                        textAnchor="middle"
                      >
                        {hourlyBars.map((bar) => (
                          <text key={bar.hour} x={bar.x + 14} y="204">
                            {bar.label}
                          </text>
                        ))}
                      </g>
                    </svg>
                  </div>
                </div>
                <div className="card-footer spread">
                  <span className="label">{a.kpiTopLabel}</span>
                  <span className="small">
                    {topItem ? (
                      <>
                        <strong>{locale === 'tr' ? topItem.nameTr : topItem.nameEn}</strong> ·{' '}
                        {a.kpiTopSold(topItem.quantitySold)}
                      </>
                    ) : (
                      a.kpiTopEmpty
                    )}
                  </span>
                </div>
              </article>
            </>
          ) : null}
        </div>
      </section>
    </StaffShell>
  );
}
