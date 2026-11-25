'use client';

// Sign-up (Req 2.1 to 2.3, 2.7, 2.14). Validation uses validateSignUp (no bounds re-implemented here).
// A new and an already registered email show the SAME confirmation (no account enumeration, Req 2.3); the
// confirmation never echoes the address. Invalid input creates no account, keeps the email and states the bounds
// (Req 2.2). A Turnstile token (task 7.5) is passed as `{ captchaToken }` to signUpWithPassword; submit stays disabled until one exists.
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { TurnstileWidget } from '@/components/auth/TurnstileWidget';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { LinkButton } from '@/components/ui/LinkButton';
import { validateSignUp } from '@/domain/validation';
import { messageFor } from '@/lib/errors';

import { signUpWithPassword } from './authApi';
import { AUTH_COPY, signUpFieldMessages, type AuthFieldErrors } from './authCopy';
import { AuthMessage } from './AuthMessage';
import { useCaptcha } from './useCaptcha';

const EMAIL_ID = 'sign-up-email';
const PASSWORD_ID = 'sign-up-password';

export function SignUpForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  // A new object per failed submit; the effect depends only on it and reads nothing else.
  const [focusRequest, setFocusRequest] = useState<{ target: 'email' | 'password' | 'message' } | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const confirmationRef = useRef<HTMLDivElement>(null);
  const captcha = useCaptcha();

  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.target === 'email') document.getElementById(EMAIL_ID)?.focus();
    else if (focusRequest.target === 'password') document.getElementById(PASSWORD_ID)?.focus();
    else messageRef.current?.focus();
  }, [focusRequest]);

  useEffect(() => {
    if (sent) confirmationRef.current?.focus();
  }, [sent]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const address = email.trim();
    setErrorText(null);
    const validation = validateSignUp(address, password);
    if (!validation.ok) {
      setFieldErrors(signUpFieldMessages(validation.errors));
      setFocusRequest({ target: validation.errors.email ? 'email' : 'password' });
      return;
    }
    setFieldErrors({});

    const captchaToken = captcha.consume(); // single use; cleared even if the request fails
    if (!captchaToken) return; // fail closed: never send without a token (submit is disabled anyway)

    setSubmitting(true);
    const result = await signUpWithPassword(validation.value.email, validation.value.password, { captchaToken });
    setSubmitting(false);
    setPassword('');
    if (result.ok) {
      setSent(true);
      return;
    }
    captcha.reset(); // every failed attempt, including AUTH_CAPTCHA_FAILED
    setErrorText(messageFor(result.error.code));
    setFocusRequest({ target: 'message' });
  }

  if (sent) {
    return (
      <div className="flex flex-col gap-5">
        <AuthMessage ref={confirmationRef} tone="info">
          {AUTH_COPY.signUp.confirmation}
        </AuthMessage>
        <p className="font-sans text-body text-text">{AUTH_COPY.signUp.confirmationHelp}</p>
        <div className="flex flex-wrap gap-3">
          <LinkButton href="/verify-email" variant="secondary">
            {AUTH_COPY.verifyEmail.resend}
          </LinkButton>
          <LinkButton href="/sign-in" variant="quiet">
            {AUTH_COPY.verifyEmail.toSignIn}
          </LinkButton>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5" aria-label={AUTH_COPY.signUp.submit}>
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
        autoComplete="new-password"
        required
        hint={AUTH_COPY.signUp.passwordHint}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={fieldErrors.password}
      />
      <AuthMessage ref={messageRef} tone="error">
        {errorText}
      </AuthMessage>
      <TurnstileWidget {...captcha.widgetProps} />
      <Button type="submit" fullWidth loading={submitting} loadingLabel={AUTH_COPY.signUp.submitting} disabled={!captcha.ready}>
        {AUTH_COPY.signUp.submit}
      </Button>
      <LinkButton href="/sign-in" variant="quiet" fullWidth>
        {AUTH_COPY.signUp.toSignIn}
      </LinkButton>
    </form>
  );
}
