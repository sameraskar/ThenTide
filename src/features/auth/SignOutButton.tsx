'use client';

// Sign out (Req 2.13): ends the session with the browser client (no CAPTCHA token), then replaces the page with
// /sign-in and refreshes so server components drop the old session. The root proxy and the protected layouts
// deny protected routes afterwards (no cookie, no claims). A failure keeps the user signed in and says so.
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { messageFor, toAppError } from '@/lib/errors';
import { createClient } from '@/lib/supabase/client';

import { SIGN_IN_PATH } from './routeAccess';
import { AuthMessage } from './AuthMessage';

export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleClick() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const { error } = await createClient().auth.signOut();
      if (error) throw error;
    } catch (thrown) {
      setMessage(messageFor(toAppError(thrown).code));
      setBusy(false);
      return;
    }
    router.replace(SIGN_IN_PATH as Route);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <AuthMessage tone="error">{message}</AuthMessage>
      <Button variant="secondary" loading={busy} loadingLabel="Signing out" onClick={handleClick}>
        Sign out
      </Button>
    </div>
  );
}
