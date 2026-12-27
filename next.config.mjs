/**
 * Baseline security headers on every route. Framing is forbidden; UstaWork's
 * preview frames the application through its own router, which rewrites these
 * two headers for its frames only. There is no HSTS (the live site's edge owns
 * TLS) and no script policy yet: Next.js needs nonces for one (STARTER.md).
 */
export const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ['pg'],
  // .usta/ holds what UstaWork lays beside the application (a blueprint's
  // rules and examples), never part of it: the standalone output never
  // carries it.
  outputFileTracingExcludes: { '*': ['.usta/**'] },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
