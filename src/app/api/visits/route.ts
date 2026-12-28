import type { RedeemVisitCodeRequest, VisitGrantResponse, VisitStatusResponse } from '@/lib/contract';
import { requireSameOrigin } from '@/lib/server/csrf';
import { checkPublicRateLimit, getClientIp, jsonError, readJsonBody } from '@/lib/server/http';
import {
  buildVisitCookieHeader,
  getVisitGrant,
  readVisitToken,
  redeemVisitCode,
  VisitServiceError,
} from '@/lib/server/visits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RATE_WINDOW_MS = 10 * 60 * 1000;

export async function GET(request: Request) {
  try {
    const tableCode = new URL(request.url).searchParams.get('tableCode');
    const response: VisitStatusResponse = {
      grant: await getVisitGrant(readVisitToken(request), tableCode),
    };
    return Response.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET /api/visits failed', error);
    return jsonError('Failed to load the visit', 500, 'INTERNAL_ERROR');
  }
}

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;

  const body = await readJsonBody<RedeemVisitCodeRequest>(request);
  if (!body.ok) {
    return jsonError(body.error, body.status, 'INVALID_BODY');
  }

  if (!checkPublicRateLimit('visits-ip', getClientIp(request), 60, RATE_WINDOW_MS)) {
    return jsonError('Too many code attempts. Please try again later.', 429, 'RATE_LIMITED');
  }

  try {
    const redeemed = await redeemVisitCode(body.data);
    if (!redeemed) {
      return jsonError('The code is not valid for this table', 403, 'INVALID_VISIT_CODE');
    }
    const response: VisitGrantResponse = { grant: redeemed.grant };
    return Response.json(response, {
      status: 201,
      headers: {
        'Cache-Control': 'no-store',
        'Set-Cookie': buildVisitCookieHeader(redeemed.token),
      },
    });
  } catch (error) {
    if (error instanceof VisitServiceError) {
      return jsonError(error.message, error.status, error.code);
    }
    console.error('POST /api/visits failed', error);
    return jsonError('Failed to check the code', 500, 'INTERNAL_ERROR');
  }
}
