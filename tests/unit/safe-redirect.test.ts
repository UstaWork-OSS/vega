import { describe, expect, it } from 'vitest';
import { staffLandingPath } from '@/lib/safe-redirect';

describe('staffLandingPath', () => {
  it('returns to the wanted page', () => {
    expect(staffLandingPath('/tables?zone=garden#qr', 'admin')).toBe('/tables?zone=garden#qr');
    expect(staffLandingPath('/kds', 'kitchen')).toBe('/kds');
  });

  it('sends each role to its own start page otherwise', () => {
    expect(staffLandingPath(null, 'admin')).toBe('/admin');
    expect(staffLandingPath(undefined, 'kitchen')).toBe('/kds');
  });

  it.each([
    ['protocol-relative', '//evil.example'],
    ['absolute', 'https://evil.example/admin'],
    ['script', 'javascript:alert(1)'],
    ['backslash', '/\\evil.example'],
    ['dot segment', '/.//evil.example'],
    ['parent segment', '/admin/..//evil.example'],
    ['encoded dot segment', '/%2e//evil.example'],
    ['tab', decodeURIComponent('/%09/evil.example')],
    ['newline', decodeURIComponent('/%0A/evil.example')],
    ['carriage return', decodeURIComponent('/%0D/evil.example')],
    ['empty', ''],
  ])('never follows a %s address', (_name, raw) => {
    expect(staffLandingPath(raw, 'admin')).toBe('/admin');
  });

  it('checks admin-only pages on the normalized path', () => {
    expect(staffLandingPath('/kds/../admin', 'kitchen')).toBe('/kds');
    expect(staffLandingPath('/tables?x=1', 'kitchen')).toBe('/kds');
    expect(staffLandingPath('/staff', 'kitchen')).toBe('/kds');
  });
});
