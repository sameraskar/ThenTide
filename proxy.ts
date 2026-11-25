// Root Proxy (Next.js 16 replacement for middleware.ts; Node.js runtime). Refreshes the Supabase session and
// redirects signed-out requests for protected routes to /sign-in?next=<path> (Req 1.12, 2.12, 2.20).
import type { NextRequest } from 'next/server';

import { updateSession } from '@/lib/supabase/proxy';

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // Everything except Next.js build assets, image optimisation, the favicon and static files by extension.
    '/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp|woff2?|ttf|otf|eot|css|js|map|txt|xml|webmanifest)$).*)',
  ],
};
