'use client';

// Cloudflare Turnstile widget (task 7.5; Req 2.21 to 2.23, OD9 option A: native Supabase CAPTCHA).
// - Script: https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit through next/script.
// - Site key: NEXT_PUBLIC_TURNSTILE_SITE_KEY (public key only; the secret lives in the Supabase dashboard).
// - FAIL CLOSED: without a site key nothing is loaded or rendered except the text "CAPTCHA is not configured";
//   the owning form must keep submit disabled (see useCaptcha: `ready` is false). There is no bypass.
// - API: `onToken`, `onExpire`, `onError` callbacks and an imperative `reset()` through `ref` (React 19 ref prop).
//   A token is single use; the owner clears it after each attempt and calls `reset()` to get a fresh one.
// - Theme follows the app theme (next-themes resolved theme); colours come from theme tokens only.
import { useTheme } from 'next-themes';
import Script from 'next/script';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';

export const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const CAPTCHA_NOT_CONFIGURED_TEXT = 'CAPTCHA is not configured';

interface TurnstileRenderOptions {
  sitekey: string;
  theme?: 'light' | 'dark' | 'auto';
  appearance?: 'always' | 'execute' | 'interaction-only';
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'timeout-callback'?: () => void;
  'error-callback'?: (errorCode?: string) => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** Inlined by Next.js at build time (literal property access is required). Empty or whitespace means absent. */
export function getTurnstileSiteKey(): string | null {
  const key = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  return key ? key : null;
}

export interface TurnstileHandle {
  /** Discards the current token and asks Turnstile for a new challenge. */
  reset: () => void;
}

export interface TurnstileWidgetProps {
  onToken: (token: string) => void;
  /** Token expired or the challenge timed out: the owner must drop its token. */
  onExpire?: () => void;
  /** Script or challenge failed: the owner must drop its token. */
  onError?: () => void;
  ref?: Ref<TurnstileHandle>;
  /** Visible label of the labelled region. */
  label?: string;
}

type Status = 'loading' | 'ready' | 'verified' | 'expired' | 'error';

const STATUS_TEXT: Record<Status, string> = {
  loading: 'Loading the CAPTCHA.',
  ready: 'Complete the CAPTCHA to continue.',
  verified: 'CAPTCHA complete.',
  expired: 'The CAPTCHA expired. Complete it again.',
  error: 'The CAPTCHA could not load or failed. Reload the page or try again.',
};

export function TurnstileWidget({ onToken, onExpire, onError, ref, label = 'Human check' }: TurnstileWidgetProps) {
  const siteKey = getTurnstileSiteKey();
  const { resolvedTheme } = useTheme();
  const theme: 'light' | 'dark' | 'auto' = resolvedTheme === 'dark' ? 'dark' : resolvedTheme === 'light' ? 'light' : 'auto';
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | undefined>(undefined);
  const [scriptReady, setScriptReady] = useState(false);
  const [status, setStatus] = useState<Status>('loading');

  // Latest callbacks without re-rendering the widget.
  const handlers = useRef({ onToken, onExpire, onError });
  useEffect(() => {
    handlers.current = { onToken, onExpire, onError };
  });

  useImperativeHandle(ref, () => ({
    reset() {
      if (widgetIdRef.current !== undefined) {
        try {
          window.turnstile?.reset(widgetIdRef.current);
        } catch {
          // The widget may be gone; the owner has already dropped its token.
        }
      }
      setStatus('ready');
    },
  }), []);

  useEffect(() => {
    if (!siteKey) return;
    if (window.turnstile) setScriptReady(true);
  }, [siteKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!siteKey || !scriptReady || !container || !window.turnstile) return;
    const api = window.turnstile;
    const id = api.render(container, {
      sitekey: siteKey,
      theme,
      appearance: 'always',
      callback: (token) => {
        setStatus('verified');
        handlers.current.onToken(token);
      },
      'expired-callback': () => {
        setStatus('expired');
        handlers.current.onExpire?.();
      },
      'timeout-callback': () => {
        setStatus('expired');
        handlers.current.onExpire?.();
      },
      'error-callback': () => {
        setStatus('error');
        handlers.current.onError?.();
      },
    });
    widgetIdRef.current = id;
    setStatus('ready');
    return () => {
      if (id !== undefined) {
        try {
          api.remove(id);
        } catch {
          // Already removed.
        }
      }
      widgetIdRef.current = undefined;
    };
  }, [siteKey, scriptReady, theme]);

  if (!siteKey) {
    return (
      <div role="group" aria-label={label} className="rounded-control border border-border bg-surface p-3 font-sans text-body text-text">
        <p role="status">{CAPTCHA_NOT_CONFIGURED_TEXT}</p>
      </div>
    );
  }

  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2 rounded-control border border-border bg-surface p-3">
      <Script
        id="cloudflare-turnstile-api"
        src={TURNSTILE_SCRIPT_SRC}
        strategy="afterInteractive"
        onReady={() => setScriptReady(true)}
        onError={() => {
          setStatus('error');
          handlers.current.onError?.();
        }}
      />
      <div ref={containerRef} className="min-h-[65px]" />
      <p role="status" aria-live="polite" className="font-sans text-label text-text-muted">
        {STATUS_TEXT[status]}
      </p>
    </div>
  );
}
