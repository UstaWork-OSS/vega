import type { OkResponse } from '@/lib/contract';
import {
  buildClearSessionCookieHeader,
  logoutSession,
  readSessionToken,
} from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  try {
    const token = await readSessionToken(request);
    await logoutSession(token);
    const body: OkResponse = { ok: true };
    return Response.json(body, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'Set-Cookie': buildClearSessionCookieHeader(),
      },
    });
  } catch (error) {
    console.error('POST /api/auth/logout failed', error);
    return jsonError('Logout failed', 500, 'INTERNAL_ERROR');
  }
}
