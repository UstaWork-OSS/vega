import type {
  CategoriesListResponse,
  CategoryResponse,
  UpsertCategoryRequest,
} from '@/lib/contract';
import { AdminServiceError, createCategory, listCategories } from '@/lib/server/admin';
import { requireStaff } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError, readJsonBody } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  try {
    const categories = await listCategories();
    const body: CategoriesListResponse = { categories };
    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/admin/categories failed', error);
    return jsonError('Failed to load categories', 500, 'INTERNAL_ERROR');
  }
}

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  const body = await readJsonBody<UpsertCategoryRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  try {
    const category = await createCategory(body.data, auth.user);
    const response: CategoryResponse = { category };
    return Response.json(response, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/admin/categories failed', error);
    return jsonError('Failed to create category', 500, 'INTERNAL_ERROR');
  }
}
