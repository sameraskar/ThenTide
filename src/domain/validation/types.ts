/**
 * Shared validation types (Req 2.1, 2.2, 2.8 to 2.11). Pure TypeScript, framework independent.
 *
 * Error codes match the keys of the TT_VALIDATION detail {"fields": {...}} raised by
 * public.update_profile (supabase/migrations/0007_profiles_rpcs.sql, "error keys"),
 * so the UI and the server report the same field and code.
 */

export type ThemePreference = 'system' | 'light' | 'dark';

/** Sign-up fields. `email` codes are client-side only (the server reports sign-up errors through Auth). */
export interface SignUpFieldErrors {
  email?: 'format' | 'length';
  password?: 'length';
}

/** Profile edit fields. Codes shared with 0007: handle format|taken, displayName length, bio length, avatarPath path|missing|size|type, theme invalid. */
export interface ProfileFieldErrors {
  handle?: 'format';
  displayName?: 'length';
  bio?: 'length';
  avatarPath?: 'path';
  theme?: 'invalid';
}

/** Server-only codes that no pure function can decide (uniqueness, object existence, size, MIME type). */
export type ServerOnlyProfileFieldErrors = {
  handle?: 'taken';
  avatarPath?: 'missing' | 'size' | 'type';
};

/** Discriminated result. Invalid input never throws. */
export type ValidationResult<V, E> = { ok: true; value: V } | { ok: false; errors: E };

export interface SignUpInput {
  email: string;
  password: string;
}

/**
 * A profile edit. As in update_profile, `undefined` means "keep the stored value".
 * For `avatarPath`, the empty string removes the avatar.
 */
export interface ProfileEdit {
  handle?: string;
  displayName?: string;
  bio?: string;
  avatarPath?: string;
  theme?: string;
}

/** Normalised values of a valid edit: display name trimmed (spaces only, like SQL btrim). */
export interface ValidProfileEdit {
  handle?: string;
  displayName?: string;
  bio?: string;
  avatarPath?: string;
  theme?: ThemePreference;
}

export type HandleValidation = 'ok' | 'format';

/** Result codes of the source URL policy (Property 18). */
export type SourceUrlValidation =
  | 'ok'
  | 'empty'
  | 'too_long'
  | 'malformed'
  | 'scheme'
  | 'credentials';
