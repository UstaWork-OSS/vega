import type { AdminOverviewResponse } from '@/lib/contract';
import { getAdminOverview } from '@/lib/server/admin';
import { requireStaff } from '@/lib/server/auth';
import { jsonError } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireStaff(['admin'], request);
  if ('error' in auth) return auth.error;

  try {
    const overview: AdminOverviewResponse = await getAdminOverview();
    return Response.json(overview, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/admin/overview failed', error);
    return jsonError('Failed to load admin overview', 500, 'INTERNAL_ERROR');
  }
}
