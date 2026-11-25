// Auth screen copy and field-error messages (Req 2.2, 2.3, 2.5). Error messages for service failures live in
// src/lib/errors.ts; this module holds the form copy and the validation messages that state the bounds.
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  validateSignUp,
  type SignUpFieldErrors,
} from '@/domain/validation';

export const AUTH_COPY = {
  signIn: {
    title: 'Welcome back to your archive.',
    description: 'Sign in with your email and password.',
    submit: 'Sign in',
    submitting: 'Signing in',
    toSignUp: 'Create an account',
    // Shown when the email-link callback fails (/auth/callback redirects here with ?error=callback).
    callbackFailed: 'The email link could not be used. It may have expired. Sign in, or request a new verification email.',
  },
  signUp: {
    title: 'Start keeping what you think now.',
    description: 'An account lets you create personal capsules, join group capsules and post in Event Rooms.',
    submit: 'Create account',
    submitting: 'Creating account',
    toSignIn: 'Sign in instead',
    passwordHint: `At least ${PASSWORD_MIN_LENGTH} characters and at most ${PASSWORD_MAX_BYTES} bytes. Most characters are 1 byte; accented letters, symbols and emoji use 2 to 4.`,
    // Identical for a new and an existing email (Req 2.3).
    confirmationTitle: 'Check your email',
    confirmation: 'Check your email to confirm your account.',
    confirmationHelp: 'If you do not see it within a few minutes, check your spam folder or request a new link.',
  },
  verifyEmail: {
    title: 'Check your inbox.',
    description: 'We send a verification link to the address you signed up with. Open it to finish creating your account.',
    resend: 'Send a new verification email',
    resending: 'Sending',
    // Same text whether or not the address has an account (no account enumeration).
    resent: 'If this address has an account that is not verified yet, a new verification email is on its way.',
    toSignIn: 'Back to sign in',
  },
  fields: {
    email: 'Email',
    password: 'Password',
  },
} as const;

export const FIELD_MESSAGES = {
  emailRequired: 'Enter your email address.',
  passwordRequired: 'Enter your password.',
  emailFormat: 'Enter a valid email address, for example name@example.com.',
  emailLength: `The email address must be at most ${EMAIL_MAX_LENGTH} characters.`,
  passwordLength: `The password must have at least ${PASSWORD_MIN_LENGTH} characters and at most ${PASSWORD_MAX_BYTES} bytes. Most characters are 1 byte; accented letters, symbols and emoji use 2 to 4.`,
} as const;

export interface AuthFieldErrors {
  email?: string;
  password?: string;
}

/** Turns validateSignUp codes into messages that name the field and the accepted bounds (Req 2.2). */
export function signUpFieldMessages(errors: SignUpFieldErrors): AuthFieldErrors {
  const out: AuthFieldErrors = {};
  if (errors.email) out.email = errors.email === 'length' ? FIELD_MESSAGES.emailLength : FIELD_MESSAGES.emailFormat;
  if (errors.password) out.password = FIELD_MESSAGES.passwordLength;
  return out;
}

/** Email-only check reusing the shared validator (the password argument is not evaluated for the email field). */
export function emailFieldMessage(email: string): string | undefined {
  if (email.trim() === '') return FIELD_MESSAGES.emailRequired;
  const result = validateSignUp(email, '');
  return result.ok ? undefined : signUpFieldMessages(result.errors).email;
}
