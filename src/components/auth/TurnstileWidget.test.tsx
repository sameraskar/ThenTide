// Tests for the Turnstile widget and the useCaptcha hook (task 7.5; Req 2.21 to 2.23).
// No real script load, no network: next/script and next-themes are mocked, window.turnstile is a local stub.
import { act, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scriptSrcs: string[] = [];

vi.mock('next/script', () => ({
  default: (props: { src?: string }) => {
    if (props.src) scriptSrcs.push(props.src);
    return null;
  },
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));

import { useCaptcha, type CaptchaControl } from '@/features/auth/useCaptcha';

import { CAPTCHA_NOT_CONFIGURED_TEXT, TurnstileWidget } from './TurnstileWidget';

const holder: { current: CaptchaControl | null } = { current: null };
function cap(): CaptchaControl {
  if (!holder.current) throw new Error('harness not rendered');
  return holder.current;
}
const authCall = vi.fn();

/** Mirrors the forms: widget from useCaptcha, submit disabled unless captcha.ready. */
function Harness() {
  const captcha = useCaptcha();
  useEffect(() => {
    holder.current = captcha;
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const token = captcha.consume();
        if (token) authCall(token);
      }}
    >
      <TurnstileWidget {...captcha.widgetProps} />
      <button type="submit" disabled={!captcha.ready}>
        Submit
      </button>
    </form>
  );
}

type RenderOptions = { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void; 'error-callback': () => void };
const turnstile = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
let lastOptions: RenderOptions | undefined;

beforeEach(() => {
  scriptSrcs.length = 0;
  authCall.mockReset();
  turnstile.render.mockReset().mockImplementation((_container: HTMLElement, options: RenderOptions) => {
    lastOptions = options;
    return 'widget-1';
  });
  turnstile.reset.mockReset();
  turnstile.remove.mockReset();
  lastOptions = undefined;
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete (window as { turnstile?: unknown }).turnstile;
});

describe('without a site key (fail closed)', () => {
  it.each(['', '   '])('site key %j renders the not-configured text, loads no script, keeps submit disabled', (key) => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', key);
    (window as { turnstile?: unknown }).turnstile = turnstile;
    render(<Harness />);

    expect(screen.getByText(CAPTCHA_NOT_CONFIGURED_TEXT)).toBeInTheDocument();
    expect(CAPTCHA_NOT_CONFIGURED_TEXT).toBe('CAPTCHA is not configured');
    expect(scriptSrcs).toEqual([]);
    expect(turnstile.render).not.toHaveBeenCalled();
    expect(cap().configured).toBe(false);
    expect(cap().ready).toBe(false);
    expect(cap().consume()).toBeNull();
    const submit = screen.getByRole('button', { name: 'Submit' });
    expect(submit).toBeDisabled();
    submit.click();
    expect(authCall).not.toHaveBeenCalled();
  });
});

describe('with a site key', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'test-site-key');
    (window as { turnstile?: unknown }).turnstile = turnstile;
  });

  it('loads the explicit-render script and renders with the site key; not ready before a token', () => {
    render(<Harness />);
    expect([...new Set(scriptSrcs)]).toEqual(['https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit']);
    expect(turnstile.render).toHaveBeenCalledTimes(1);
    expect(lastOptions?.sitekey).toBe('test-site-key');
    expect(cap().configured).toBe(true);
    expect(cap().ready).toBe(false);
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
  });

  it('becomes ready after onToken, consume() returns the token once, then null', () => {
    render(<Harness />);
    act(() => lastOptions?.callback('tok-1'));
    expect(cap().ready).toBe(true);
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();

    let first: string | null = null;
    let second: string | null = 'unset';
    act(() => {
      first = cap().consume();
      second = cap().consume();
    });
    expect(first).toBe('tok-1');
    expect(second).toBeNull();
    expect(cap().ready).toBe(false);
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
  });

  it('submit sends the token to the auth call exactly once', () => {
    render(<Harness />);
    act(() => lastOptions?.callback('tok-2'));
    act(() => screen.getByRole('button', { name: 'Submit' }).click());
    expect(authCall).toHaveBeenCalledTimes(1);
    expect(authCall).toHaveBeenCalledWith('tok-2');
  });

  it('reset() clears the token and calls window.turnstile.reset with the widget id', () => {
    render(<Harness />);
    act(() => lastOptions?.callback('tok-3'));
    expect(cap().ready).toBe(true);
    act(() => cap().reset());
    expect(cap().ready).toBe(false);
    expect(cap().consume()).toBeNull();
    expect(turnstile.reset).toHaveBeenCalledWith('widget-1');
  });

  it('expiry and error callbacks drop the token', () => {
    render(<Harness />);
    act(() => lastOptions?.callback('tok-4'));
    act(() => lastOptions?.['expired-callback']());
    expect(cap().ready).toBe(false);
    act(() => lastOptions?.callback('tok-5'));
    act(() => lastOptions?.['error-callback']());
    expect(cap().ready).toBe(false);
  });

  it('removes the widget on unmount', () => {
    const view = render(<Harness />);
    view.unmount();
    expect(turnstile.remove).toHaveBeenCalledWith('widget-1');
  });
});
