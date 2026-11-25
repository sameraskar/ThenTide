// Startup configuration gate (Req 1.10, 1.11; design "Startup configuration gate").
// Pure, network-free and framework-independent: no React, Next.js, DOM or Supabase imports, so a future
// native client can reuse it. Never log or render values; results carry variable NAMES only.

export const REQUIRED_ENV_NAMES = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_SITE_URL',
] as const;

export type EnvName = (typeof REQUIRED_ENV_NAMES)[number];
export type RawEnv = Partial<Record<EnvName, string | undefined>>;
export type AppEnv = Readonly<Record<EnvName, string>>;

export type EnvResult =
  | { readonly ok: true; readonly env: AppEnv; readonly missing: readonly []; readonly invalid: readonly [] }
  | { readonly ok: false; readonly missing: readonly EnvName[]; readonly invalid: readonly EnvName[] };

/** Variables whose value must be an absolute http(s) URL. */
const URL_ENV_NAMES: ReadonlySet<EnvName> = new Set<EnvName>(['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SITE_URL']);

function isMissing(value: unknown): boolean {
  return typeof value !== 'string' || value.trim() === '';
}

/** Absolute http: or https: URL with a host and no embedded credentials. */
export function isHttpUrl(value: string): boolean {
  if (/\s/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.hostname !== '' &&
    url.username === '' &&
    url.password === ''
  );
}

/**
 * A variable is missing when it is undefined, not a string, empty or whitespace only.
 * A present URL variable is invalid when it is not an absolute http(s) URL.
 * `missing` lists exactly the missing names, `invalid` the malformed ones, both in REQUIRED_ENV_NAMES order.
 */
export function validateEnv(raw: RawEnv): EnvResult {
  const missing: EnvName[] = [];
  const invalid: EnvName[] = [];
  const env = {} as Record<EnvName, string>;
  for (const name of REQUIRED_ENV_NAMES) {
    const value = raw[name];
    if (isMissing(value)) {
      missing.push(name);
      continue;
    }
    const trimmed = (value as string).trim();
    if (URL_ENV_NAMES.has(name) && !isHttpUrl(trimmed)) {
      invalid.push(name);
      continue;
    }
    env[name] = trimmed;
  }
  if (missing.length > 0 || invalid.length > 0) return { ok: false, missing, invalid };
  return { ok: true, env: Object.freeze(env), missing: [], invalid: [] };
}

/**
 * Static property access is required so Next.js inlines NEXT_PUBLIC_* at build time
 * (dynamic access such as process.env[name] is not inlined in the client bundle).
 */
export function readRawEnv(): RawEnv {
  return {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  };
}

/** Current validated environment, evaluated on each call. */
export function getEnvResult(): EnvResult {
  return validateEnv(readRawEnv());
}
