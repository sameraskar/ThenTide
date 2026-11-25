'use client';

// Email and password sign-in (Req 2.4 to 2.7, 2.12, 2.14). Behaviour:
// - one identical message for a wrong password and an unknown email (Req 2.6; both arrive as invalid_credentials);
// - unverified email: verification-required message with a Resend action (Req 2.5);
// - rate-limit, CAPTCHA and outage messages keep the email, the password is cleared after any failed request
//   (Req 2.7, 2.14);
// - on success navigate to the already-validated `next` path (default /home), validated again here.
// A Turnstile token (task 7.5, OD9) is passed as `{ captchaToken }`; submit stays disabled until one exists.
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { TurnstileWidget } from '@/components/auth/TurnstileWidget';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { LinkButton } from '@/components/ui/LinkButton';
import { messageFor } from '@/lib/errors';

import { signInWithPassword } from './authApi';
import { AUTH_COPY, FIELD_MESSAGES, type AuthFieldErrors } from './authCopy';
import { AuthMessage } from './AuthMessage';
import { ResendVerification } from './ResendVerification';
import { safeNextPath } from './routeAccess';
import { useCaptcha } from './useCaptcha';

const EMAIL_ID = 'sign-in-email';
const PASSWORD_ID = 'sign-in-password';

interface FormMessage {
  code: string;
  text: string;
}

export interface SignInFormProps {
  /** Post-sign-in target, already passed through safeNextPath by the page (re-validated before navigation). */
  next: string;
}

export function SignInForm({ next }: SignInFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [message, setMessage] = useState<FormMessage | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Focus management: first invalid field, otherwise the message region, after each failed submit.
  // A new object per failed submit; the effect depends only on it and reads nothing else.
  const [focusRequest, setFocusRequest] = useState<{ target: 'email' | 'password' | 'message' } | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const captcha = useCaptcha();

  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.target === 'email') document.getElementById(EMAIL_ID)?.focus();
    else if (focusRequest.target === 'password') document.getElementById(PASSWORD_ID)?.focus();
    else messageRef.current?.focus();
  }, [focusRequest]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const address = email.trim();
    // Sign-in only requires both values; the 8 characters / 72 bytes bounds apply to sign-up (Req 2.1, 2.2).
    const errors: AuthFieldErrors = {};
    if (address === '') errors.email = FIELD_MESSAGES.emailRequired;
    if (password === '') errors.password = FIELD_MESSAGES.passwordRequired;
    setMessage(null);
    setFieldErrors(errors);
    if (errors.email || errors.password) {
      setFocusRequest({ target: errors.email ? 'email' : 'password' });
      return;
    }

    const captchaToken = captcha.consume(); // single use; cleared even if the request fails
    if (!captchaToken) return; // fail closed: never send without a token (submit is disabled anyway)

    setSubmitting(true);
    const result = await signInWithPassword(address, password, { captchaToken });
    if (result.ok) {
      const target = safeNextPath(next);
      router.replace(target as Route);
      router.refresh();
      return; // keep the busy state until navigation replaces the page
    }
    captcha.reset(); // every failed attempt, including AUTH_CAPTCHA_FAILED
    setPassword('');
    setMessage({ code: result.error.code, text: messageFor(result.error.code) });
    setSubmitting(false);
    setFocusRequest({ target: 'message' });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5" aria-label={AUTH_COPY.signIn.submit}>
      <Field
        id={EMAIL_ID}
        label={AUTH_COPY.fields.email}
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={fieldErrors.email}
      />
      <Field
        id={PASSWORD_ID}
        label={AUTH_COPY.fields.password}
        type="password"
        name="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={fieldErrors.password}
      />
      <AuthMessage ref={messageRef} tone="error">
        {message?.text}
      </AuthMessage>
      {message?.code === 'AUTH_EMAIL_NOT_CONFIRMED' ? <ResendVerification email={email} /> : null}
      <TurnstileWidget {...captcha.widgetProps} />
      <Button type="submit" fullWidth loading={submitting} loadingLabel={AUTH_COPY.signIn.submitting} disabled={!captcha.ready}>
        {AUTH_COPY.signIn.submit}
      </Button>
      <LinkButton href="/sign-up" variant="quiet" fullWidth>
        {AUTH_COPY.signIn.toSignUp}
      </LinkButton>
    </form>
  );
}
