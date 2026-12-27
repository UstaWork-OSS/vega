'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { Locale, RestaurantTableDto } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { qrToSvg } from '@/lib/qr';

export interface TentCard {
  table: RestaurantTableDto;
  url: string;
}

interface TentCardSheetProps {
  cards: TentCard[];
  locale: Locale;
  onDone: () => void;
}

/**
 * One QR tent card per table, visible on paper only. Opens the print dialog
 * once the cards and their fonts are ready, and reports when it is closed.
 */
export function TentCardSheet({ cards, locale, onDone }: TentCardSheetProps) {
  const t = getDict(locale);

  useEffect(() => {
    let cancelled = false;
    window.addEventListener('afterprint', onDone);
    void document.fonts.ready.then(() => {
      if (!cancelled) window.print();
    });
    return () => {
      cancelled = true;
      window.removeEventListener('afterprint', onDone);
    };
  }, [onDone]);

  return createPortal(
    <div className="print-sheet">
      {cards.map(({ table, url }) => (
        <section key={table.id} className="tent-card">
          <span className="tent-brand">{t.brand}</span>
          <span className="tent-code">{t.tables.tableTitle(table.code)}</span>
          <span className="tent-name">{locale === 'tr' ? table.labelTr : table.labelEn}</span>
          <div className="tent-qr" dangerouslySetInnerHTML={{ __html: qrToSvg(url, 220) }} />
          <span className="tent-hint">{t.tables.tentHint}</span>
          <span className="tent-url">{url}</span>
        </section>
      ))}
    </div>,
    document.body,
  );
}
