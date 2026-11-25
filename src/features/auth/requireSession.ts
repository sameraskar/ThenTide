// Defence-in-depth session check for protected layouts (design "App Router route map", layer 2; Req 2.12,
// 2.20). The root proxy already redirects signed-out requests; this re-check covers a misconfigured
// matcher. Navigation control only: RLS and the RPCs decide data access. Task 7.6 completes it (admin and
// demo-session layouts, sign-out).
import 'server-only';

import type { Route } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { getEnvResult } from '@/config/env';
import { createClient } from '@/lib/supabase/server';

import { DEFAULT_AFTER_SIGN_IN_PATH, PATHNAME_HEADER, signInPathFor } from './routeAccess';

/**
 * Redirects to /sign-in?next=<path> when there are no verified claims. When the configuration gate fails it
 * returns without creating a Supabase client (the root layout renders only the ConfigError page).
 */
export async function requireSession(): Promise<void> {
  if (!getEnvResult().ok) return;

  const supabase = await createClient();
  let signedIn = false;
  try {
    const { data } = await supabase.auth.getClaims();
    signedIn = Boolean(data?.claims);
  } catch {
    signedIn = false;
  }
  if (signedIn) return;

  // The proxy sets the requested path on the request; signInPathFor passes it through safeNextPath, so a
  // spoofed or missing value can only fall back to /home.
  const requested = (await headers()).get(PATHNAME_HEADER) ?? DEFAULT_AFTER_SIGN_IN_PATH;
  redirect(signInPathFor(requested) as Route);
}
