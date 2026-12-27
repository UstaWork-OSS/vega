import type { AuthUserResponse, StaffSetupRequest } from '@/lib/contract';
import { AdminServiceError } from '@/lib/server/admin';
import { buildSessionCookieHeader } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { checkPublicRateLimit, getClientIp, jsonError, readJsonBody } from '@/lib/server/http';
import { createFirstOwner } from '@/lib/server/staff';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const body = await readJsonBody<StaffSetupRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  const ip = getClientIp(request);
  if (!checkPublicRateLimit('staff-setup-ip', ip, 10, 15 * 60 * 1000)) {
    return jsonError('Too many setup attempts. Please try again later.', 429, 'RATE_LIMITED');
  }

  try {
    const result = await createFirstOwner(body.data, ip, request.headers.get('user-agent') ?? '');
    const payload: AuthUserResponse = { user: result.user };
    return Response.json(payload, {
      status: 201,
      headers: {
        'Cache-Control': 'no-store',
        'Set-Cookie': buildSessionCookieHeader(result.token, result.expiresAt),
      },
    });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/auth/setup failed', error);
    return jsonError('Setup failed', 500, 'INTERNAL_ERROR');
  }
}
