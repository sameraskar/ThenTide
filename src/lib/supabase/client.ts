// Browser Supabase client for Client Components (forms, Realtime, Turnstile). Design "Supabase in Next.js".
// createBrowserClient keeps a single instance per browser tab, so calling createClient() repeatedly is cheap.
import { createBrowserClient } from '@supabase/ssr';

import { getEnvResult } from '@/config/env';

import { SupabaseConfigError } from './errors';

/** Throws SupabaseConfigError (and creates nothing) when the configuration gate fails. */
export function createClient() {
  const result = getEnvResult();
  if (!result.ok) throw new SupabaseConfigError(result.missing, result.invalid);
  return createBrowserClient(result.env.NEXT_PUBLIC_SUPABASE_URL, result.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}
