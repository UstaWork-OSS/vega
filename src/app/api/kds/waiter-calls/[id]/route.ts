import type { ResolveWaiterCallRequest, WaiterCallResponse } from '@/lib/contract';
import { requireStaff } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError, readJsonBody } from '@/lib/server/http';
import { KdsServiceError, resolveWaiterCall } from '@/lib/server/kds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const auth = await requireStaff(['admin', 'kitchen'], request);
  if ('error' in auth) return auth.error;

  const { id: rawId } = await context.params;
  const callId = Number.parseInt(rawId, 10);
  if (!Number.isInteger(callId) || callId <= 0 || String(callId) !== rawId) {
    return jsonError('Invalid waiter call ID', 400, 'INVALID_CALL_ID');
  }

  const body = await readJsonBody<ResolveWaiterCallRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  if (body.data.status !== 'acknowledged' && body.data.status !== 'resolved') {
    return jsonError('Status must be acknowledged or resolved', 400, 'INVALID_STATUS');
  }

  try {
    const call = await resolveWaiterCall(callId, body.data.status, auth.user);
    if (!call) {
      return jsonError('Waiter call not found', 404, 'CALL_NOT_FOUND');
    }
    const response: WaiterCallResponse = { call };
    return Response.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof KdsServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('PATCH /api/kds/waiter-calls/[id] failed', error);
    return jsonError('Failed to update waiter call', 500, 'INTERNAL_ERROR');
  }
}
