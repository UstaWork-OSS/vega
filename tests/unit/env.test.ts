import { describe, expect, it } from 'vitest';
import { appUrl, requireEnv } from '@/lib/env';

describe('requireEnv', () => {
  it('gives a value that is set', () => {
    expect(requireEnv('DATABASE_URL', { DATABASE_URL: 'postgres://db/app' })).toBe('postgres://db/app');
  });

  it('names a missing value, never a value', () => {
    expect(() => requireEnv('DATABASE_URL', {})).toThrow('Missing required environment value: DATABASE_URL');
    expect(() => requireEnv('DATABASE_URL', { DATABASE_URL: '  ' })).toThrow('DATABASE_URL');
  });
});

describe('appUrl', () => {
  it('reads APP_URL as a URL', () => {
    expect(appUrl({ APP_URL: 'https://example.com/' }).origin).toBe('https://example.com');
  });

  it('refuses a relative address without echoing it', () => {
    expect(() => appUrl({ APP_URL: 'not-a-url' })).toThrow('APP_URL is not an absolute URL');
  });
});
