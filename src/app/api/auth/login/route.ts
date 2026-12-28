import type { AuthUserResponse, LoginRequest } from '@/lib/contract';
import {
  buildSessionCookieHeader,
  checkLoginEmailLimit,
  checkLoginIpLimit,
  loginWithPassword,
  MAX_EMAIL_LENGTH,
} from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { getClientIp, jsonError, readJsonBody } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function tooManyAttempts(): Response {
  return jsonError('Too many login attempts. Please try again later.', 429, 'RATE_LIMITED');
}

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const ip = getClientIp(request);
  if (!checkLoginIpLimit(ip)) return tooManyAttempts();

  const body = await readJsonBody<LoginRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  const email = typeof body.data.email === 'string' ? body.data.email.trim().toLowerCase() : '';
  const password = typeof body.data.password === 'string' ? body.data.password : '';

  if (!email || !password) {
    return jsonError('Email and password are required', 400, 'MISSING_CREDENTIALS');
  }

  if (email.length > MAX_EMAIL_LENGTH) {
    return jsonError('A valid email is required', 400, 'INVALID_EMAIL');
  }
  if (!checkLoginEmailLimit(email)) return tooManyAttempts();

  try {
    const userAgent = request.headers.get('user-agent') ?? '';
    const result = await loginWithPassword(email, password, ip, userAgent);
    if (!result.ok) {
      return jsonError(result.error, 401, 'INVALID_CREDENTIALS');
    }

    const payload: AuthUserResponse = { user: result.user };
    return Response.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'Set-Cookie': buildSessionCookieHeader(result.token, result.expiresAt),
      },
    });
  } catch (error) {
    console.error('POST /api/auth/login failed', error);
    return jsonError('Login failed', 500, 'INTERNAL_ERROR');
  }
}
