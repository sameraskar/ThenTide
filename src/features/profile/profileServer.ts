// Server-side read of the caller's own profile (task 7.6; Req 2.10, 27.12). Selects only the columns that
// migration 0005 grants to `authenticated` (never `select('*')`); RLS policy profiles_select_scoped limits rows
// to the caller. Identity comes from getClaims(), never getSession().
import 'server-only';

import { THEME_PREFERENCES, type ThemePreference } from '@/domain/validation';
import { createClient } from '@/lib/supabase/server';

import type { OwnProfile } from './types';

export type OwnProfileResult =
  | { status: 'ok'; profile: OwnProfile; avatarUrl: string | null }
  /** Signed in, but no real-user profile row (for example an anonymous Demo_Session_Identity). */
  | { status: 'none' }
  | { status: 'error' };

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A verified full-user subject, excluding anonymous Demo_Session_Identities. */
export function fullUserIdFromClaims(claims: { sub?: unknown; is_anonymous?: unknown } | null | undefined): string | null {
  return typeof claims?.sub === 'string' && claims.sub !== '' && claims.is_anonymous !== true ? claims.sub : null;
}

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Reads the optional profile-backed theme for an already verified full user. A missing or unavailable profile is
 * a theme-bootstrap fallback, never an indication that the caller is signed out.
 */
export async function getStoredThemeForUser(
  supabase: ServerClient,
  userId: string,
): Promise<{ userId: string; theme: ThemePreference } | null> {
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('theme_preference')
      .eq('auth_user_id', userId)
      .eq('demo_scope', 'none')
      .maybeSingle();
    if (error || !data) return null;
    const theme = THEME_PREFERENCES.find((t) => t === (data as Record<string, unknown>).theme_preference);
    return theme ? { userId, theme } : null;
  } catch {
    return null;
  }
}

/**
 * The caller's stored theme preference for the client bootstrap (design "Theme preference": the Profile is the
 * source, next-themes' local storage mirrors it). Returns null on no session, no real-user profile row or any
 * error, so the caller retains the existing safe theme fallback.
 */
export async function getStoredTheme(): Promise<{ userId: string; theme: ThemePreference } | null> {
  try {
    const supabase = await createClient();
    const { data: claimsData } = await supabase.auth.getClaims();
    const userId = fullUserIdFromClaims(claimsData?.claims);
    if (!userId) return null;
    return getStoredThemeForUser(supabase, userId);
  } catch {
    return null;
  }
}

export async function getOwnProfile(): Promise<OwnProfileResult> {
  try {
    const supabase = await createClient();
    const { data: claimsData } = await supabase.auth.getClaims();
    const userId = claimsData?.claims?.sub;
    if (!userId) return { status: 'none' };

    const { data, error } = await supabase
      .from('profiles')
      .select('auth_user_id, handle, display_name, bio, avatar_path, theme_preference')
      .eq('auth_user_id', userId)
      .eq('demo_scope', 'none')
      .maybeSingle();
    if (error) return { status: 'error' };
    if (!data) return { status: 'none' };

    const row = data as Record<string, unknown>;
    const theme = THEME_PREFERENCES.find((t) => t === row.theme_preference) ?? 'light';
    const avatarPath = typeof row.avatar_path === 'string' && row.avatar_path !== '' ? row.avatar_path : null;
    return {
      status: 'ok',
      profile: { userId, handle: str(row.handle), displayName: str(row.display_name), bio: str(row.bio), avatarPath, theme },
      avatarUrl: avatarPath ? supabase.storage.from('avatars').getPublicUrl(avatarPath).data.publicUrl : null,
    };
  } catch {
    return { status: 'error' };
  }
}
