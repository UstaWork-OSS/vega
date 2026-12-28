import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkLoginEmailLimit,
  checkLoginIpLimit,
  hashPassword,
  hasRequiredRole,
  verifyPassword,
} from '@/lib/server/auth';
import { safeRedirectPath } from '@/lib/server/http';
import { resetRateLimitsForTest } from '@/lib/server/rate-limit';

describe('password hashing and verification', () => {
  it('hashes with scrypt and verifies matching passwords', () => {
    const password = randomBytes(12).toString('hex');
    const hash = hashPassword(password);
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword(password, hash)).toBe(true);
    expect(verifyPassword('wrong-password', hash)).toBe(false);
    expect(verifyPassword(password, 'plain-text')).toBe(false);
  });
});

describe('role guards', () => {
  it('enforces admin and kitchen role separation', () => {
    const admin = { id: 1, email: 'a@vega.local', name: 'Admin', role: 'admin' as const };
    const kitchen = { id: 2, email: 'k@vega.local', name: 'Kitchen', role: 'kitchen' as const };

    expect(hasRequiredRole(admin, ['admin'])).toBe(true);
    expect(hasRequiredRole(admin, ['admin', 'kitchen'])).toBe(true);
    expect(hasRequiredRole(kitchen, ['admin'])).toBe(false);
    expect(hasRequiredRole(kitchen, ['admin', 'kitchen'])).toBe(true);
    expect(hasRequiredRole(null, ['admin', 'kitchen'])).toBe(false);
  });
});

describe('login rate limiting', () => {
  beforeEach(resetRateLimitsForTest);

  it('blocks excessive attempts for the same email, however it is typed', () => {
    for (let i = 0; i < 10; i++) expect(checkLoginEmailLimit('staff@vega.example')).toBe(true);
    expect(checkLoginEmailLimit('STAFF@vega.example')).toBe(false);
    expect(checkLoginEmailLimit('other@vega.example')).toBe(true);
  });

  it('blocks excessive attempts from the same address', () => {
    for (let i = 0; i < 30; i++) expect(checkLoginIpLimit('10.0.0.1')).toBe(true);
    expect(checkLoginIpLimit('10.0.0.1')).toBe(false);
  });
});

describe('safeRedirectPath', () => {
  it('permits same-origin relative paths and blocks external or protocol-relative redirects', () => {
    expect(safeRedirectPath('/admin')).toBe('/admin');
    expect(safeRedirectPath('/kds?tab=active')).toBe('/kds?tab=active');
    expect(safeRedirectPath('//evil.com/phish', '/admin')).toBe('/admin');
    expect(safeRedirectPath('https://evil.com', '/admin')).toBe('/admin');
    expect(safeRedirectPath('/\\evil.com', '/admin')).toBe('/admin');
  });
});
