import { getPublicMenu } from '@/lib/server/menu';
import { jsonError } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const tableCode = url.searchParams.get('tableCode');
    const data = await getPublicMenu(tableCode);
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/menu failed', error);
    return jsonError('Failed to load menu', 500, 'INTERNAL_ERROR');
  }
}
