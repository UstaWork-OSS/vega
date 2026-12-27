import type { CategoryResponse, OkResponse, UpsertCategoryRequest } from '@/lib/contract';
import { AdminServiceError, deleteCategory, updateCategory } from '@/lib/server/admin';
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
    return jsonError('Invalid category ID', 400, 'INVALID_ID');
  }

  const body = await readJsonBody<UpsertCategoryRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  try {
    const category = await updateCategory(id, body.data, auth.user);
    const response: CategoryResponse = { category };
    return Response.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('PATCH /api/admin/categories/[id] failed', error);
    return jsonError('Failed to update category', 500, 'INTERNAL_ERROR');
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
    return jsonError('Invalid category ID', 400, 'INVALID_ID');
  }

  try {
    await deleteCategory(id, auth.user);
    const response: OkResponse = { ok: true };
    return Response.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('DELETE /api/admin/categories/[id] failed', error);
    return jsonError('Failed to delete category', 500, 'INTERNAL_ERROR');
  }
}
