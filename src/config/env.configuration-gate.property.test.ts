// Feature: thentide-mvp, Property 42: Configuration gate
// **Validates: Requirements 1.11**
//
// Property test for the startup configuration gate (task 3.4, design Property 42), ported from the Jest
// version by task 3.11. Covers the `validateEnv` half of Property 42; the render-only-ConfigError and
// proxy-skip halves are structural (app/layout.tsx, src/lib/supabase/proxy.ts) and not exercised here.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { REQUIRED_ENV_NAMES, validateEnv, type EnvName, type RawEnv } from './env';

type Kind = 'missing' | 'invalid' | 'valid';
type Generated = { readonly kind: Kind; readonly value: string | undefined; readonly omit: boolean };

const URL_NAMES: ReadonlySet<EnvName> = new Set<EnvName>(['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SITE_URL']);

const whitespace = fc.string({ unit: fc.constantFrom(' ', '\t', '\r', '\n'), minLength: 0, maxLength: 4 });

/** Undefined (absent or explicit), empty, or whitespace only. */
const missingValue: fc.Arbitrary<Generated> = fc.record({
  kind: fc.constant<Kind>('missing'),
  value: fc.oneof(fc.constant(undefined), fc.constant(''), whitespace.filter((s) => s.length > 0)),
  omit: fc.boolean(),
});

/** Absolute http(s) URL with optional surrounding whitespace. */
const validUrl = fc
  .tuple(whitespace, fc.webUrl({ validSchemes: ['http', 'https'] }), whitespace)
  .map(([before, url, after]) => `${before}${url}${after}`);

/** Present (non-blank) but not an absolute http(s) URL without credentials. */
const invalidUrl = fc.oneof(
  fc.domain(),
  fc.domain().map((d) => `ftp://${d}`),
  fc.domain().map((d) => `javascript:alert('${d}')`),
  fc.domain().map((d) => `https://user:secret@${d}`),
  fc.domain().map((d) => `https://${d}/a b`),
);

/** Any non-blank string, with optional surrounding whitespace. */
const validKey = fc
  .tuple(whitespace, fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim() !== ''), whitespace)
  .map(([before, key, after]) => `${before}${key}${after}`);

function valueFor(name: EnvName): fc.Arbitrary<Generated> {
  const present = (kind: Kind, value: fc.Arbitrary<string>): fc.Arbitrary<Generated> =>
    value.map((v) => ({ kind, value: v, omit: false }));
  if (URL_NAMES.has(name)) return fc.oneof(missingValue, present('invalid', invalidUrl), present('valid', validUrl));
  return fc.oneof(missingValue, present('valid', validKey));
}

const scenario = fc.record({
  NEXT_PUBLIC_SUPABASE_URL: valueFor('NEXT_PUBLIC_SUPABASE_URL'),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: valueFor('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'),
  NEXT_PUBLIC_SITE_URL: valueFor('NEXT_PUBLIC_SITE_URL'),
});

function toRawEnv(generated: Record<EnvName, Generated>): RawEnv {
  const raw: RawEnv = {};
  for (const name of REQUIRED_ENV_NAMES) {
    const entry = generated[name];
    if (entry.value === undefined && entry.omit) continue;
    raw[name] = entry.value;
  }
  return raw;
}

describe('Property 42: Configuration gate', () => {
  it('reports exactly the missing and invalid names, and ok only when there are none', () => {
    fc.assert(
      fc.property(scenario, (generated) => {
        const raw = toRawEnv(generated);
        const missing = REQUIRED_ENV_NAMES.filter((n) => generated[n].kind === 'missing');
        const invalid = REQUIRED_ENV_NAMES.filter((n) => generated[n].kind === 'invalid');
        const result = validateEnv(raw);

        if (missing.length === 0 && invalid.length === 0) {
          const env = Object.fromEntries(REQUIRED_ENV_NAMES.map((n) => [n, (raw[n] as string).trim()]));
          expect(result).toEqual({ ok: true, env, missing: [], invalid: [] });
        } else {
          // Names only: the failure result has exactly these three fields and no values.
          expect(result).toEqual({ ok: false, missing, invalid });
        }
      }),
      { numRuns: 300 },
    );
  });

  it('accepts every environment of valid values and returns them trimmed', () => {
    const allValid = fc.record({
      NEXT_PUBLIC_SUPABASE_URL: validUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: validKey,
      NEXT_PUBLIC_SITE_URL: validUrl,
    });
    fc.assert(
      fc.property(allValid, (raw) => {
        const result = validateEnv(raw);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        for (const name of REQUIRED_ENV_NAMES) expect(result.env[name]).toBe(raw[name].trim());
      }),
      { numRuns: 100 },
    );
  });
});
