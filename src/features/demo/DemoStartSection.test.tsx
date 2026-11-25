// src/features/demo/DemoStartSection.test.tsx
// KH-5: the interactive demo start is fail-closed. Without a Turnstile site key the button is disabled and a notice explains why;
// with a key it stays disabled until a token exists. The widget and demoApi are replaced at the module boundary (no script load, no Supabase).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
const api = vi.hoisted(() => ({ startDemoSession: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('./demoApi', () => api);
vi.mock('@/components/auth/TurnstileWidget', () => ({
  getTurnstileSiteKey: () => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || null,
  TurnstileWidget: ({ onToken }: { onToken: (token: string) => void }) =>
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ? (
      <button type="button" onClick={() => onToken('captcha-token')}>
        Solve captcha
      </button>
    ) : (
      <p role="status">CAPTCHA is not configured</p>
    ),
}));

import { DemoStartSection } from './DemoStartSection';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const startButton = () => screen.getByRole('button', { name: /start interactive sandbox/i }) as HTMLButtonElement;

describe('DemoStartSection CAPTCHA gate (KH-5)', () => {
  it('disables the start button and explains why when CAPTCHA is not configured', () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '');
    render(<DemoStartSection />);

    expect(startButton().disabled).toBe(true);
    expect(screen.getByText(/the interactive demo is unavailable: captcha is not configured/i)).toBeTruthy();
    expect(startButton().getAttribute('aria-describedby')).toBe('demo-captcha-unavailable');
    expect(document.getElementById('demo-captcha-unavailable')).toBeTruthy();

    fireEvent.click(startButton());
    expect(api.startDemoSession).not.toHaveBeenCalled();
  });

  it('keeps the button disabled until a token exists, then starts with that token', async () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'site-key');
    api.startDemoSession.mockResolvedValue({ ok: true, value: { sandboxId: 'sb-1', clockAt: '', expiresAt: '' } });
    render(<DemoStartSection />);

    expect(startButton().disabled).toBe(true);
    expect(screen.queryByText(/captcha is not configured/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /solve captcha/i }));
    await waitFor(() => expect(startButton().disabled).toBe(false));

    fireEvent.click(startButton());
    await waitFor(() => expect(api.startDemoSession).toHaveBeenCalledWith('captcha-token'));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/demo/session/sb-1'));
  });
});
