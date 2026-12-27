import { createHmac, timingSafeEqual } from 'node:crypto';
import { appKey } from '@/lib/secret';

type Env = Record<string, string | undefined>;

export function createOrderToken(orderId: number, env?: Env): string {
  if (!Number.isInteger(orderId) || orderId <= 0) {
    throw new Error('Invalid orderId for token');
  }
  const key = appKey('order-token', 32, env);
  const sig = createHmac('sha256', key).update(`order:${orderId}`).digest('base64url');
  return `${orderId}.${sig}`;
}

export function verifyOrderToken(token: string | null | undefined, orderId: number, env?: Env): boolean {
  if (!token || !Number.isInteger(orderId) || orderId <= 0) {
    return false;
  }
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) {
    return false;
  }
  const idPart = token.slice(0, dotIdx);
  const sigPart = token.slice(dotIdx + 1);
  if (!sigPart || idPart !== String(orderId)) {
    return false;
  }

  const key = appKey('order-token', 32, env);
  const expected = createHmac('sha256', key).update(`order:${orderId}`).digest('base64url');

  const actualBuf = Buffer.from(sigPart, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}
