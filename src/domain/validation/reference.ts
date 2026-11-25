import type {
  HandleValidation,
  ProfileEdit,
  ProfileFieldErrors,
  SignUpFieldErrors,
  SignUpInput,
  SourceUrlValidation,
  ThemePreference,
  ValidProfileEdit,
  ValidationResult,
} from './types';

export type FetchPolicyValidation = 'allowed' | 'invalid_url' | 'port_refused' | 'localhost_refused';

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
/**
 * Supabase Auth hashes passwords with bcrypt, which only reads the first 72 BYTES, so the
 * backend limit is 72 UTF-8 bytes, not 72 characters. The maximum is therefore checked in
 * bytes; the minimum stays 8 code points (a string of 8 code points is always >= 8 bytes, so
 * the byte rule can never make the minimum easier).
 */
export const PASSWORD_MAX_BYTES = 72;
export const HANDLE_PATTERN = /^[a-z0-9_]{3,30}$/;
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 50;
export const BIO_MAX_LENGTH = 280;
export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Same shape as the avatars storage policy and update_profile: <uid>/<uuid>.<jpg|jpeg|png|webp>. */
export const AVATAR_PATH_PATTERN = new RegExp(`^${UUID}/${UUID}\\.(jpg|jpeg|png|webp)$`);

/**
 * Pragmatic syntactic email check: one "@", a non-empty local part of allowed characters
 * without leading, trailing or doubled dots, and a domain of at least two dot-separated
 * labels (letters, digits, hyphens; no leading or trailing hyphen).
 */
const EMAIL_PATTERN =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;

/** Length in Unicode code points, matching Postgres char_length (Req 2.1 and 2.10 count characters). */
export function codePointLength(s: string): number {
  return Array.from(s).length;
}

/** Length of a string when encoded as UTF-8 bytes, matching Postgres octet_length (Req 2.1 password limit). */
export function utf8ByteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

export function asciiTrim(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === ' ') start += 1;
  while (end > start && s[end - 1] === ' ') end -= 1;
  return s.slice(start, end);
}

/** Trims leading and trailing spaces (matches SQL btrim). */
export function trimSpaces(s: string): string {
  return asciiTrim(s);
}

/** Normalizes a profile handle to lowercase string without leading/trailing whitespace (Req 2.8). */
export function normalizeHandle(handle: string): string {
  return handle.trim().toLowerCase();
}

export function validateEmail(email: string): boolean {
  if (codePointLength(email) > EMAIL_MAX_LENGTH) return false;
  return EMAIL_PATTERN.test(email);
}

export function validatePassword(password: string): boolean {
  if (codePointLength(password) < PASSWORD_MIN_LENGTH) return false;
  return utf8ByteLength(password) <= PASSWORD_MAX_BYTES;
}

export function validateHandle(handle: string): HandleValidation {
  const len = codePointLength(handle);
  if (len < 3 || len > 30 || !HANDLE_PATTERN.test(handle)) return 'format';
  return 'ok';
}

export function validateDisplayName(name: string): boolean {
  const trimmed = asciiTrim(name);
  const len = codePointLength(trimmed);
  return len >= DISPLAY_NAME_MIN_LENGTH && len <= DISPLAY_NAME_MAX_LENGTH;
}

export function validateBio(bio: string): boolean {
  return codePointLength(bio) <= BIO_MAX_LENGTH;
}

export function validateTheme(theme: string): theme is ThemePreference {
  return (THEME_PREFERENCES as readonly string[]).includes(theme);
}

export function validateAvatarPath(path: string): boolean {
  return AVATAR_PATH_PATTERN.test(path);
}

export function validateSignUp(email: string, password: string): ValidationResult<SignUpInput, SignUpFieldErrors> {
  const errors: SignUpFieldErrors = {};
  if (codePointLength(email) > EMAIL_MAX_LENGTH) {
    errors.email = 'length';
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = 'format';
  }

  if (codePointLength(password) < PASSWORD_MIN_LENGTH || utf8ByteLength(password) > PASSWORD_MAX_BYTES) {
    errors.password = 'length';
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: { email, password } };
}

export function validateProfileEdit(input: ProfileEdit): ValidationResult<ValidProfileEdit, ProfileFieldErrors> {
  const errors: ProfileFieldErrors = {};
  const value: ValidProfileEdit = {};

  if (input.handle !== undefined) {
    if (validateHandle(input.handle) !== 'ok') {
      errors.handle = 'format';
    } else {
      value.handle = input.handle;
    }
  }

  if (input.displayName !== undefined) {
    const trimmed = asciiTrim(input.displayName);
    const len = codePointLength(trimmed);
    if (len >= DISPLAY_NAME_MIN_LENGTH && len <= DISPLAY_NAME_MAX_LENGTH) {
      value.displayName = trimmed;
    } else {
      errors.displayName = 'length';
    }
  }

  if (input.bio !== undefined) {
    if (codePointLength(input.bio) <= BIO_MAX_LENGTH) {
      value.bio = input.bio;
    } else {
      errors.bio = 'length';
    }
  }

  if (input.theme !== undefined) {
    if (validateTheme(input.theme)) {
      value.theme = input.theme;
    } else {
      errors.theme = 'invalid';
    }
  }

  if (input.avatarPath !== undefined) {
    if (input.avatarPath === '' || validateAvatarPath(input.avatarPath)) {
      value.avatarPath = input.avatarPath;
    } else {
      errors.avatarPath = 'path';
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value };
}

/**
 * Validates an external source URL before it is accepted as a Source_Card (Req 11.1, 11.10).
 * Rejects empty, too long (> 2048), non-http/https, and malformed URLs or credentials.
 */
export function validateSourceUrl(url: string): SourceUrlValidation {
  if (!url || typeof url !== 'string' || url.length === 0) {
    return 'empty';
  }
  if (url.length > 2048) {
    return 'too_long';
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'malformed';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'scheme';
  }
  if (parsed.username || parsed.password) {
    return 'credentials';
  }
  return 'ok';
}

/**
 * Validates whether an accepted source URL satisfies the external fetch policy (Req 11.10, 11.12).
 * Refuses explicit ports other than 80 (http) and 443 (https), and localhost hostnames.
 */
export function validateFetchPolicy(u: string): FetchPolicyValidation {
  const v = validateSourceUrl(u);
  if (v !== 'ok') return 'invalid_url';
  const parsed = new URL(u);
  const https = parsed.protocol === 'https:';
  const defPort = https ? 443 : 80;
  const port = parsed.port === '' ? defPort : Number(parsed.port);
  if (port !== defPort || Number.isNaN(port)) {
    return 'port_refused';
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return 'localhost_refused';
  }
  return 'allowed';
}

export const YEAR_PATTERN = /^\d{4}$/;

/** The year as a number when the route segment or input is exactly four ASCII digits, otherwise null (Req 22.11). */
export function parseAnnualRecordYear(value: string): number | null {
  return YEAR_PATTERN.test(value) ? Number(value) : null;
}
