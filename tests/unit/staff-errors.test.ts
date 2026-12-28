import { describe, expect, it } from 'vitest';
import { resolveStaffError } from '@/lib/staff-errors';
import { ApiClientError } from '@/lib/vega-client';

const SERVER_MESSAGE = 'English message from the server';

describe('resolveStaffError', () => {
  it.each([
    'CATEGORY_IN_USE',
    'ITEM_IN_USE',
    'TABLE_IN_USE',
    'DUPLICATE_SLUG',
    'DUPLICATE_TABLE_CODE',
    'DUPLICATE_EMAIL',
    'INVALID_PHOTO_URL',
    'INVALID_ZONE',
    'INVALID_OCCUPANCY',
    'INVALID_NAME',
    'INVALID_EMAIL',
    'INVALID_PASSWORD',
    'INVALID_SETUP_CODE',
    'SETUP_CLOSED',
    'SETUP_UNAVAILABLE',
    'TABLE_INACTIVE',
    'CALL_RESOLVED',
    'INVALID_CURSOR',
    'MODIFIER_NOT_FOUND',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'CSRF_REJECTED',
    'RATE_LIMITED',
  ])('explains %s in both languages', (code) => {
    const error = new ApiClientError(SERVER_MESSAGE, 400, code);
    const en = resolveStaffError(error, 'en', '');
    const tr = resolveStaffError(error, 'tr', '');
    expect(en).not.toBe('');
    expect(tr).not.toBe('');
    expect(tr).not.toBe(en);
  });

  it('explains a request that is too large whatever its code', () => {
    const error = new ApiClientError(SERVER_MESSAGE, 413, 'INVALID_BODY');
    expect(resolveStaffError(error, 'tr', 'fallback')).not.toBe('fallback');
  });

  it('never shows the message of the server', () => {
    const unknownCode = new ApiClientError(SERVER_MESSAGE, 500, 'SOMETHING_NEW');
    expect(resolveStaffError(unknownCode, 'tr', 'fallback')).toBe('fallback');
    expect(resolveStaffError(new Error(SERVER_MESSAGE), 'tr', 'fallback')).toBe('fallback');
  });
});
