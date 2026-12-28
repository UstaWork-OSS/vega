'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { StaffShell } from '@/components/StaffShell';
import type {
  AdminTableDto,
  Locale,
  StaffUserDto,
  TableOccupancy,
  TableZone,
} from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { readClientLocale, writeClientLocale } from '@/lib/i18n';
import { qrToSvg } from '@/lib/qr';
import { resolveStaffError } from '@/lib/staff-errors';
import { vegaClient } from '@/lib/vega-client';
import { TableVisitPanel } from './_components/TableVisitPanel';
import { TentCardSheet } from './_components/TentCardSheet';
import './tables.css';

function guestMenuUrl(appUrl: string, code: string): string {
  return `${appUrl.replace(/\/$/, '')}/t/${encodeURIComponent(code)}`;
}

type TableStatus = TableOccupancy | 'inactive';

const ZONES: readonly TableZone[] = ['main_hall', 'garden'];
const ZONE_FILTERS: readonly ('all' | TableZone)[] = ['all', ...ZONES];
const OCCUPANCIES: readonly TableOccupancy[] = ['available', 'occupied', 'bill_requested'];
const STATUS_BADGES: Readonly<Record<TableStatus, string>> = {
  available: 'badge-info',
  occupied: 'badge-positive',
  bill_requested: 'badge-warning',
  inactive: 'badge-neutral',
};

/** A switched-off table takes no new guests, so it never counts as available. */
function statusOf(table: AdminTableDto): TableStatus {
  return table.occupancy === 'available' && !table.active ? 'inactive' : table.occupancy;
}

export function TablesClient() {
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>('en');
  const [user, setUser] = useState<StaffUserDto | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  const [tables, setTables] = useState<AdminTableDto[]>([]);
  // Counts changes made here: a refresh asked for before one is out of date.
  const changeCountRef = useRef(0);
  const [appUrl, setAppUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [zoneFilter, setZoneFilter] = useState<'all' | TableZone>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TableOccupancy>('all');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // The tables whose tent cards are being printed, or null.
  const [printTables, setPrintTables] = useState<AdminTableDto[] | null>(null);
  const closePrintSheet = useCallback(() => setPrintTables(null), []);

  // Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<AdminTableDto | null>(null);
  const [fieldCode, setFieldCode] = useState('');
  const [fieldLabelEn, setFieldLabelEn] = useState('');
  const [fieldLabelTr, setFieldLabelTr] = useState('');
  const [fieldSeats, setFieldSeats] = useState('4');
  const [fieldZone, setFieldZone] = useState<TableZone>('main_hall');
  const [fieldOccupancy, setFieldOccupancy] = useState<TableOccupancy>('available');
  const [fieldActive, setFieldActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const t = getDict(locale);
  const tb = t.tables;

  useEffect(() => {
    Promise.resolve().then(() => setLocale(readClientLocale()));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadTables = useCallback(async () => {
    setLoading(true);
    try {
      const res = await vegaClient.getTables();
      setTables(res.tables);
      setAppUrl(res.appUrl || window.location.origin);
      setSelectedId((prev) => (prev === null && res.tables.length > 0 ? res.tables[0].id : prev));
      setError(null);
    } catch (err) {
      const current = readClientLocale();
      setError(resolveStaffError(err, current, getDict(current).tables.loadError));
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
        void loadTables();
      })
      .catch(() => {
        router.replace('/login?next=%2Ftables');
      });
  }, [loadTables, router]);

  useEffect(() => {
    if (!user) return;
    const interval = window.setInterval(() => {
      const changeCount = changeCountRef.current;
      vegaClient
        .getTables()
        .then((res) => {
          if (changeCountRef.current === changeCount) setTables(res.tables);
        })
        .catch(() => {
          // Keeps the last known status; the next round tries again.
        });
    }, 10000);
    return () => window.clearInterval(interval);
  }, [user]);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    writeClientLocale(next);
  }

  const filteredTables = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tables.filter((tbl) => {
      if (zoneFilter !== 'all' && tbl.zone !== zoneFilter) return false;
      if (statusFilter !== 'all' && statusOf(tbl) !== statusFilter) return false;
      if (q) {
        const hay = `${tbl.code} ${tbl.labelEn} ${tbl.labelTr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tables, search, zoneFilter, statusFilter]);

  const selectedTable = useMemo(() => {
    return tables.find((tbl) => tbl.id === selectedId) ?? filteredTables[0] ?? null;
  }, [tables, selectedId, filteredTables]);

  const selectedStatus = selectedTable ? statusOf(selectedTable) : 'available';
  const selectedQrUrl = selectedTable ? guestMenuUrl(appUrl, selectedTable.code) : '';
  const selectedQrSvg = selectedQrUrl ? qrToSvg(selectedQrUrl, 184) : '';

  const activeTables = tables.filter((tbl) => tbl.active);

  function replaceTable(table: AdminTableDto) {
    changeCountRef.current += 1;
    setTables((prev) => prev.map((x) => (x.id === table.id ? table : x)));
  }

  function openNewDrawer() {
    setEditingTable(null);
    setFieldCode(`T-${String(tables.length + 1).padStart(2, '0')}`);
    setFieldLabelEn('');
    setFieldLabelTr('');
    setFieldSeats('4');
    setFieldZone(zoneFilter === 'all' ? 'main_hall' : zoneFilter);
    setFieldOccupancy('available');
    setFieldActive(true);
    setDrawerOpen(true);
  }

  function openEditDrawer(tbl: AdminTableDto) {
    setEditingTable(tbl);
    setFieldCode(tbl.code);
    setFieldLabelEn(tbl.labelEn);
    setFieldLabelTr(tbl.labelTr);
    setFieldSeats(String(tbl.seats));
    setFieldZone(tbl.zone);
    setFieldOccupancy(tbl.occupancy);
    setFieldActive(tbl.active);
    setDrawerOpen(true);
  }

  async function handleSaveTable(e: FormEvent) {
    e.preventDefault();
    if (!fieldCode.trim() || !fieldLabelEn.trim() || !fieldLabelTr.trim()) return;
    setSaving(true);
    const payload = {
      code: fieldCode.trim().toUpperCase(),
      labelEn: fieldLabelEn.trim(),
      labelTr: fieldLabelTr.trim(),
      seats: Math.max(1, Math.min(20, Number(fieldSeats) || 4)),
      zone: fieldZone,
      active: fieldActive,
      // Only a status the staff member changed is sent: saving another field
      // must not release the table or pin the status it happens to have.
      ...(fieldOccupancy !== (editingTable?.occupancy ?? 'available') ? { occupancy: fieldOccupancy } : {}),
    };

    try {
      if (editingTable) {
        const res = await vegaClient.updateTable(editingTable.id, payload);
        replaceTable(res.table);
        setSelectedId(res.table.id);
        setToast(tb.updated);
      } else {
        const res = await vegaClient.createTable(payload);
        changeCountRef.current += 1;
        setTables((prev) => [...prev, res.table]);
        setSelectedId(res.table.id);
        setToast(tb.created);
      }
      setDrawerOpen(false);
    } catch (err) {
      setToast(resolveStaffError(err, locale, tb.saveError));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTable() {
    if (!editingTable) return;
    if (!window.confirm(tb.confirmDeleteTable)) return;
    try {
      await vegaClient.deleteTable(editingTable.id);
      changeCountRef.current += 1;
      setTables((prev) => prev.filter((x) => x.id !== editingTable.id));
      if (selectedId === editingTable.id) {
        setSelectedId(null);
      }
      setDrawerOpen(false);
      setToast(tb.deleted);
    } catch (err) {
      setToast(resolveStaffError(err, locale, tb.deleteError));
    }
  }

  function handleDownloadSvg() {
    if (!selectedTable || !selectedQrUrl) return;
    const svg = qrToSvg(selectedQrUrl, 512);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `table-${selectedTable.code}-qr.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  if (authLoading || !user) {
    return <main id="main" className="content" aria-busy="true" />;
  }

  return (
    <StaffShell user={user} locale={locale} onLocaleChange={handleLocaleChange}>
      <header className="page-header">
        <div>
          <p className="eyebrow">{tb.eyebrow}</p>
          <h1>{tb.title}</h1>
          <p>{tb.subtitle}</p>
        </div>
        <div className="cluster">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={activeTables.length === 0}
            onClick={() => setPrintTables(activeTables)}
          >
            {tb.printAll}
          </button>
          <button type="button" className="btn btn-primary" onClick={openNewDrawer}>
            {tb.create}
          </button>
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label={tb.zoneAria}>
        {ZONE_FILTERS.map((zone) => (
          <button
            key={zone}
            type="button"
            className="tab"
            role="tab"
            aria-selected={zoneFilter === zone}
            onClick={() => setZoneFilter(zone)}
          >
            <span>{zone === 'all' ? tb.all : tb.zones[zone]}</span>
            <span className="count" style={{ marginLeft: 6 }}>
              {zone === 'all' ? tables.length : tables.filter((tbl) => tbl.zone === zone).length}
            </span>
          </button>
        ))}
      </div>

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
            placeholder={tb.searchPlaceholder}
            aria-label={tb.searchAria}
          />
        </label>

        <div className="cluster" role="group" aria-label={tb.filterAria}>
          <button
            type="button"
            className="chip"
            aria-pressed={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
          >
            {tb.all}
          </button>
          {OCCUPANCIES.map((status) => (
            <button
              key={status}
              type="button"
              className="chip"
              aria-pressed={statusFilter === status}
              onClick={() => setStatusFilter(status)}
            >
              {tb.status[status]}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="card" style={{ padding: 'var(--space-6)' }} aria-busy="true">
          <p className="muted">{tb.loading}</p>
        </div>
      ) : error ? (
        <div className="callout callout-negative" role="alert">
          <span>{error}</span>
        </div>
      ) : (
        <div className="tables-layout">
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">{tb.listTitle}</h2>
              <span className="mono small muted">{filteredTables.length}</span>
            </div>
            {filteredTables.length === 0 ? (
              <div className="empty-state">
                <h3>{tb.emptyTitle}</h3>
                <p>{tb.emptyDesc}</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setSearch('');
                    setZoneFilter('all');
                    setStatusFilter('all');
                  }}
                >
                  {t.resetFilters}
                </button>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{tb.colCode}</th>
                      <th>{tb.colTable}</th>
                      <th>{tb.zone}</th>
                      <th className="num">{tb.colSeats}</th>
                      <th>{tb.colStatus}</th>
                      <th>
                        <span className="visually-hidden">{tb.colActions}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTables.map((tbl) => (
                      <tr
                        key={tbl.id}
                        className={selectedTable?.id === tbl.id ? 'tables-row-active' : undefined}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedId(tbl.id)}
                      >
                        <td className="mono">
                          <strong>{tbl.code}</strong>
                        </td>
                        <td>
                          <span className="cell-primary">{locale === 'tr' ? tbl.labelTr : tbl.labelEn}</span>
                          <span className="cell-sub">{locale === 'tr' ? tbl.labelEn : tbl.labelTr}</span>
                        </td>
                        <td>{tb.zones[tbl.zone]}</td>
                        <td className="num">{tbl.seats}</td>
                        <td>
                          <span className={`badge ${STATUS_BADGES[statusOf(tbl)]}`}>
                            {tb.status[statusOf(tbl)]}
                          </span>
                        </td>
                        <td className="num">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditDrawer(tbl);
                            }}
                          >
                            {tb.edit}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {selectedTable ? (
            <aside className="qr-sheet" aria-label={tb.qrPreviewAria}>
              <div className="qr-top">
                <span className="qr-t">{tb.tableTitle(selectedTable.code)}</span>
                <span className={`badge ${STATUS_BADGES[selectedStatus]}`}>{tb.status[selectedStatus]}</span>
              </div>
              <p className="small muted">
                {locale === 'tr' ? selectedTable.labelTr : selectedTable.labelEn} ·{' '}
                {tb.seatsUnit(selectedTable.seats)} · {tb.zones[selectedTable.zone]}
              </p>

              <TableVisitPanel
                key={selectedTable.id}
                table={selectedTable}
                locale={locale}
                onTableChange={replaceTable}
                onMessage={setToast}
              />

              <div className="tables-qr-box">
                <div dangerouslySetInnerHTML={{ __html: selectedQrSvg }} />
                <span className="tables-qr-url">{selectedQrUrl}</span>
              </div>

              <div className="stack" style={{ '--gap': 'var(--space-2)' } as React.CSSProperties}>
                <Link className="btn btn-primary btn-block" href={`/t/${selectedTable.code}`}>
                  {tb.launchGuest(selectedTable.code)}
                </Link>
                <div className="grid-2" style={{ '--gap': 'var(--space-2)' } as React.CSSProperties}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadSvg}>
                    {tb.downloadSvg}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setPrintTables([selectedTable])}
                  >
                    {tb.printTent}
                  </button>
                </div>
              </div>
            </aside>
          ) : null}
        </div>
      )}

      {drawerOpen ? (
        <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)}>
          <aside
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="tables-drawer-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <h2 id="tables-drawer-title">{editingTable ? tb.editTitle : tb.createTitle}</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label={t.close}
                onClick={() => setDrawerOpen(false)}
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveTable} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <div className="drawer-body">
                <div className="field">
                  <label className="label" htmlFor="table-code">
                    {tb.codeLabel}
                  </label>
                  <input
                    id="table-code"
                    className="input mono"
                    required
                    value={fieldCode}
                    onChange={(e) => setFieldCode(e.target.value)}
                    placeholder={tb.codePlaceholder}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="table-label-en">
                    {tb.nameEn}
                  </label>
                  <input
                    id="table-label-en"
                    className="input"
                    required
                    value={fieldLabelEn}
                    onChange={(e) => setFieldLabelEn(e.target.value)}
                    placeholder={tb.nameEnPlaceholder}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="table-label-tr">
                    {tb.nameTr}
                  </label>
                  <input
                    id="table-label-tr"
                    className="input"
                    required
                    value={fieldLabelTr}
                    onChange={(e) => setFieldLabelTr(e.target.value)}
                    placeholder={tb.nameTrPlaceholder}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="table-seats">
                    {tb.seatsLabel}
                  </label>
                  <input
                    id="table-seats"
                    className="input num"
                    type="number"
                    min="1"
                    max="20"
                    required
                    value={fieldSeats}
                    onChange={(e) => setFieldSeats(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="table-zone">
                    {tb.zone}
                  </label>
                  <select
                    id="table-zone"
                    className="select"
                    value={fieldZone}
                    onChange={(e) => setFieldZone(e.target.value as TableZone)}
                  >
                    {ZONES.map((zone) => (
                      <option key={zone} value={zone}>
                        {tb.zones[zone]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="table-status">
                    {tb.colStatus}
                  </label>
                  <select
                    id="table-status"
                    className="select"
                    value={fieldOccupancy}
                    onChange={(e) => setFieldOccupancy(e.target.value as TableOccupancy)}
                  >
                    {OCCUPANCIES.map((status) => (
                      <option key={status} value={status}>
                        {tb.status[status]}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    className="switch"
                    role="switch"
                    checked={fieldActive}
                    onChange={(e) => setFieldActive(e.target.checked)}
                  />
                  <span>{tb.activeQr}</span>
                </label>
              </div>
              <div className="drawer-footer spread">
                {editingTable ? (
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleDeleteTable()}>
                    {tb.delete}
                  </button>
                ) : (
                  <span />
                )}
                <div className="cluster">
                  <button type="button" className="btn btn-secondary" onClick={() => setDrawerOpen(false)}>
                    {tb.cancel}
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    {saving ? tb.saving : tb.save}
                  </button>
                </div>
              </div>
            </form>
          </aside>
        </div>
      ) : null}

      {printTables ? (
        <TentCardSheet
          cards={printTables.map((table) => ({ table, url: guestMenuUrl(appUrl, table.code) }))}
          locale={locale}
          onDone={closePrintSheet}
        />
      ) : null}

      <div className="toast-region" aria-live="polite">
        {toast ? <div className="toast">{toast}</div> : null}
      </div>
    </StaffShell>
  );
}
