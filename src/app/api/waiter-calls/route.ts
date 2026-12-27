import type { CreateWaiterCallRequest, WaiterCallResponse } from '@/lib/contract';
import { requireSameOrigin } from '@/lib/server/csrf';
import { checkPublicRateLimit, getClientIp, jsonError, readJsonBody } from '@/lib/server/http';
import { createWaiterCall, OrderServiceError } from '@/lib/server/orders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const body = await readJsonBody<CreateWaiterCallRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  const clientIp = getClientIp(request);
  if (!checkPublicRateLimit('waiter-calls-ip', clientIp, 30, 10 * 60 * 1000)) {
    return jsonError('Too many service requests. Please try again later.', 429, 'RATE_LIMITED');
  }
  const tableKey =
    typeof body.data.tableCode === 'string'
      ? body.data.tableCode.trim().toUpperCase().slice(0, 32) || 'unknown'
      : 'unknown';
  if (!checkPublicRateLimit('waiter-calls-table', tableKey, 20, 10 * 60 * 1000)) {
    return jsonError('Too many service requests for this table. Please try again later.', 429, 'RATE_LIMITED');
  }

  try {
    const call = await createWaiterCall(body.data);
    const response: WaiterCallResponse = { call };
    return Response.json(response, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof OrderServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/waiter-calls failed', error);
    return jsonError('Failed to create waiter call', 500, 'INTERNAL_ERROR');
  }
}
