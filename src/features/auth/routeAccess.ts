// Route access table (design "App Router route map", Req 2.12, 2.20). Single source used by the root proxy,
// the protected layouts and the Playwright route-smoke test. Pure TypeScript: no React, Next.js, DOM or
// Supabase imports, so it is unit- and property-testable. Navigation control only; RLS decides data access.

export type RouteAccess = 'public' | 'owner-only' | 'protected' | 'admin';

/** Path used for the sign-in screen and the default target after sign-in. */
export const SIGN_IN_PATH = '/sign-in';
export const DEFAULT_AFTER_SIGN_IN_PATH = '/home';

/**
 * Request header the root proxy sets to the requested path and query, so protected layouts (which do not
 * receive the pathname) can build `?next=`. Any client-sent value is overwritten by the proxy, and the value
 * always passes through safeNextPath.
 */
export const PATHNAME_HEADER = 'x-tt-pathname';

/**
 * Supabase email-link landing route handler (`app/auth/callback/route.ts`): exchanges `?code=` for a session.
 * Public, because the visitor has no session until the exchange succeeds.
 */
export const AUTH_CALLBACK_PATH = '/auth/callback';

/** Longest `next` value honoured; anything longer falls back to the default. */
const MAX_NEXT_LENGTH = 2048;

const SEGMENT = '[^/]+';

const PUBLIC_EXACT: ReadonlySet<string> = new Set([
  '/',
  '/sign-in',
  '/sign-up',
  '/verify-email',
  AUTH_CALLBACK_PATH,
  '/explore',
  '/privacy',
  '/terms',
  '/demo',
]);

const PUBLIC_PATTERNS: readonly RegExp[] = [
  new RegExp(`^/explore/capsules/${SEGMENT}$`),
  new RegExp(`^/events/${SEGMENT}$`),
  /^\/demo\/showcase(?:\/.*)?$/,
  new RegExp(`^/annual-record/${SEGMENT}$`),
  new RegExp(`^/profiles/${SEGMENT}$`),
];

/** `/demo/session/[id]` and every route below it: owning Demo_Session_Identity only (ownership checked in the DB). */
const OWNER_ONLY_PATTERN = new RegExp(`^/demo/session/${SEGMENT}(?:/.*)?$`);

const ADMIN_PATTERN = /^\/admin(?:\/.*)?$/;

/** Removes trailing slashes (except for the root path). Matching is case-sensitive. */
function normalizePath(pathname: string): string {
  if (pathname === '' || pathname === '/') return '/';
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/**
 * Access class of a URL pathname (no query string). Every path not listed as public, owner-only or admin is
 * protected (Req 2.20), including unknown paths.
 */
export function routeAccess(pathname: string): RouteAccess {
  const path = normalizePath(pathname);
  if (PUBLIC_EXACT.has(path) || PUBLIC_PATTERNS.some((re) => re.test(path))) return 'public';
  if (OWNER_ONLY_PATTERN.test(path)) return 'owner-only';
  if (ADMIN_PATTERN.test(path)) return 'admin';
  return 'protected';
}

/** True when the route needs a signed-in identity (protected, owner-only and admin routes). */
export function requiresSession(pathname: string): boolean {
  return routeAccess(pathname) !== 'public';
}

/** True for C0 controls, space, DEL and C1 controls (U+0000 to U+0020, U+007F to U+009F). */
function hasControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/**
 * Returns `value` when it is a same-origin relative path that starts with exactly one `/`; otherwise the
 * fallback. Rejects protocol-relative `//host`, any backslash, absolute URLs (`https:`, `javascript:` ...),
 * control characters and whitespace (URL parsers strip tabs and newlines, which could turn `/\t/host` into
 * `//host`), and values longer than 2048 characters.
 */
export function safeNextPath(value: unknown, fallback: string = DEFAULT_AFTER_SIGN_IN_PATH): string {
  if (typeof value !== 'string') return fallback;
  if (value.length === 0 || value.length > MAX_NEXT_LENGTH) return fallback;
  if (value[0] !== '/') return fallback;
  if (value[1] === '/' || value[1] === '\\') return fallback;
  if (value.includes('\\')) return fallback;
  if (hasControlOrSpace(value)) return fallback;
  // Final check: resolving against a sentinel origin must keep that origin and the same path start.
  const base = 'http://same-origin.invalid';
  let resolved: URL;
  try {
    resolved = new URL(value, base);
  } catch {
    return fallback;
  }
  if (resolved.origin !== base || !resolved.pathname.startsWith('/') || resolved.pathname.startsWith('//')) {
    return fallback;
  }
  return value;
}

/** `/sign-in?next=<encoded path+search>`; the `next` value is passed through safeNextPath first. */
export function signInPathFor(nextPathAndSearch: string): string {
  return `${SIGN_IN_PATH}?next=${encodeURIComponent(safeNextPath(nextPathAndSearch))}`;
}
