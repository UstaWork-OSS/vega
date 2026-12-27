import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createOrderToken, verifyOrderToken } from '@/lib/server/order-token';

const testEnv = { APP_SECRET: randomBytes(24).toString('hex') };

describe('order tracking tokens', () => {
  it('signs and verifies a token for the matching order ID', () => {
    const token = createOrderToken(42, testEnv);
    expect(verifyOrderToken(token, 42, testEnv)).toBe(true);
  });

  it('rejects a token when used for a different order ID', () => {
    const token = createOrderToken(42, testEnv);
    expect(verifyOrderToken(token, 43, testEnv)).toBe(false);
  });

  it('rejects tampered, empty, or malformed tokens', () => {
    const token = createOrderToken(7, testEnv);
    const tampered = `${token.slice(0, -4)}aaaa`;
    expect(verifyOrderToken(tampered, 7, testEnv)).toBe(false);
    expect(verifyOrderToken('', 7, testEnv)).toBe(false);
    expect(verifyOrderToken(null, 7, testEnv)).toBe(false);
    expect(verifyOrderToken('7.invalid', 7, testEnv)).toBe(false);
  });
});
