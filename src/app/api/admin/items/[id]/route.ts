import type { MenuItemResponse, OkResponse, UpsertMenuItemRequest } from '@/lib/contract';
import { AdminServiceError, deleteItem, updateItem } from '@/lib/server/admin';
import { requireStaff } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError, readJsonBody } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseId(raw: string): number | null {
  const id = Number.parseInt(raw, 10);
  if (!Number.isInteger(id) || id <= 0 || String(id) !== raw) return null;
  return id;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (!id) {
    return jsonError('Invalid item ID', 400, 'INVALID_ID');
  }

  const body = await readJsonBody<UpsertMenuItemRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  try {
    const item = await updateItem(id, body.data, auth.user);
    const response: MenuItemResponse = { item };
    return Response.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('PATCH /api/admin/items/[id] failed', error);
    return jsonError('Failed to update menu item', 500, 'INTERNAL_ERROR');
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (!id) {
    return jsonError('Invalid item ID', 400, 'INVALID_ID');
  }

  try {
    await deleteItem(id, auth.user);
    const response: OkResponse = { ok: true };
    return Response.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('DELETE /api/admin/items/[id] failed', error);
    return jsonError('Failed to delete menu item', 500, 'INTERNAL_ERROR');
  }
}
