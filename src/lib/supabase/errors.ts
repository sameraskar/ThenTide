import type { EnvName } from '@/config/env';

/**
 * Thrown by the Supabase client factories when the startup configuration gate fails (Req 1.11), before any
 * client exists, so no request reaches the Backend. Carries variable NAMES only, never values.
 */
export class SupabaseConfigError extends Error {
  readonly code = 'CONFIG_INVALID';
  readonly missing: readonly EnvName[];
  readonly invalid: readonly EnvName[];

  constructor(missing: readonly EnvName[], invalid: readonly EnvName[]) {
    const parts = [
      missing.length > 0 ? `missing: ${missing.join(', ')}` : '',
      invalid.length > 0 ? `invalid: ${invalid.join(', ')}` : '',
    ].filter(Boolean);
    super(`Supabase configuration is incomplete (${parts.join('; ')})`);
    this.name = 'SupabaseConfigError';
    this.missing = missing;
    this.invalid = invalid;
  }
}
