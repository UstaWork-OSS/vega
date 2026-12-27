import type {
  ItemsListResponse,
  MenuItemResponse,
  UpsertMenuItemRequest,
} from '@/lib/contract';
import { AdminServiceError, createItem, listItems } from '@/lib/server/admin';
import { requireStaff } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError, readJsonBody } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  try {
    const data: ItemsListResponse = await listItems();
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/admin/items failed', error);
    return jsonError('Failed to load menu items', 500, 'INTERNAL_ERROR');
  }
}

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  const body = await readJsonBody<UpsertMenuItemRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  try {
    const item = await createItem(body.data, auth.user);
    const response: MenuItemResponse = { item };
    return Response.json(response, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/admin/items failed', error);
    return jsonError('Failed to create menu item', 500, 'INTERNAL_ERROR');
  }
}
