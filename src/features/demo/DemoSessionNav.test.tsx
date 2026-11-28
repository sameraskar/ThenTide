// src/features/demo/DemoSessionNav.test.tsx
// KH-6 (2026-11-22): after a successful demo_reset the UI moves to the NEW sandbox id (the old one is retired and refused by the database).
// demoApi is replaced at the module boundary because the real one calls Supabase.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
const api = vi.hoisted(() => ({
  resetSandbox: vi.fn(),
  exitSandbox: vi.fn(),
  fastForwardSandbox: vi.fn(),
  getSandboxDetails: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('./demoApi', () => api);

import { DemoSessionNav } from './DemoSessionNav';

const OLD_ID = '11111111-1111-4111-8111-111111111111';
const NEW_ID = '22222222-2222-4222-8222-222222222222';

const DETAILS = {
  sandbox: { id: OLD_ID, clockAt: '2026-06-05T12:00:00Z', createdAt: '2026-06-01T12:00:00Z', expiresAt: '2026-06-06T12:00:00Z' },
  capsules: [
    { id: 'c1', sandboxId: OLD_ID, demoScope: 'sandbox', status: 'SEALED', opensAt: '2026-07-01T09:00:00Z', kind: 'group', title: 'Sealed one' },
    { id: 'c2', sandboxId: OLD_ID, demoScope: 'sandbox', status: 'SEALED', opensAt: '2026-06-20T09:00:00Z', kind: 'group', title: 'Sealed two' },
    { id: 'c3', sandboxId: OLD_ID, demoScope: 'sandbox', status: 'FILLING', opensAt: '2026-06-01T09:00:00Z', kind: 'group', title: 'Filling' },
  ],
  events: [
    { id: 'e1', slug: 'ev', sandboxId: OLD_ID, demoScope: 'sandbox', startsAt: '2026-06-10T10:00:00Z', endsAt: '2026-06-12T10:00:00Z', phase: 'BEFORE', title: 'Ev' },
  ],
  invitations: [],
  earlyOpenRequests: [],
};

beforeEach(() => {
  api.getSandboxDetails.mockResolvedValue({ ok: true, value: DETAILS });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DemoSessionNav presets (KH-17)', () => {
  it('fast-forwards to targets derived from the sandbox events and capsules', async () => {
    // The mocked clock stays put so that every preset remains enabled for the next click.
    api.fastForwardSandbox.mockResolvedValue({ ok: true, value: { clockAt: '2026-06-05T12:00:00Z' } });
    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);

    const opening = await screen.findByRole('button', { name: /fast-forward to opening/i });
    await waitFor(() => expect((opening as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(opening);
    await waitFor(() => expect(api.fastForwardSandbox).toHaveBeenCalledWith(OLD_ID, '2026-06-20T09:00:00.000Z'));

    fireEvent.click(screen.getByRole('button', { name: /event during/i }));
    await waitFor(() => expect(api.fastForwardSandbox).toHaveBeenCalledWith(OLD_ID, '2026-06-10T11:00:00.000Z'));

    fireEvent.click(screen.getByRole('button', { name: /event after/i }));
    await waitFor(() => expect(api.fastForwardSandbox).toHaveBeenCalledWith(OLD_ID, '2026-06-12T11:00:00.000Z'));
  });

  it('disables the presets while the sandbox has no events or sealed capsules', async () => {
    api.getSandboxDetails.mockResolvedValue({ ok: true, value: { ...DETAILS, capsules: [], events: [] } });
    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    await waitFor(() => expect(api.getSandboxDetails).toHaveBeenCalled());
    for (const name of [/event during/i, /event after/i, /fast-forward to opening/i]) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('shows a fast-forward error from the server (bound enforced by the database)', async () => {
    api.fastForwardSandbox.mockResolvedValue({ ok: false, error: { message: 'Target is beyond the limit.' } });
    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    const opening = await screen.findByRole('button', { name: /fast-forward to opening/i });
    await waitFor(() => expect((opening as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(opening);
    expect((await screen.findByRole('alert')).textContent).toContain('Target is beyond the limit.');
  });
});

describe('DemoSessionNav reset', () => {
  it('replaces the route with the new sandbox id returned by the reset', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.resetSandbox.mockResolvedValue({
      ok: true,
      value: { success: true, sandboxId: NEW_ID, previousSandboxId: OLD_ID, clockAt: '2026-06-01T12:00:00Z', expiresAt: '2026-06-02T12:00:00Z' },
    });

    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    fireEvent.click(screen.getByRole('button', { name: /reset sandbox/i }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/demo/session/${NEW_ID}`));
    expect(api.resetSandbox).toHaveBeenCalledWith(OLD_ID);
    expect(router.replace).not.toHaveBeenCalledWith(`/demo/session/${OLD_ID}`);
  });

  it('stays on the current route and shows the error when the reset fails', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.resetSandbox.mockResolvedValue({ ok: false, error: { message: 'Reset failed (test).' } });

    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    fireEvent.click(screen.getByRole('button', { name: /reset sandbox/i }));

    await waitFor(() => expect(screen.getByText('Reset failed (test).')).toBeTruthy());
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('DemoSessionNav exit', () => {
  it('does nothing when the visitor cancels exit confirmation', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    fireEvent.click(screen.getByRole('button', { name: /exit sandbox/i }));

    expect(api.exitSandbox).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('retires sandbox, redirects with session=ended when anonymous sign-out ran, and refreshes', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.exitSandbox.mockResolvedValue({
      ok: true,
      value: { success: true, sandboxId: OLD_ID, retiredAt: '2026-11-25T12:00:00Z', sessionEnded: true },
    });

    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    fireEvent.click(screen.getByRole('button', { name: /exit sandbox/i }));

    await waitFor(() => expect(api.exitSandbox).toHaveBeenCalledWith(OLD_ID));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/demo?exited=1&session=ended'));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('redirects with session=preserved when a full signed-in user exits', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.exitSandbox.mockResolvedValue({
      ok: true,
      value: { success: true, sandboxId: OLD_ID, retiredAt: '2026-11-25T12:00:00Z', sessionEnded: false },
    });

    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    fireEvent.click(screen.getByRole('button', { name: /exit sandbox/i }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/demo?exited=1&session=preserved'));
  });

  it('stays on current route and renders alert when exitSandbox fails', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.exitSandbox.mockResolvedValue({ ok: false, error: { message: 'Exit rejected (test).' } });

    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    fireEvent.click(screen.getByRole('button', { name: /exit sandbox/i }));

    expect((await screen.findByRole('alert')).textContent).toContain('Exit rejected (test).');
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('DemoSessionNav layout (judge review 2026-11-26)', () => {
  it('renders the sandbox controls in normal flow, not stuck over the page content', async () => {
    render(<DemoSessionNav sandboxId={OLD_ID} initialClockAt="2026-06-05T12:00:00Z" />);
    const header = screen.getByTestId('sandbox-controls');
    // The app TopBar is the only sticky header; a second sticky/fixed bar stacked on it and covered headings and card tops while scrolling.
    expect(header.className).not.toMatch(/\b(sticky|fixed|absolute)\b/);
    expect(header.className).not.toMatch(/\btop-0\b/);
    expect(await screen.findByRole('button', { name: /fast-forward to opening/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /reset sandbox/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /exit sandbox/i })).toBeTruthy();
  });
});