'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { AccountFields } from '@/components/AccountFields';
import { StaffShell } from '@/components/StaffShell';
import type {
  CreateKitchenAccountRequest,
  Locale,
  StaffMemberDto,
  StaffUserDto,
} from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { readClientLocale, writeClientLocale } from '@/lib/i18n';
import { resolveStaffError } from '@/lib/staff-errors';
import { vegaClient } from '@/lib/vega-client';

const EMPTY_ACCOUNT: CreateKitchenAccountRequest = { name: '', email: '', password: '' };

interface TeamClientProps {
  user: StaffUserDto;
  initialStaff: StaffMemberDto[];
}

export function TeamClient({ user, initialStaff }: TeamClientProps) {
  const [locale, setLocale] = useState<Locale>('en');
  const [staff, setStaff] = useState(initialStaff);
  const [account, setAccount] = useState<CreateKitchenAccountRequest>(EMPTY_ACCOUNT);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const t = getDict(locale);

  useEffect(() => {
    Promise.resolve().then(() => setLocale(readClientLocale()));
  }, []);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    writeClientLocale(next);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreated(null);
    setSubmitting(true);
    try {
      const { member } = await vegaClient.createKitchenAccount(account);
      setStaff((prev) => [...prev, member]);
      setCreated(member.name);
      setAccount(EMPTY_ACCOUNT);
    } catch (err) {
      setError(resolveStaffError(err, locale, t.team.createError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <StaffShell user={user} locale={locale} onLocaleChange={handleLocaleChange}>
      <header className="page-header">
        <div>
          <p className="eyebrow">{t.team.eyebrow}</p>
          <h1>{t.team.title}</h1>
          <p>{t.team.subtitle}</p>
        </div>
      </header>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <section className="card" aria-labelledby="team-list-title">
          <div className="card-header">
            <h2 className="card-title" id="team-list-title">
              {t.team.listTitle}
            </h2>
            <span className="mono small muted">{staff.length}</span>
          </div>
          <div className="table-wrap" role="group" aria-labelledby="team-list-title" tabIndex={0}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.team.nameLabel}</th>
                  <th>{t.team.roleLabel}</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <span className="cell-primary">{member.name}</span>
                      <span className="cell-sub">{member.email}</span>
                    </td>
                    <td>
                      <span className={`badge ${member.role === 'admin' ? 'badge-accent' : 'badge-neutral'}`}>
                        {member.role === 'admin' ? t.staff.roleAdmin : t.staff.roleKitchen}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card" aria-labelledby="team-new-title">
          <div className="card-header">
            <h2 className="card-title" id="team-new-title">
              {t.team.newTitle}
            </h2>
          </div>
          <form className="card-body stack" onSubmit={handleSubmit}>
            <p className="small muted">{t.team.newHint}</p>
            {error ? (
              <div className="callout callout-negative" role="alert">
                <span>{error}</span>
              </div>
            ) : null}
            {created ? (
              <div className="callout callout-positive" role="status">
                <span>{t.team.created(created)}</span>
              </div>
            ) : null}
            <AccountFields idPrefix="team" locale={locale} value={account} onChange={setAccount} />
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? t.team.submitting : t.team.submit}
            </button>
          </form>
        </section>
      </div>
    </StaffShell>
  );
}
