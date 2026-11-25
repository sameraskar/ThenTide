// Supabase email-link landing route (task 7.6; Req 2.1, 2.4, 2.12). The verification email links here with
// `?code=<pkce code>`. The code is exchanged for a session with the server client (cookies are written through
// next/headers), then the visitor is redirected to the validated `next` path or /home. Any failure redirects to
// /sign-in with a generic flag; no provider error text is passed on. The path is public in routeAccess.
import { NextResponse, type NextRequest } from 'next/server';

import { getEnvResult } from '@/config/env';
import { DEFAULT_AFTER_SIGN_IN_PATH, SIGN_IN_PATH, safeNextPath } from '@/features/auth/routeAccess';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function redirectTo(request: NextRequest, pathAndSearch: string): NextResponse {
  // Redirect targets are always relative paths resolved against the configured site origin (falling back to
  // the request origin only when the configuration gate fails), never against a client-supplied value.
  const env = getEnvResult();
  const base = env.ok ? env.env.NEXT_PUBLIC_SITE_URL : request.nextUrl.origin;
  const response = NextResponse.redirect(new URL(pathAndSearch, base));
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const code = params.get('code');
  const next = safeNextPath(params.get('next'), DEFAULT_AFTER_SIGN_IN_PATH);
  const failure = `${SIGN_IN_PATH}?error=callback`;

  if (!code || !getEnvResult().ok) return redirectTo(request, failure);

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return redirectTo(request, failure);
  } catch {
    return redirectTo(request, failure);
  }
  return redirectTo(request, next);
}
