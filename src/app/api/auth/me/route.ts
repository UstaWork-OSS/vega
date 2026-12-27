import type { AuthUserResponse } from '@/lib/contract';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { jsonError } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedStaff(request);
    if (!user) {
      return jsonError('Not authenticated', 401, 'UNAUTHORIZED');
    }
    const body: AuthUserResponse = { user };
    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/auth/me failed', error);
    return jsonError('Failed to verify session', 500, 'INTERNAL_ERROR');
  }
}
