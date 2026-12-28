import type { OpenTableVisitResponse } from '@/lib/contract';
import { AdminServiceError, openTableVisit } from '@/lib/server/admin';
import { requireStaff } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  const { id: rawId } = await context.params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id <= 0 || String(id) !== rawId) {
    return jsonError('Invalid table ID', 400, 'INVALID_ID');
  }

  try {
    const response: OpenTableVisitResponse = await openTableVisit(id, auth.user);
    return Response.json(response, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/admin/tables/[id]/visit failed', error);
    return jsonError('Failed to open the table', 500, 'INTERNAL_ERROR');
  }
}
