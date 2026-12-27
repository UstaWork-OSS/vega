import type { OrderDetailResponse } from '@/lib/contract';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { jsonError } from '@/lib/server/http';
import { verifyOrderToken } from '@/lib/server/order-token';
import { fetchOrderWithItems } from '@/lib/server/orders';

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
    const url = new URL(request.url);
    const token = url.searchParams.get('token');
    const hasValidToken = verifyOrderToken(token, orderId);

    if (!hasValidToken) {
      const staff = await getAuthenticatedStaff(request);
      if (!staff) {
        return jsonError('Valid tracking token or staff session required', 401, 'UNAUTHORIZED');
      }
    }

    const order = await fetchOrderWithItems(orderId);
    if (!order) {
      return jsonError('Order not found', 404, 'ORDER_NOT_FOUND');
    }

    const body: OrderDetailResponse = { order };
    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/orders/[id] failed', error);
    return jsonError('Failed to load order', 500, 'INTERNAL_ERROR');
  }
}
