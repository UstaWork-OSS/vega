import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { appKey, assertAppSecret } from '@/lib/secret';

// One environment's value, made when the test runs.
const made = () => randomBytes(24).toString('hex');
const env = { APP_SECRET: made() };

describe('appKey', () => {
  it('gives the same key for the same purpose and secret', () => {
    expect(appKey('vault', 32, env).equals(appKey('vault', 32, env))).toBe(true);
    expect(appKey('vault', 32, env)).toHaveLength(32);
  });

  it('gives another key for another purpose or another environment', () => {
    expect(appKey('vault', 32, env).equals(appKey('invite-link', 32, env))).toBe(false);
    expect(appKey('vault', 32, env).equals(appKey('vault', 32, { APP_SECRET: made() }))).toBe(false);
  });

  it('names the missing value, never a value', () => {
    expect(() => appKey('vault', 32, {})).toThrow('Missing required environment value: APP_SECRET');
  });

  it('refuses a short APP_SECRET', () => {
    expect(() => assertAppSecret({ APP_SECRET: 'too-short' })).toThrow('at least 32 characters');
  });

  it('refuses a purpose or a length it cannot use', () => {
    expect(() => appKey('', 32, env)).toThrow('purpose');
    expect(() => appKey('Vault Key', 32, env)).toThrow('purpose');
    expect(() => appKey('vault', 8, env)).toThrow('16 to 64');
  });
});
