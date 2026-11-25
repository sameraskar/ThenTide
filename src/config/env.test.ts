// Example cases for the startup configuration gate (task 3.11; Req 1.10, 1.11), ported from the Jest
// configuration-gate file with the NEXT_PUBLIC_* names, plus the URL and names-only cases.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getEnvResult, isHttpUrl, readRawEnv, REQUIRED_ENV_NAMES, validateEnv, type RawEnv } from './env';

const VALID: Required<Record<keyof RawEnv, string>> = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.test',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_placeholder',
  NEXT_PUBLIC_SITE_URL: 'http://localhost:3000',
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('validateEnv: missing values', () => {
  // Ported: empty object.
  it('treats an empty object as all three names missing', () => {
    expect(validateEnv({})).toEqual({ ok: false, missing: [...REQUIRED_ENV_NAMES], invalid: [] });
  });

  // Ported: whitespace-only value, adapted to the { ok, missing, invalid } shape.
  it('treats a whitespace-only value as missing', () => {
    const result = validateEnv({ ...VALID, NEXT_PUBLIC_SUPABASE_URL: '   ' });
    expect(result).toEqual({ ok: false, missing: ['NEXT_PUBLIC_SUPABASE_URL'], invalid: [] });
  });

  it('treats an explicitly undefined value as missing', () => {
    const result = validateEnv({ ...VALID, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined });
    expect(result).toEqual({ ok: false, missing: ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'], invalid: [] });
  });

  it('treats an empty string as missing', () => {
    const result = validateEnv({ ...VALID, NEXT_PUBLIC_SITE_URL: '' });
    expect(result).toEqual({ ok: false, missing: ['NEXT_PUBLIC_SITE_URL'], invalid: [] });
  });

  it('treats tabs and newlines only as missing', () => {
    const result = validateEnv({ ...VALID, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '\t\r\n ' });
    expect(result).toEqual({ ok: false, missing: ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'], invalid: [] });
  });

  it('lists missing and invalid names separately, in REQUIRED_ENV_NAMES order', () => {
    const result = validateEnv({ NEXT_PUBLIC_SITE_URL: '', NEXT_PUBLIC_SUPABASE_URL: 'project.supabase.test' });
    expect(result).toEqual({
      ok: false,
      missing: ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SITE_URL'],
      invalid: ['NEXT_PUBLIC_SUPABASE_URL'],
    });
  });
});

describe('validateEnv: valid environments', () => {
  it('accepts an environment where every variable is valid', () => {
    expect(validateEnv(VALID)).toEqual({ ok: true, env: VALID, missing: [], invalid: [] });
  });

  it('accepts http and https URLs', () => {
    for (const url of ['http://localhost:3000', 'http://127.0.0.1:54321', 'https://example.test', 'https://example.test/path?q=1']) {
      const result = validateEnv({ ...VALID, NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SITE_URL: url });
      expect(result.ok, url).toBe(true);
    }
  });

  it('trims leading and trailing whitespace from every value', () => {
    const result = validateEnv({
      NEXT_PUBLIC_SUPABASE_URL: `  ${VALID.NEXT_PUBLIC_SUPABASE_URL}\n`,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: `\t${VALID.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}  `,
      NEXT_PUBLIC_SITE_URL: `${VALID.NEXT_PUBLIC_SITE_URL} `,
    });
    expect(result).toEqual({ ok: true, env: VALID, missing: [], invalid: [] });
  });

  it('does not require the publishable key to be a URL', () => {
    expect(validateEnv({ ...VALID, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'not-a-url' }).ok).toBe(true);
  });

  it('returns a frozen env object', () => {
    const result = validateEnv(VALID);
    if (!result.ok) throw new Error('expected ok');
    expect(Object.isFrozen(result.env)).toBe(true);
  });
});

describe('validateEnv: malformed URLs', () => {
  const MALFORMED = [
    'project.supabase.test', // no scheme
    '//project.supabase.test', // scheme-relative
    'ftp://project.supabase.test',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://', // no host
    'https://user:pass@project.supabase.test', // embedded credentials
    'https://project supabase.test', // inner whitespace
  ];

  for (const value of MALFORMED) {
    it(`reports ${JSON.stringify(value)} as invalid for both URL variables`, () => {
      const result = validateEnv({ ...VALID, NEXT_PUBLIC_SUPABASE_URL: value, NEXT_PUBLIC_SITE_URL: value });
      expect(result).toEqual({
        ok: false,
        missing: [],
        invalid: ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SITE_URL'],
      });
    });
  }
});

describe('validateEnv: names-only error output', () => {
  it('never returns a value in any field of a failing result', () => {
    const sentinels = {
      NEXT_PUBLIC_SUPABASE_URL: 'ftp://sentinel-url.example',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sentinel-key-value',
      NEXT_PUBLIC_SITE_URL: 'javascript:sentinel()',
    };
    const result = validateEnv(sentinels);
    expect(result.ok).toBe(false);
    expect(Object.keys(result).sort()).toEqual(['invalid', 'missing', 'ok']);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('sentinel');
    for (const name of [...result.missing, ...result.invalid]) expect(REQUIRED_ENV_NAMES).toContain(name);
  });
});

describe('isHttpUrl', () => {
  it('accepts absolute http(s) URLs with a host', () => {
    expect(isHttpUrl('https://example.test')).toBe(true);
    expect(isHttpUrl('http://localhost:3000/')).toBe(true);
  });

  it('rejects other schemes, missing hosts, credentials and whitespace', () => {
    for (const value of ['example.test', 'ftp://example.test', 'javascript:alert(1)', 'https://', 'https://u:p@example.test', ' https://example.test']) {
      expect(isHttpUrl(value), value).toBe(false);
    }
  });
});

describe('readRawEnv and getEnvResult', () => {
  it('read the three NEXT_PUBLIC_* variables from process.env', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', VALID.NEXT_PUBLIC_SUPABASE_URL);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', VALID.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', VALID.NEXT_PUBLIC_SITE_URL);
    expect(readRawEnv()).toEqual(VALID);
    expect(getEnvResult()).toEqual({ ok: true, env: VALID, missing: [], invalid: [] });
  });

  it('report a missing variable from process.env by name', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', VALID.NEXT_PUBLIC_SUPABASE_URL);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', VALID.NEXT_PUBLIC_SITE_URL);
    expect(getEnvResult()).toEqual({ ok: false, missing: ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'], invalid: [] });
  });
});
