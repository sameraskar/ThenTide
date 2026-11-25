'use client';

// Verify-email screen body (Req 2.5): the user types the address (it is not carried in the URL) and
// requests a new verification email. The result text never reveals whether the address has an account.
import { useState } from 'react';

import { Field } from '@/components/ui/Field';
import { LinkButton } from '@/components/ui/LinkButton';

import { AUTH_COPY } from './authCopy';
import { ResendVerification } from './ResendVerification';

export function VerifyEmailPanel() {
  const [email, setEmail] = useState('');
  return (
    <div className="flex flex-col gap-5">
      <Field
        label={AUTH_COPY.fields.email}
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <ResendVerification email={email} />
      <LinkButton href="/sign-in" variant="quiet" fullWidth>
        {AUTH_COPY.verifyEmail.toSignIn}
      </LinkButton>
    </div>
  );
}
