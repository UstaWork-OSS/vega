'use client';

import {
  MAX_STAFF_PASSWORD_LENGTH,
  MIN_STAFF_PASSWORD_LENGTH,
  type CreateKitchenAccountRequest,
  type Locale,
} from '@/lib/contract';
import { getDict } from '@/lib/copy';

const MAX_NAME_LENGTH = 120;
const MAX_EMAIL_LENGTH = 254;

interface AccountFieldsProps {
  idPrefix: string;
  locale: Locale;
  value: CreateKitchenAccountRequest;
  onChange: (next: CreateKitchenAccountRequest) => void;
}

/** Name, email and password of a new staff account. */
export function AccountFields({ idPrefix, locale, value, onChange }: AccountFieldsProps) {
  const t = getDict(locale).team;
  return (
    <>
      <div className="field">
        <label className="label" htmlFor={`${idPrefix}-name`}>
          {t.nameLabel}
        </label>
        <input
          id={`${idPrefix}-name`}
          className="input"
          autoComplete="off"
          required
          maxLength={MAX_NAME_LENGTH}
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor={`${idPrefix}-email`}>
          {t.emailLabel}
        </label>
        <input
          id={`${idPrefix}-email`}
          className="input"
          type="email"
          autoComplete="off"
          required
          maxLength={MAX_EMAIL_LENGTH}
          value={value.email}
          onChange={(e) => onChange({ ...value, email: e.target.value })}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor={`${idPrefix}-password`}>
          {t.passwordLabel}
        </label>
        <input
          id={`${idPrefix}-password`}
          className="input"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_STAFF_PASSWORD_LENGTH}
          maxLength={MAX_STAFF_PASSWORD_LENGTH}
          aria-describedby={`${idPrefix}-password-hint`}
          value={value.password}
          onChange={(e) => onChange({ ...value, password: e.target.value })}
        />
        <p className="hint" id={`${idPrefix}-password-hint`}>
          {t.passwordHint(MIN_STAFF_PASSWORD_LENGTH)}
        </p>
      </div>
    </>
  );
}
