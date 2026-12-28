import { requireStaff } from '@/lib/server/auth';
import { jsonError } from '@/lib/server/http';
import { getKdsBoard, KdsServiceError, parseKdsCursors } from '@/lib/server/kds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireStaff(['admin', 'kitchen'], request);
  if ('error' in auth) return auth.error;

  try {
    const board = await getKdsBoard(parseKdsCursors(new URL(request.url).searchParams));
    return Response.json(board, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof KdsServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('GET /api/kds/orders failed', error);
    return jsonError('Failed to load KDS board', 500, 'INTERNAL_ERROR');
  }
}
