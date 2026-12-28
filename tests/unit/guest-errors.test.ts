import { describe, expect, it } from 'vitest';
import { dict } from '@/lib/copy';
import {
  isOrderAccessLost,
  isVisitRequired,
  resolveGuestError,
  resolveVisitCodeError,
} from '@/lib/guest-errors';
import { ApiClientError } from '@/lib/vega-client';

const SERVER_MESSAGE = 'English message from the server';

describe('resolveGuestError', () => {
  it.each([
    ['VISIT_REQUIRED', 403],
    ['INVALID_VISIT_CODE', 403],
    ['RATE_LIMITED', 429],
  ])('explains %s in both languages', (code, status) => {
    const error = new ApiClientError(SERVER_MESSAGE, status, code);
    const en = resolveGuestError(error, dict.en, 'fallback');
    const tr = resolveGuestError(error, dict.tr, 'fallback');
    expect([en, tr]).not.toContain('fallback');
    expect([en, tr]).not.toContain(SERVER_MESSAGE);
    expect(tr).not.toBe(en);
  });

  it('never shows the message of the server', () => {
    const error = new ApiClientError(SERVER_MESSAGE, 500, 'SOMETHING_NEW');
    expect(resolveGuestError(error, dict.en, 'fallback')).toBe('fallback');
    expect(resolveGuestError(new Error(SERVER_MESSAGE), dict.en, 'fallback')).toBe('fallback');
  });
});

describe('resolveVisitCodeError', () => {
  it.each([dict.en, dict.tr])('points to a new code once a code had too many tries', (d) => {
    const error = new ApiClientError(SERVER_MESSAGE, 429, 'RATE_LIMITED');
    expect(resolveVisitCodeError(error, d)).toBe(d.visit.tooManyTries);
    expect(resolveGuestError(error, d, 'fallback')).toBe(d.rateLimited);
  });

  it('explains a wrong code and any other failure', () => {
    const wrong = new ApiClientError(SERVER_MESSAGE, 403, 'INVALID_VISIT_CODE');
    expect(resolveVisitCodeError(wrong, dict.en)).toBe(dict.en.visit.invalidCode);
    expect(resolveVisitCodeError(new Error(SERVER_MESSAGE), dict.en)).toBe(dict.en.visit.error);
  });
});

describe('guest access', () => {
  it('asks for a new code only when the visit is missing', () => {
    expect(isVisitRequired(new ApiClientError('', 403, 'VISIT_REQUIRED'))).toBe(true);
    expect(isVisitRequired(new ApiClientError('', 403, 'CSRF_REJECTED'))).toBe(false);
    expect(isVisitRequired(new Error())).toBe(false);
  });

  it('drops a tracked order on 401 and 403, not on a passing failure', () => {
    expect(isOrderAccessLost(new ApiClientError('', 401))).toBe(true);
    expect(isOrderAccessLost(new ApiClientError('', 403))).toBe(true);
    expect(isOrderAccessLost(new ApiClientError('', 429))).toBe(false);
    expect(isOrderAccessLost(new ApiClientError('', 500))).toBe(false);
  });
});
