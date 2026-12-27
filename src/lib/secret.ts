import { hkdfSync } from 'node:crypto';
import { requireEnv } from '@/lib/env';

/**
 * A key of the application's own for one purpose, derived from APP_SECRET.
 *
 * UstaWork makes APP_SECRET once for each environment (a preview, the live
 * site) and keeps it, so a key stays the same for as long as the environment
 * lives and differs between environments. Each purpose gets a name of its
 * own ('vault', 'invite-link'): two purposes never share a key, and no code
 * uses APP_SECRET itself as one.
 *
 * Server code only: never import this from a client component.
 */
type Env = Record<string, string | undefined>;

export const MIN_APP_SECRET_LENGTH = 32;

/** Validates APP_SECRET is present and at least 32 characters long. */
export function assertAppSecret(env: Env = process.env): string {
  const secret = requireEnv('APP_SECRET', env);
  if (secret.length < MIN_APP_SECRET_LENGTH) {
    throw new Error(`APP_SECRET must be at least ${MIN_APP_SECRET_LENGTH} characters`);
  }
  return secret;
}

export function appKey(purpose: string, bytes = 32, env: Env = process.env): Buffer {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(purpose)) {
    throw new Error('A key needs a purpose: lowercase letters, digits, dots, dashes or underscores');
  }
  if (!Number.isInteger(bytes) || bytes < 16 || bytes > 64) {
    throw new Error('A key is 16 to 64 bytes long');
  }
  const secret = assertAppSecret(env);
  return Buffer.from(hkdfSync('sha256', secret, 'app-key', purpose, bytes));
}
