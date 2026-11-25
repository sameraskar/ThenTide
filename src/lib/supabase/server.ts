// Server Supabase client for Server Components, Server Actions and Route Handlers.
// Design "Supabase in Next.js". Create one per request (it binds that request's cookies).
// Identity on the server comes only from supabase.auth.getClaims() (or getUser()), never getSession().
import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

import { getEnvResult } from '@/config/env';

import { SupabaseConfigError } from './errors';

/** Throws SupabaseConfigError (and creates nothing) when the configuration gate fails. */
export async function createClient() {
  const result = getEnvResult();
  if (!result.ok) throw new SupabaseConfigError(result.missing, result.invalid);

  const cookieStore = await cookies();

  return createServerClient(result.env.NEXT_PUBLIC_SUPABASE_URL, result.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server Components cannot set cookies. The root proxy already refreshed the session and wrote the
          // cookies and cache headers, so this write can be ignored here.
        }
      },
    },
  });
}
