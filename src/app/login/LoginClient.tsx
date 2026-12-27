'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { Locale } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { readClientLocale, writeClientLocale } from '@/lib/i18n';
import { DEMO_ROLES, demoCredentials } from '@/lib/demo';
import { staffLandingPath } from '@/lib/safe-redirect';
import { ApiClientError, vegaClient } from '@/lib/vega-client';

interface LoginClientProps {
  nextPath: string | null;
  /** Only where the demo accounts exist, so a live site never offers them. */
  showDemoAccounts: boolean;
}

export function LoginClient({ nextPath, showDemoAccounts }: LoginClientProps) {
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>('en');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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

  function fillDemoAccount(role: (typeof DEMO_ROLES)[number]) {
    const account = demoCredentials(role);
    setEmail(account.email);
    setPassword(account.password);
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await vegaClient.login({ email: email.trim(), password });
      const target = staffLandingPath(nextPath, res.user.role);
      router.replace(target);
      router.refresh();
    } catch (err) {
      const current = getDict(locale);
      if (err instanceof ApiClientError) {
        if (err.status === 429 || err.code === 'RATE_LIMITED') {
          setError(current.login.rateLimited);
        } else if (err.status === 401 || err.code === 'INVALID_CREDENTIALS') {
          setError(current.login.invalidCredentials);
        } else {
          setError(current.login.failed);
        }
      } else {
        setError(current.login.failed);
      }
    } finally {
      setSubmitting(false);
    }
  }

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
            <span className="eyebrow">{t.login.eyebrow}</span>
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
            <h1>{t.login.title}</h1>
            <p className="muted small">{t.login.subtitle}</p>
          </div>

          {error ? (
            <div className="callout callout-negative" role="alert">
              <span>{error}</span>
            </div>
          ) : null}

          <form className="stack" onSubmit={handleSubmit}>
            <div className="field">
              <label className="label" htmlFor="login-email">
                {t.login.emailLabel}
              </label>
              <input
                id="login-email"
                className="input"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t.login.emailPlaceholder}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="login-password">
                {t.login.passwordLabel}
              </label>
              <input
                id="login-password"
                className="input"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
              {submitting ? t.login.submitting : t.login.submit}
            </button>
          </form>

          {showDemoAccounts ? (
            <div className="callout" style={{ flexDirection: 'column', gap: 'var(--space-2)' }}>
              <span className="eyebrow">{t.login.demoHintTitle}</span>
              <span className="mono small" style={{ wordBreak: 'break-word' }}>
                {t.login.demoAdmin}
              </span>
              <span className="mono small" style={{ wordBreak: 'break-word' }}>
                {t.login.demoKitchen}
              </span>
              <div className="cluster" style={{ '--gap': 'var(--space-2)' } as React.CSSProperties}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => fillDemoAccount('admin')}
                >
                  {t.login.demoAdminUse}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => fillDemoAccount('kitchen')}
                >
                  {t.login.demoKitchenUse}
                </button>
              </div>
              <span className="caption">{t.login.demoNote}</span>
            </div>
          ) : null}

          <div className="spread">
            <Link href="/" className="small muted">
              {t.login.backToMenu}
            </Link>
            <Link href="/signup" className="small muted">
              {t.login.signupLink}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
