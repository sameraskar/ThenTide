// Unit tests for the auth request wrappers (tasks 7.4, 7.5; Req 2.1, 2.3, 2.5 to 2.7, 2.14, 2.21 to 2.23).
// The browser Supabase client is mocked: no network, no live auth, no real credentials.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = {
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signInAnonymously: vi.fn(),
  resend: vi.fn(),
};
const createClient = vi.fn(() => ({ auth }));

vi.mock('@/lib/supabase/client', () => ({ createClient: () => createClient() }));

import { resendVerificationEmail, signInAnonymouslyWithCaptcha, signInWithPassword, signUpWithPassword } from './authApi';

const OK = { data: {}, error: null };

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'fake-publishable-key');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
  for (const fn of Object.values(auth)) fn.mockReset().mockResolvedValue(OK);
  createClient.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('captcha token passing', () => {
  it('signInWithPassword sends options.captchaToken only when a token is given', async () => {
    await signInWithPassword('a@example.test', 'pw', { captchaToken: 'tok' });
    expect(auth.signInWithPassword).toHaveBeenLastCalledWith({ email: 'a@example.test', password: 'pw', options: { captchaToken: 'tok' } });
    await signInWithPassword('a@example.test', 'pw');
    expect(auth.signInWithPassword).toHaveBeenLastCalledWith({ email: 'a@example.test', password: 'pw' });
    await signInWithPassword('a@example.test', 'pw', { captchaToken: '' });
    expect(auth.signInWithPassword.mock.calls.at(-1)?.[0]).not.toHaveProperty('options');
  });

  it('signUpWithPassword sends the token and an emailRedirectTo built from the site URL', async () => {
    await signUpWithPassword('a@example.test', 'password1', { captchaToken: 'tok' });
    expect(auth.signUp).toHaveBeenLastCalledWith({
      email: 'a@example.test',
      password: 'password1',
      options: { emailRedirectTo: 'http://localhost:3000/auth/callback', captchaToken: 'tok' },
    });
    await signUpWithPassword('a@example.test', 'password1');
    const options = auth.signUp.mock.calls.at(-1)?.[0].options;
    expect(options).toEqual({ emailRedirectTo: 'http://localhost:3000/auth/callback' });
    expect(options).not.toHaveProperty('captchaToken');
  });

  it('signUpWithPassword omits emailRedirectTo when the configuration gate fails', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    await signUpWithPassword('a@example.test', 'password1', { captchaToken: 'tok' });
    expect(auth.signUp.mock.calls.at(-1)?.[0].options).toEqual({ captchaToken: 'tok' });
  });

  it('resendVerificationEmail sends the token and the redirect target for a signup resend', async () => {
    await resendVerificationEmail('a@example.test', { captchaToken: 'tok' });
    expect(auth.resend).toHaveBeenLastCalledWith({
      type: 'signup',
      email: 'a@example.test',
      options: { emailRedirectTo: 'http://localhost:3000/auth/callback', captchaToken: 'tok' },
    });
    await resendVerificationEmail('a@example.test');
    expect(auth.resend.mock.calls.at(-1)?.[0].options).not.toHaveProperty('captchaToken');
  });

  it('signInAnonymouslyWithCaptcha refuses an empty token without calling the client', async () => {
    const result = await signInAnonymouslyWithCaptcha('');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('AUTH_CAPTCHA_FAILED');
    expect(createClient).not.toHaveBeenCalled();
    expect(auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('signInAnonymouslyWithCaptcha sends the token', async () => {
    expect(await signInAnonymouslyWithCaptcha('tok')).toEqual({ ok: true });
    expect(auth.signInAnonymously).toHaveBeenCalledWith({ options: { captchaToken: 'tok' } });
  });
});

describe('error mapping through toAppError', () => {
  const cases: Array<[string, unknown, string]> = [
    ['captcha_failed', { name: 'AuthApiError', code: 'captcha_failed', status: 400, message: 'captcha verification process failed' }, 'AUTH_CAPTCHA_FAILED'],
    ['invalid_credentials', { name: 'AuthApiError', code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' }, 'AUTH_INVALID_CREDENTIALS'],
    ['email_not_confirmed', { name: 'AuthApiError', code: 'email_not_confirmed', status: 400, message: 'Email not confirmed' }, 'AUTH_EMAIL_NOT_CONFIRMED'],
    ['over_request_rate_limit', { name: 'AuthApiError', code: 'over_request_rate_limit', status: 429, message: 'rate limit' }, 'AUTH_RATE_LIMITED'],
    ['HTTP 429 without code', { name: 'AuthApiError', status: 429, message: 'slow down' }, 'AUTH_RATE_LIMITED'],
    ['network TypeError', new TypeError('Failed to fetch'), 'TT_SERVICE_UNAVAILABLE'],
  ];

  it.each(cases)('signInWithPassword maps %s', async (_label, error, code) => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error });
    const result = await signInWithPassword('a@example.test', 'pw', { captchaToken: 't' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(code);
  });

  it.each(cases)('a thrown %s is also mapped (all wrappers)', async (_label, error, code) => {
    auth.signUp.mockRejectedValue(error);
    auth.resend.mockRejectedValue(error);
    auth.signInAnonymously.mockRejectedValue(error);
    const results = [
      await signUpWithPassword('a@example.test', 'password1'),
      await resendVerificationEmail('a@example.test'),
      await signInAnonymouslyWithCaptcha('t'),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe(code);
    }
  });

  it('sign-up treats an already-registered answer as success', async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: { name: 'AuthApiError', code: 'user_already_exists', status: 422, message: 'User already registered' } });
    expect(await signUpWithPassword('a@example.test', 'password1', { captchaToken: 't' })).toEqual({ ok: true });
  });

  it('sign-up still reports other errors (captcha_failed)', async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: { code: 'captcha_failed', status: 400, message: 'captcha verification process failed' } });
    const result = await signUpWithPassword('a@example.test', 'password1', { captchaToken: 't' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('AUTH_CAPTCHA_FAILED');
  });
});

describe('token scope (static check of authApi.ts)', () => {
  const source = readFileSync(fileURLToPath(new URL('./authApi.ts', import.meta.url)), 'utf8');

  it('exports exactly the four request wrappers as functions', () => {
    const names = [...source.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]);
    expect(names.sort()).toEqual(['resendVerificationEmail', 'signInAnonymouslyWithCaptcha', 'signInWithPassword', 'signUpWithPassword']);
  });

  it('has no refresh or sign-out wrapper and no use of those client calls', () => {
    expect(source).not.toMatch(/refreshSession|signOut|resetPasswordForEmail/);
  });

  it('only the four wrappers take a token parameter', () => {
    const signatures = [...source.matchAll(/^export (?:async )?function (\w+)\(([^)]*)\)/gm)];
    const withToken = signatures.filter((m) => /captchaToken|AuthRequestOptions/.test(m[2] ?? '')).map((m) => m[1]);
    expect(withToken.sort()).toEqual(['resendVerificationEmail', 'signInAnonymouslyWithCaptcha', 'signInWithPassword', 'signUpWithPassword']);
  });
});
