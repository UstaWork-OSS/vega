'use client';

import { useEffect, useState } from 'react';
import {
  RESTAURANT_TIME_ZONE,
  type AdminTableDto,
  type Locale,
  type UpsertTableRequest,
} from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { resolveStaffError } from '@/lib/staff-errors';
import { vegaClient } from '@/lib/vega-client';

interface TableVisitPanelProps {
  table: AdminTableDto;
  locale: Locale;
  onTableChange: (table: AdminTableDto) => void;
  onMessage: (message: string) => void;
}

interface VisitCode {
  code: string;
  expiresAtMs: number;
}

function formatTime(ms: number, locale: Locale): string {
  return new Date(ms).toLocaleTimeString(locale === 'tr' ? 'tr-TR' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: RESTAURANT_TIME_ZONE,
  });
}

function minutesUntil(ms: number): number {
  return Math.max(1, Math.ceil((ms - Date.now()) / 60_000));
}

/**
 * Opens a table for its guests and ends their access. The code lives only in
 * this component's state: render it with the table's id as key, so that another
 * table starts without it.
 */
export function TableVisitPanel({ table, locale, onTableChange, onMessage }: TableVisitPanelProps) {
  const [visit, setVisit] = useState<VisitCode | null>(null);
  const [minutesLeft, setMinutesLeft] = useState(0);
  const [busy, setBusy] = useState<'open' | 'release' | null>(null);
  const v = getDict(locale).tables.visit;

  // Released or switched off elsewhere: the code no longer works.
  if (visit && (!table.active || table.occupancy === 'available')) {
    setVisit(null);
  }

  useEffect(() => {
    if (!visit) return;
    const timer = window.setInterval(() => {
      if (Date.now() >= visit.expiresAtMs) setVisit(null);
      else setMinutesLeft(minutesUntil(visit.expiresAtMs));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [visit]);

  async function handleOpen() {
    setBusy('open');
    try {
      const res = await vegaClient.openTableVisit(table.id);
      const expiresAtMs = new Date(res.expiresAt).getTime();
      setMinutesLeft(minutesUntil(expiresAtMs));
      setVisit({ code: res.code, expiresAtMs });
      onTableChange(res.table);
    } catch (err) {
      onMessage(resolveStaffError(err, locale, v.openError));
    } finally {
      setBusy(null);
    }
  }

  async function handleRelease() {
    if (!window.confirm(v.confirmRelease(table.code))) return;
    setBusy('release');
    const payload: UpsertTableRequest = {
      code: table.code,
      labelEn: table.labelEn,
      labelTr: table.labelTr,
      seats: table.seats,
      zone: table.zone,
      active: table.active,
      occupancy: 'available',
    };
    try {
      const res = await vegaClient.updateTable(table.id, payload);
      setVisit(null);
      onTableChange(res.table);
      onMessage(v.released);
    } catch (err) {
      onMessage(resolveStaffError(err, locale, v.releaseError));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="tables-visit" aria-labelledby="table-visit-title">
      <h3 id="table-visit-title">{v.title}</h3>
      <p className="small muted">{table.active ? v.hint : v.inactiveHint}</p>

      <div role="status">
        {visit ? (
          <div className="tables-visit-code">
            <span className="eyebrow">{v.codeLabel}</span>
            <strong>{visit.code}</strong>
          </div>
        ) : null}
      </div>
      {visit ? (
        <>
          <p className="small">{v.expires(formatTime(visit.expiresAtMs, locale), minutesLeft)}</p>
          <p className="caption">{v.onceNote}</p>
        </>
      ) : null}

      <button
        type="button"
        className="btn btn-primary btn-block"
        disabled={!table.active || busy !== null}
        onClick={() => void handleOpen()}
      >
        {busy === 'open' ? v.opening : visit ? v.newCode : v.open}
      </button>
      <button
        type="button"
        className="btn btn-secondary btn-block"
        disabled={table.occupancy === 'available' || busy !== null}
        onClick={() => void handleRelease()}
      >
        {busy === 'release' ? v.releasing : v.release}
      </button>
    </section>
  );
}
