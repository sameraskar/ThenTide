'use client';

// "Resend verification email" action (Req 2.5, 2.7, 2.14). Used inline on sign-in (email already typed) and on
// the verify-email screen. The success text is identical whether or not the address has an account. It owns its own
// Turnstile widget and passes the token to resendVerificationEmail (task 7.5; Req 2.21, 2.22).
import { useState } from 'react';

import { TurnstileWidget } from '@/components/auth/TurnstileWidget';
import { Button } from '@/components/ui/Button';
import { messageFor } from '@/lib/errors';

import { AUTH_COPY, emailFieldMessage } from './authCopy';
import { resendVerificationEmail } from './authApi';
import { AuthMessage } from './AuthMessage';
import { useCaptcha } from './useCaptcha';

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'error'; message: string };

export interface ResendVerificationProps {
  /** Address to send to. The caller owns the value; it is trimmed and validated here. */
  email: string;
  variant?: 'secondary' | 'quiet';
}

export function ResendVerification({ email, variant = 'secondary' }: ResendVerificationProps) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const captcha = useCaptcha();

  async function handleResend() {
    if (status.kind === 'sending') return;
    const address = email.trim();
    const invalid = emailFieldMessage(address);
    if (invalid) {
      setStatus({ kind: 'error', message: invalid });
      return;
    }
    const captchaToken = captcha.consume(); // single use
    if (!captchaToken) return; // fail closed (the button is disabled without a token)
    setStatus({ kind: 'sending' });
    const result = await resendVerificationEmail(address, { captchaToken });
    captcha.reset(); // the token is spent: success or failure (including AUTH_CAPTCHA_FAILED), get a new one
    setStatus(result.ok ? { kind: 'sent' } : { kind: 'error', message: messageFor(result.error.code) });
  }

  return (
    <div className="flex flex-col gap-3">
      <TurnstileWidget {...captcha.widgetProps} />
      <Button
        variant={variant}
        disabled={!captcha.ready}
        icon="arrow-right"
        loading={status.kind === 'sending'}
        loadingLabel={AUTH_COPY.verifyEmail.resending}
        onClick={handleResend}
      >
        {AUTH_COPY.verifyEmail.resend}
      </Button>
      <AuthMessage tone={status.kind === 'error' ? 'error' : 'info'}>
        {status.kind === 'sent' ? AUTH_COPY.verifyEmail.resent : status.kind === 'error' ? status.message : null}
      </AuthMessage>
    </div>
  );
}
