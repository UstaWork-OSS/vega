'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Locale, VisitGrantDto } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { resolveVisitCodeError } from '@/lib/guest-errors';
import { vegaClient } from '@/lib/vega-client';

interface VisitCodeDialogProps {
  tableCode: string;
  locale: Locale;
  /** The guest had access before, so the dialog says why it asks again. */
  accessEnded: boolean;
  onGranted: (grant: VisitGrantDto) => void;
  onClose: () => void;
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled)';

/** Asks a guest for the short code staff gave out for this visit. */
export function VisitCodeDialog({ tableCode, locale, accessEnded, onGranted, onClose }: VisitCodeDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const t = getDict(locale);
  const v = t.visit;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      // Keeps the focus inside the dialog, also when it was lost to the page.
      const targets = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = targets[0];
      const last = targets[targets.length - 1];
      const active = document.activeElement;
      const outside = !dialogRef.current.contains(active);
      if (e.shiftKey && (outside || active === first)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && (outside || active === last)) {
        e.preventDefault();
        first?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  function showError(message: string) {
    setError(message);
    inputRef.current?.focus();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const value = code.trim();
    if (!value) {
      showError(v.empty);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await vegaClient.redeemVisitCode({ tableCode, code: value });
      onGranted(res.grant);
    } catch (err) {
      showError(resolveVisitCodeError(err, t));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="visit-code-title"
        aria-describedby="visit-code-body"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="visit-code-title">{v.title}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label={t.close} onClick={onClose}>
            ✕
          </button>
        </div>
        <form onSubmit={handleSubmit} noValidate>
          <div className="modal-body">
            {accessEnded ? (
              <div className="callout callout-warning" role="status">
                <span>{v.required}</span>
              </div>
            ) : null}
            <p id="visit-code-body">{v.body(tableCode)}</p>
            <div className="field">
              <label className="label" htmlFor="visit-code">
                {v.codeLabel}
              </label>
              <input
                ref={inputRef}
                id="visit-code"
                className="input mono"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={32}
                aria-required="true"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'visit-code-error visit-code-hint' : 'visit-code-hint'}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <p className="hint" id="visit-code-hint">
                {v.codeHint}
              </p>
              {error ? (
                <p className="field-error" id="visit-code-error" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              {v.cancel}
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? v.submitting : v.submit}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
