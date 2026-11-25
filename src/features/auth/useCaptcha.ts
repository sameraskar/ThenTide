'use client';

// Owner-side state for a TurnstileWidget (task 7.5). `ready` is the only condition that enables submit:
// it needs a configured site key AND a current token (fail closed, Req 2.21). Tokens are single use:
// `consume()` returns the token and clears it; `reset()` also asks the widget for a fresh challenge.
// Only the explicit auth requests (sign-in, sign-up, resend, anonymous sign-in) carry a token. Session
// refresh is done by supabase-js itself and sign-out takes no token, so neither goes through this hook.
import { useCallback, useRef, useState, type RefObject } from 'react';

import { getTurnstileSiteKey, type TurnstileHandle, type TurnstileWidgetProps } from '@/components/auth/TurnstileWidget';

export interface CaptchaControl {
  /** Spread onto <TurnstileWidget />. */
  widgetProps: Pick<TurnstileWidgetProps, 'onToken' | 'onExpire' | 'onError'> & { ref: RefObject<TurnstileHandle | null> };
  configured: boolean;
  /** True only with a configured key and an unused token. */
  ready: boolean;
  /** Returns the token and clears it (single use), or null. */
  consume: () => string | null;
  /** Clears the token and resets the widget. Call after every attempt that used (or failed to use) a token. */
  reset: () => void;
}

export function useCaptcha(): CaptchaControl {
  const configured = getTurnstileSiteKey() !== null;
  const handleRef = useRef<TurnstileHandle | null>(null);
  const tokenRef = useRef<string | null>(null);
  const [hasToken, setHasToken] = useState(false);

  const setToken = useCallback((token: string | null) => {
    tokenRef.current = token;
    setHasToken(token !== null);
  }, []);

  const onToken = useCallback((token: string) => setToken(token), [setToken]);
  const onDrop = useCallback(() => setToken(null), [setToken]);

  const consume = useCallback(() => {
    const token = tokenRef.current;
    setToken(null);
    return token;
  }, [setToken]);

  const reset = useCallback(() => {
    setToken(null);
    handleRef.current?.reset();
  }, [setToken]);

  return {
    widgetProps: { onToken, onExpire: onDrop, onError: onDrop, ref: handleRef },
    configured,
    ready: configured && hasToken,
    consume,
    reset,
  };
}
