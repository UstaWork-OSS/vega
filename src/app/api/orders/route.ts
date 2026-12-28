import type { CreateOrderRequest, CreateOrderResponse } from '@/lib/contract';
import { requireSameOrigin } from '@/lib/server/csrf';
import { checkPublicRateLimit, getClientIp, jsonError, readJsonBody } from '@/lib/server/http';
import { createOrder, OrderServiceError } from '@/lib/server/orders';
import { readVisitToken } from '@/lib/server/visits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const body = await readJsonBody<CreateOrderRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  const clientIp = getClientIp(request);
  if (!checkPublicRateLimit('orders-ip', clientIp, 40, 10 * 60 * 1000)) {
    return jsonError('Too many order requests. Please try again later.', 429, 'RATE_LIMITED');
  }

  try {
    const result: CreateOrderResponse = await createOrder(body.data, readVisitToken(request));
    return Response.json(result, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof OrderServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/orders failed', error);
    return jsonError('Failed to submit order', 500, 'INTERNAL_ERROR');
  }
}
