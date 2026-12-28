'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { StaffNavIcon } from '@/components/StaffNavIcon';
import type { Locale, StaffUserDto } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { vegaClient } from '@/lib/vega-client';

interface StaffShellProps {
  user: StaffUserDto;
  locale: Locale;
  onLocaleChange: (next: Locale) => void;
  children: ReactNode;
}

export function StaffShell({ user, locale, onLocaleChange, children }: StaffShellProps) {
  const pathname = usePathname();
  // True after signing out and while a restored page checks its session.
  const [concealed, setConcealed] = useState(false);
  const t = getDict(locale);

  useEffect(() => {
    // Keeps screen readers and Turkish capitals (i -> İ) right after a reload.
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    // The back button can restore a page as it was, without asking the server.
    function onPageShow(e: PageTransitionEvent) {
      if (!e.persisted) return;
      setConcealed(true);
      vegaClient
        .me()
        .then((res) => {
          if (res.user.id === user.id && res.user.role === user.role) setConcealed(false);
          else window.location.reload();
        })
        .catch(() => window.location.replace(`/login?next=${encodeURIComponent(pathname)}`));
    }
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [pathname, user.id, user.role]);

  const isAdmin = user.role === 'admin';
  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  async function handleSignOut() {
    setConcealed(true);
    try {
      await vegaClient.logout();
    } catch {
      // The sign-in page sends a session that is still open back to its start.
    }
    // A full page load also drops every staff page the router kept in memory.
    window.location.replace('/login');
  }

  if (concealed) {
    return <main id="main" className="content" aria-busy="true" />;
  }

  return (
    <div className="app">
      <aside className="sidebar" aria-label={t.staff.navAria}>
        <Link className="sidebar-brand" href={isAdmin ? '/admin' : '/kds'}>
          <span className="brand-mark">V</span>
          <span>{t.brand}</span>
        </Link>

        <nav className="nav" aria-label={t.staff.operationsAria}>
          <span className="nav-label">{t.staff.operations}</span>
          {isAdmin ? (
            <Link className="nav-link" href="/admin" aria-current={pathname === '/admin' ? 'page' : undefined}>
              <StaffNavIcon name="overview" />
              <span>{t.staff.overview}</span>
            </Link>
          ) : null}
          <Link className="nav-link" href="/kds" aria-current={pathname === '/kds' ? 'page' : undefined}>
            <StaffNavIcon name="kds" />
            <span>{t.staff.kds}</span>
          </Link>

          {isAdmin ? (
            <>
              <span className="nav-label">{t.staff.management}</span>
              <Link className="nav-link" href="/catalog" aria-current={pathname === '/catalog' ? 'page' : undefined}>
                <StaffNavIcon name="catalog" />
                <span>{t.staff.catalog}</span>
              </Link>
              <Link className="nav-link" href="/tables" aria-current={pathname === '/tables' ? 'page' : undefined}>
                <StaffNavIcon name="tables" />
                <span>{t.staff.tables}</span>
              </Link>
              <Link className="nav-link" href="/staff" aria-current={pathname === '/staff' ? 'page' : undefined}>
                <StaffNavIcon name="team" />
                <span>{t.staff.team}</span>
              </Link>
            </>
          ) : null}

          <span className="nav-label">{t.staff.guestView}</span>
          <Link className="nav-link" href="/t/T04">
            <StaffNavIcon name="guest" />
            <span>{t.staff.openQrMenu}</span>
          </Link>
        </nav>
      </aside>

      <div className="app-main-col">
        <nav className="staff-mobile-nav" aria-label={t.staff.mobileNavAria}>
          {isAdmin ? (
            <Link href="/admin" aria-current={pathname === '/admin' ? 'page' : undefined}>
              {t.staff.overview}
            </Link>
          ) : null}
          <Link href="/kds" aria-current={pathname === '/kds' ? 'page' : undefined}>
            {t.staff.kds}
          </Link>
          {isAdmin ? (
            <>
              <Link href="/catalog" aria-current={pathname === '/catalog' ? 'page' : undefined}>
                {t.staff.catalog}
              </Link>
              <Link href="/tables" aria-current={pathname === '/tables' ? 'page' : undefined}>
                {t.staff.tables}
              </Link>
              <Link href="/staff" aria-current={pathname === '/staff' ? 'page' : undefined}>
                {t.staff.team}
              </Link>
            </>
          ) : null}
          <Link href="/t/T04">{t.staff.guestQrMenu}</Link>
        </nav>

        <header className="topbar">
          <div className="cluster">
            <span className="badge badge-positive">{t.staff.singleTenantLive}</span>
            <span className="mono small muted">{t.taxShort}</span>
          </div>
          <div className="cluster">
            <div className="lang-toggle" role="group" aria-label={t.languageAria}>
              <button type="button" aria-pressed={locale === 'en'} onClick={() => onLocaleChange('en')}>
                EN
              </button>
              <button type="button" aria-pressed={locale === 'tr'} onClick={() => onLocaleChange('tr')}>
                TR
              </button>
            </div>
            <Link className="btn btn-secondary btn-sm" href="/t/T04">
              {t.staff.guestQrMenu}
            </Link>
            <span className="badge badge-accent">
              {isAdmin ? t.staff.roleAdmin : t.staff.roleKitchen}
            </span>
            <span className="avatar" title={user.name}>
              {initials || 'UV'}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleSignOut}>
              {t.staff.signOut}
            </button>
          </div>
        </header>

        <main className="content" id="main">
          {children}
        </main>
      </div>
    </div>
  );
}
