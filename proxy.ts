import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getFeatures } from '@/lib/config';
import { FEATURE_NAMES, featureOfPath, type Feature } from '@/lib/features';
import { getTrustedIpHeaderName } from '@/lib/security/validation';

/**
 * Security Proxy
 *
 * Adds security headers to all responses and handles basic request validation.
 * Also handles address type redirects for contracts and tokens.
 * Note: In Next.js 16+, middleware has been renamed to proxy.
 */
export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // Parts switched off in config.json (lib/features.ts): their pages and API routes do not exist
  const feature = featureOfPath(pathname);
  if (feature && !getFeatures()[feature]) {
    return withSecurityHeaders(featureOff(request, feature), pathname);
  }

  // Handle /address/[address] redirects to /contract/ or /token/
  if (pathname.startsWith('/address/')) {
    const parts = pathname.split('/');
    // Only redirect for /address/[address] (exactly 3 parts: '', 'address', '[address]')
    if (parts.length === 3) {
      const address = parts[2];

      // Validate address format
      if (address && /^0x[a-fA-F0-9]{40}$/.test(address)) {
        try {
          // Use the lightweight type-check API. Bound it with a short timeout:
          // the type check connects to MongoDB, so a slow or unreachable DB
          // must not be allowed to hang the /address page. On timeout we abort
          // and fall through to render the page normally (no redirect).
          //
          // The API is asked on this same server over plain HTTP. request.nextUrl
          // has the server's own host and port with the visitor's protocol (https,
          // from the proxy's X-Forwarded-Proto), and `next start` does not speak
          // TLS: until 2026-12 every check failed ("wrong version number") and no
          // address was redirected. The visitor's IP header goes along, so the
          // check counts against the visitor's rate limit, not the shared one of
          // unknown IPs.
          const self = new URL(request.nextUrl.origin);
          self.protocol = 'http:';
          const ipHeader = getTrustedIpHeaderName();
          const clientIp = request.headers.get(ipHeader);
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 2000);
          try {
            const typeResponse = await fetch(`${self.origin}/api/address/${address}/type`, {
              headers: {
                Accept: 'application/json',
                ...(clientIp ? { [ipHeader]: clientIp } : {}),
              },
              signal: controller.signal,
            });

            if (typeResponse.ok) {
              const typeData = await typeResponse.json();

              if (typeData.type === 'token') {
                // Redirect to token page
                return NextResponse.redirect(new URL(`/token/${address}`, request.url));
              }

              if (typeData.type === 'contract') {
                // Redirect to contract page
                return NextResponse.redirect(new URL(`/contract/${address}`, request.url));
              }
            }
          } finally {
            clearTimeout(timeout);
          }
        } catch (error) {
          // If the type check fails or times out, let the page render.
          console.error('Proxy redirect error:', error);
        }
      }
    }
  }

  return withSecurityHeaders(NextResponse.next(), pathname);
}

/**
 * The answer for a part that is off: a 404 in the API's error format (GeckoTerminal's JSON:API
 * errors under /api/dex/geckoterminal), or the not-found page for a page.
 */
function featureOff(request: NextRequest, feature: Feature): NextResponse {
  const pathname = request.nextUrl.pathname;
  const message = `${FEATURE_NAMES[feature]} is not enabled on this explorer`;
  if (pathname.startsWith('/api/dex/geckoterminal')) {
    return NextResponse.json({ errors: [{ status: '404', title: message }] }, { status: 404 });
  }
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: { code: 'FEATURE_DISABLED', message } }, { status: 404 });
  }
  // no route answers this path, so the app's not-found page is rendered with status 404
  return NextResponse.rewrite(new URL('/_feature-disabled', request.url));
}

function withSecurityHeaders(response: NextResponse, pathname: string): NextResponse {
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-XSS-Protection', '1; mode=block');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  // HTTPS upgrade in production
  if (process.env.NODE_ENV === 'production') {
    response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // Content Security Policy for API routes
  if (pathname.startsWith('/api/')) {
    response.headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  }

  return response;
}

// Apply middleware to all routes except static files
export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder
     */
    '/((?!_next/static|_next/image|favicon.ico|img/).*)',
  ],
};
