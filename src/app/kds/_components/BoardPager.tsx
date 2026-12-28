import type { Locale } from '@/lib/contract';
import { getDict } from '@/lib/copy';

interface BoardPagerProps {
  label: string;
  locale: Locale;
  page: number;
  total: number;
  hasNext: boolean;
  busy: boolean;
  onPrevious: () => void;
  onNext: () => void;
}

/** The total of one board list and, when it has several pages, the way through them. */
export function BoardPager({ label, locale, page, total, hasNext, busy, onPrevious, onNext }: BoardPagerProps) {
  const k = getDict(locale).kds;
  // aria-disabled instead of disabled: the button keeps the keyboard focus.
  const previousOff = busy || page === 1;
  const nextOff = busy || !hasNext;

  return (
    <nav className="spread" aria-label={label}>
      <span className="small muted">
        {label} · {k.total(total)}
      </span>
      {page > 1 || hasNext ? (
        <div className="cluster">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-disabled={previousOff}
            onClick={previousOff ? undefined : onPrevious}
          >
            {k.previous}
          </button>
          <span className="mono small" aria-live="polite">
            {k.page(page)}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-disabled={nextOff}
            onClick={nextOff ? undefined : onNext}
          >
            {k.next}
          </button>
        </div>
      ) : null}
    </nav>
  );
}
