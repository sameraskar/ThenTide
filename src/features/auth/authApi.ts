// Auth request wrappers for the auth screens (task 7.4; Req 2.1, 2.4 to 2.7, 2.14). Client-side only: they use
// the browser Supabase client with the publishable key. Every failure is converted with toAppError, so
// callers never see raw Auth errors. The forms pass `captchaToken` (task 7.5, Req 2.21 to 2.23); `options` is
// only built when a token is present. Session refresh and sign-out never go through this module.
import { getEnvResult } from '@/config/env';
import { AppError, toAppError } from '@/lib/errors';
import { createClient } from '@/lib/supabase/client';

import { AUTH_CALLBACK_PATH } from './routeAccess';

export type AuthResult = { ok: true } | { ok: false; error: AppError };

export interface AuthRequestOptions {
  /** Cloudflare Turnstile token (task 7.5). Never sent for session refresh. */
  captchaToken?: string;
}

function captchaOptions(options: AuthRequestOptions | undefined): { captchaToken: string } | undefined {
  return options?.captchaToken ? { captchaToken: options.captchaToken } : undefined;
}

/**
 * Verification email target: `<NEXT_PUBLIC_SITE_URL>/auth/callback` (route handler that exchanges the code,
 * task 7.6). Undefined when the configuration gate fails. The URL must also be in the hosted project's
 * Auth redirect allow-list (owner configuration, not changed from code).
 */
function emailRedirectTo(): string | undefined {
  const result = getEnvResult();
  return result.ok ? new URL(AUTH_CALLBACK_PATH, result.env.NEXT_PUBLIC_SITE_URL).toString() : undefined;
}

/** Options for requests that send a verification email: redirect target plus the CAPTCHA token when present. */
function emailLinkOptions(request: AuthRequestOptions | undefined): { emailRedirectTo?: string; captchaToken?: string } {
  const redirect = emailRedirectTo();
  return { ...(redirect ? { emailRedirectTo: redirect } : {}), ...captchaOptions(request) };
}

/** Email and password sign-in (Req 2.4 to 2.6). Success means a session cookie was established. */
export async function signInWithPassword(email: string, password: string, request?: AuthRequestOptions): Promise<AuthResult> {
  try {
    const supabase = createClient();
    const captcha = captchaOptions(request);
    const { error } = await supabase.auth.signInWithPassword({ email, password, ...(captcha ? { options: captcha } : {}) });
    return error ? { ok: false, error: toAppError(error) } : { ok: true };
  } catch (thrown) {
    return { ok: false, error: toAppError(thrown) };
  }
}

/**
 * Sign-up (Req 2.1, 2.3). An "already registered" answer is reported as success so the screen shows the same
 * confirmation for new and existing emails (Req 2.3); Auth itself already answers an existing confirmed email
 * with a plain success.
 */
export async function signUpWithPassword(email: string, password: string, request?: AuthRequestOptions): Promise<AuthResult> {
  try {
    const supabase = createClient();
    const { error } = await supabase.auth.signUp({ email, password, options: emailLinkOptions(request) });
    if (!error) return { ok: true };
    const appError = toAppError(error);
    return appError.code === 'AUTH_ALREADY_REGISTERED' ? { ok: true } : { ok: false, error: appError };
  } catch (thrown) {
    return { ok: false, error: toAppError(thrown) };
  }
}

/**
 * Anonymous sign-in for the Demo_Sandbox (Req 2.21, 2.22: the token is mandatory). No call site yet; the demo
 * entry is a later task. An empty token is refused without a request (fail closed).
 */
export async function signInAnonymouslyWithCaptcha(captchaToken: string): Promise<AuthResult> {
  if (!captchaToken) return { ok: false, error: new AppError('AUTH_CAPTCHA_FAILED') };
  try {
    const supabase = createClient();
    const { error } = await supabase.auth.signInAnonymously({ options: { captchaToken } });
    return error ? { ok: false, error: toAppError(error) } : { ok: true };
  } catch (thrown) {
    return { ok: false, error: toAppError(thrown) };
  }
}

/** Resends the sign-up verification email (Req 2.5). Auth answers the same way for unknown addresses. */
export async function resendVerificationEmail(email: string, request?: AuthRequestOptions): Promise<AuthResult> {
  try {
    const supabase = createClient();
    const { error } = await supabase.auth.resend({ type: 'signup', email, options: emailLinkOptions(request) });
    return error ? { ok: false, error: toAppError(error) } : { ok: true };
  } catch (thrown) {
    return { ok: false, error: toAppError(thrown) };
  }
}
