import type { OrderResponse, UpdateOrderStatusRequest } from '@/lib/contract';
import { requireStaff } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError, readJsonBody } from '@/lib/server/http';
import { isValidOrderStatus, KdsServiceError, updateOrderStatus } from '@/lib/server/kds';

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
  const orderId = Number.parseInt(rawId, 10);
  if (!Number.isInteger(orderId) || orderId <= 0 || String(orderId) !== rawId) {
    return jsonError('Invalid order ID', 400, 'INVALID_ORDER_ID');
  }

  const body = await readJsonBody<UpdateOrderStatusRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  if (!isValidOrderStatus(body.data.status)) {
    return jsonError('Invalid order status', 400, 'INVALID_STATUS');
  }

  try {
    const order = await updateOrderStatus(orderId, body.data.status, auth.user);
    if (!order) {
      return jsonError('Order not found', 404, 'ORDER_NOT_FOUND');
    }
    const response: OrderResponse = { order };
    return Response.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof KdsServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('PATCH /api/kds/orders/[id]/status failed', error);
    return jsonError('Failed to update order status', 500, 'INTERNAL_ERROR');
  }
}
