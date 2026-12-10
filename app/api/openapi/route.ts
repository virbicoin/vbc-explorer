/**
 * GET /api/openapi: the explorer's API as an OpenAPI 3.1 document (JSON), built by lib/openapi.ts
 * from config.json: this chain's names, and only the optional parts that are on.
 *
 * The `servers` URL comes from config.json (`explorer.url`, else `network.explorer`), else it is
 * "/" (the host the document was read from). It is never taken from the request: behind nginx
 * `request.nextUrl.origin` is the app's own address (https://localhost:3000), and Host /
 * X-Forwarded-Host are chosen by the client, so a forged host would be kept for five minutes by
 * any shared cache that stores this public answer.
 */
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { buildOpenApiSpec } from '@/lib/openapi';
import { getSecurityHeaders } from '@/lib/security';
import { enforceRateLimit } from '@/lib/security/rate-limits';

// read config.json per request (switching a part on or off needs no rebuild)
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;

  try {
    return NextResponse.json(buildOpenApiSpec(), {
      headers: {
        ...getSecurityHeaders(),
        'Cache-Control': 'public, max-age=300',
        // public documentation: API tools may read it from other origins
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (error) {
    logger.error('OpenAPI document failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: getSecurityHeaders() }
    );
  }
}
