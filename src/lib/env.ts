/**
 * The values the application needs, read when they are first used. A missing
 * one stops that use with an error naming it, never with its value.
 */
type Env = Record<string, string | undefined>;

export function requireEnv(name: string, env: Env = process.env): string {
  const value = env[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`Missing required environment value: ${name}`);
  }
  return value;
}

/** The application's public address (APP_URL), as a URL. */
export function optionalEnv(name: string, env: Env = process.env): string | undefined {
  const value = env[name];
  if (value === undefined || value.trim() === '') {
    return undefined;
  }
  return value.trim();
}

export function trustedProxyHops(env: Env = process.env): number {
  const raw = optionalEnv('TRUSTED_PROXY_HOPS', env);
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

export function appUrl(env: Env = process.env): URL {
  const value = requireEnv('APP_URL', env);
  try {
    return new URL(value);
  } catch {
    throw new Error('APP_URL is not an absolute URL');
  }
}
