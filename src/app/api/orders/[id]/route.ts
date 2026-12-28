import type { OrderDetailResponse } from '@/lib/contract';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { jsonError } from '@/lib/server/http';
import { verifyOrderToken } from '@/lib/server/order-token';
import { fetchOrderForGuest, fetchOrderWithItems, OrderServiceError } from '@/lib/server/orders';
import { readVisitToken } from '@/lib/server/visits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const orderId = Number.parseInt(rawId, 10);
  if (!Number.isInteger(orderId) || orderId <= 0 || String(orderId) !== rawId) {
    return jsonError('Invalid order ID', 400, 'INVALID_ORDER_ID');
  }

  try {
    const staff = await getAuthenticatedStaff(request);
    if (!staff && !verifyOrderToken(request.headers.get('x-order-token'), orderId)) {
      return jsonError('Valid tracking token or staff session required', 401, 'UNAUTHORIZED');
    }

    const order = staff
      ? await fetchOrderWithItems(orderId)
      : await fetchOrderForGuest(orderId, readVisitToken(request));
    if (!order) {
      return jsonError('Order not found', 404, 'ORDER_NOT_FOUND');
    }

    const body: OrderDetailResponse = { order };
    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof OrderServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('GET /api/orders/[id] failed', error);
    return jsonError('Failed to load order', 500, 'INTERNAL_ERROR');
  }
}
