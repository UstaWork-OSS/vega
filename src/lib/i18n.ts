import type { Locale } from './contract';

const LOCALE_COOKIE = 'vega_locale';
const LOCALE_STORAGE_KEY = 'vega_locale';

export function normalizeLocale(value: string | null | undefined): Locale {
  return value === 'tr' ? 'tr' : 'en';
}

export function readClientLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'tr' || stored === 'en') return stored;
    const match = document.cookie.match(/(?:^|;\s*)vega_locale=(en|tr)/);
    if (match) return match[1] as Locale;
  } catch {
    // Ignore storage access errors
  }
  return 'en';
}

export function writeClientLocale(locale: Locale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; SameSite=Lax`;
    document.documentElement.lang = locale;
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Formats integer kurus (1/100 TRY) into Turkish Lira display string, e.g. ₺465 or ₺465,50.
 */
export function formatTry(kurus: number): string {
  const safe = Number.isFinite(kurus) ? Math.round(kurus) : 0;
  const lira = safe / 100;
  if (safe % 100 === 0) {
    return `₺${lira.toLocaleString('tr-TR', { maximumFractionDigits: 0 })}`;
  }
  return `₺${lira.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}