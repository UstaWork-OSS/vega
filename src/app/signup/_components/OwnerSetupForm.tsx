'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AccountFields } from '@/components/AccountFields';
import type { CreateKitchenAccountRequest, Locale } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { resolveStaffError } from '@/lib/staff-errors';
import { vegaClient } from '@/lib/vega-client';

/** Creates the first admin account; the server signs it in with the same request. */
export function OwnerSetupForm({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [setupCode, setSetupCode] = useState('');
  const [account, setAccount] = useState<CreateKitchenAccountRequest>({ name: '', email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const t = getDict(locale).signup;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await vegaClient.setupOwner({ setupCode, ...account });
      router.replace('/admin');
      router.refresh();
    } catch (err) {
      setError(resolveStaffError(err, locale, t.setupError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="stack" onSubmit={handleSubmit}>
      {error ? (
        <div className="callout callout-negative" role="alert">
          <span>{error}</span>
        </div>
      ) : null}
      <div className="field">
        <label className="label" htmlFor="owner-setup-code">
          {t.setupCodeLabel}
        </label>
        <input
          id="owner-setup-code"
          className="input mono"
          autoComplete="off"
          spellCheck={false}
          required
          maxLength={100}
          aria-describedby="owner-setup-code-hint"
          value={setupCode}
          onChange={(e) => setSetupCode(e.target.value)}
        />
        <p className="hint" id="owner-setup-code-hint">
          {t.setupCodeHint}
        </p>
      </div>
      <AccountFields idPrefix="owner" locale={locale} value={account} onChange={setAccount} />
      <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
        {submitting ? t.setupSubmitting : t.setupSubmit}
      </button>
    </form>
  );
}
