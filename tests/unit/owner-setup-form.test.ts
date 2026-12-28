import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OwnerSetupForm } from '@/app/signup/_components/OwnerSetupForm';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

describe('OwnerSetupForm', () => {
  // The server sets no maximum, so a limit here would cut a long code off
  // when it is pasted and have it refused as wrong.
  it.each(['en', 'tr'] as const)('takes a setup code of any length (%s)', (locale) => {
    const html = renderToStaticMarkup(createElement(OwnerSetupForm, { locale }));
    const input = html.match(/<input[^>]*id="owner-setup-code"[^>]*>/)?.[0];
    expect(input).toBeDefined();
    expect(input).not.toMatch(/maxlength/i);
  });
});
