// Session refresh for the root proxy (design "Supabase in Next.js", "App Router route map"; Req 1.11, 1.12,
// 2.12, 2.20). Follows the @supabase/ssr Next.js guide: one server client per request, nothing between
// createServerClient and getClaims(), and the response built by the last setAll call is the one returned.
import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { getEnvResult } from '@/config/env';
import { PATHNAME_HEADER, requiresSession, signInPathFor } from '@/features/auth/routeAccess';

/** Cache headers that @supabase/ssr passes to setAll; copied onto any replacement response. */
const CACHE_HEADERS = ['cache-control', 'expires', 'pragma'] as const;

/** Responses that pass through the proxy may carry session cookies, so shared caches must not store them. */
const DEFAULT_CACHE_CONTROL = 'private, no-store';

function copySessionState(from: NextResponse, to: NextResponse): void {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie);
  for (const header of CACHE_HEADERS) {
    const value = from.headers.get(header);
    if (value) to.headers.set(header, value);
  }
}

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  // Requested path for the protected layouts' ?next= (they do not receive the pathname). Always overwritten
  // here, so a client-sent header never reaches the app; NextResponse.next({ request }) forwards it.
  request.headers.set(PATHNAME_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);

  const result = getEnvResult();
  // Configuration gate failed: create no Supabase client and send no request (Req 1.11). The root layout
  // renders only the ConfigError page.
  if (!result.ok) return NextResponse.next({ request });

  let response = NextResponse.next({ request });

  const supabase = createServerClient(result.env.NEXT_PUBLIC_SUPABASE_URL, result.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        // Refreshed tokens go onto the request (for Server Components in this request) and the response
        // (for the browser), together with the no-cache headers supplied by the library.
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  // Verifies the JWT (never getSession(), whose cookie contents are unverified). With no auth cookie this
  // returns no claims without a network call. Any failure counts as signed out.
  let signedIn = false;
  try {
    const { data } = await supabase.auth.getClaims();
    signedIn = Boolean(data?.claims);
  } catch {
    signedIn = false;
  }

  if (!response.headers.has('cache-control')) response.headers.set('Cache-Control', DEFAULT_CACHE_CONTROL);

  const { pathname, search } = request.nextUrl;
  if (!signedIn && requiresSession(pathname)) {
    const redirect = NextResponse.redirect(new URL(signInPathFor(`${pathname}${search}`), request.url));
    copySessionState(response, redirect);
    return redirect;
  }

  return response;
}
