import type {
  TableResponse,
  TablesListResponse,
  UpsertTableRequest,
} from '@/lib/contract';
import { AdminServiceError, createTable, listTables } from '@/lib/server/admin';
import { requireStaff } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError, readJsonBody } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  try {
    const data: TablesListResponse = await listTables();
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/admin/tables failed', error);
    return jsonError('Failed to load tables', 500, 'INTERNAL_ERROR');
  }
}

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  const body = await readJsonBody<UpsertTableRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  try {
    const table = await createTable(body.data, auth.user);
    const response: TableResponse = { table };
    return Response.json(response, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/admin/tables failed', error);
    return jsonError('Failed to create table', 500, 'INTERNAL_ERROR');
  }
}
