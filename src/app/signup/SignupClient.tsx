'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Locale } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { readClientLocale, writeClientLocale } from '@/lib/i18n';
import { OwnerSetupForm } from './_components/OwnerSetupForm';

/**
 * Closed once the restaurant has a staff account; unavailable while it has none
 * and the operator has not supplied a setup code.
 */
export type SetupState = 'closed' | 'unavailable' | 'open';

interface SignupClientProps {
  nextPath: string | null;
  setup: SetupState;
}

export function SignupClient({ nextPath, setup }: SignupClientProps) {
  const [locale, setLocale] = useState<Locale>('en');

  useEffect(() => {
    Promise.resolve().then(() => setLocale(readClientLocale()));
  }, []);

  const t = getDict(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    writeClientLocale(next);
  }

  const signInHref = nextPath
    ? `/login?next=${encodeURIComponent(nextPath)}`
    : '/login';

  return (
    <div className="auth-split">
      <aside className="auth-aside" aria-hidden="true">
        <div className="brand">
          <span className="brand-mark">V</span>
          <span>{t.brand}</span>
        </div>
        <h2>{t.login.asideTitle}</h2>
        <ul className="checklist">
          <li>{t.login.asideBullet1}</li>
          <li>{t.login.asideBullet2}</li>
          <li>{t.login.asideBullet3}</li>
        </ul>
      </aside>

      <main id="main" className="auth">
        <div className="auth-card">
          <div className="spread">
            <span className="eyebrow">{t.signup.eyebrow}</span>
            <div className="lang-toggle" role="group" aria-label={t.languageAria}>
              <button type="button" aria-pressed={locale === 'en'} onClick={() => handleLocaleChange('en')}>
                EN
              </button>
              <button type="button" aria-pressed={locale === 'tr'} onClick={() => handleLocaleChange('tr')}>
                TR
              </button>
            </div>
          </div>

          <div className="stack" style={{ '--gap': 'var(--space-2)' } as React.CSSProperties}>
            <h1>{setup === 'closed' ? t.signup.title : t.signup.setupTitle}</h1>
            <p className="muted small">{setup === 'closed' ? t.signup.subtitle : t.signup.setupSubtitle}</p>
          </div>

          {setup === 'open' ? (
            <OwnerSetupForm locale={locale} />
          ) : setup === 'unavailable' ? (
            <div className="callout callout-warning" role="note">
              <p className="small" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <strong>{t.signup.setupUnavailableTitle}</strong> {t.signup.setupUnavailableBody}
              </p>
            </div>
          ) : (
            <>
              <div className="callout">
                <p className="small">{t.signup.body}</p>
              </div>
              <Link className="btn btn-primary btn-block" href={signInHref}>
                {t.signup.signIn}
              </Link>
            </>
          )}

          <Link href="/" className="small muted">
            {t.signup.backToMenu}
          </Link>
        </div>
      </main>
    </div>
  );
}
