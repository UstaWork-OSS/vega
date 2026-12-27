import type {
  CreateKitchenAccountRequest,
  StaffListResponse,
  StaffMemberResponse,
} from '@/lib/contract';
import { AdminServiceError } from '@/lib/server/admin';
import { requireStaff } from '@/lib/server/auth';
import { requireSameOrigin } from '@/lib/server/csrf';
import { jsonError, readJsonBody } from '@/lib/server/http';
import { createKitchenAccount, listStaff } from '@/lib/server/staff';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  try {
    const data: StaffListResponse = { staff: await listStaff() };
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/admin/staff failed', error);
    return jsonError('Failed to load staff', 500, 'INTERNAL_ERROR');
  }
}

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  const body = await readJsonBody<CreateKitchenAccountRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  try {
    const response: StaffMemberResponse = {
      member: await createKitchenAccount(body.data, auth.user),
    };
    return Response.json(response, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AdminServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/admin/staff failed', error);
    return jsonError('Failed to create the account', 500, 'INTERNAL_ERROR');
  }
}
