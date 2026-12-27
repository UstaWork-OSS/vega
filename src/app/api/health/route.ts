import { db } from '@/lib/db';
import { assertAppSecret } from '@/lib/secret';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The application's health: 200 once required config and the database answer,
// else 503. It never says why: the reason stays in the server's log.
export async function GET() {
  try {
    assertAppSecret();
    await db().query('SELECT 1');
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('health: check failed', (error as { code?: string })?.code ?? '');
    return Response.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
