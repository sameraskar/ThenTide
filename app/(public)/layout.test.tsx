import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const state = vi.hoisted(() => ({
  claims: null as Record<string, unknown> | null,
  profile: null as Record<string, unknown> | null,
  profileError: null as unknown,
  from: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: state.claims ? { claims: state.claims } : null, error: null }) },
    from: (table: string) => {
      state.from(table);
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: state.profile, error: state.profileError }),
      };
      return chain;
    },
  }),
}));

vi.mock('@/components/shell/AppShell', () => ({
  AppShell: ({ variant, children }: { variant: string; children: React.ReactNode }) => (
    <div data-testid="shell" data-variant={variant}>
      {children}
    </div>
  ),
}));

vi.mock('@/features/profile/ThemePersistenceProvider', () => ({
  ThemePersistenceProvider: ({
    userId,
    initialTheme,
    children,
  }: {
    userId?: string;
    initialTheme?: string;
    children: React.ReactNode;
  }) => (
    <div data-testid="theme-provider" data-user-id={userId ?? ''} data-initial-theme={initialTheme ?? ''}>
      {children}
    </div>
  ),
}));

import PublicLayout from './layout';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

beforeEach(() => {
  state.claims = null;
  state.profile = null;
  state.profileError = null;
});

async function renderLayout() {
  render(await PublicLayout({ children: <p>Public content</p> }));
  return screen.getByTestId('shell');
}

describe('PublicLayout shell eligibility', () => {
  it('uses the public shell for an anonymous visitor', async () => {
    const shell = await renderLayout();

    expect(shell).toHaveAttribute('data-variant', 'public');
    expect(state.from).not.toHaveBeenCalled();
  });

  it('uses the public shell for an anonymous demo operator', async () => {
    state.claims = { sub: 'demo-operator', is_anonymous: true };

    const shell = await renderLayout();

    expect(shell).toHaveAttribute('data-variant', 'public');
    expect(state.from).not.toHaveBeenCalled();
  });

  it('uses the authenticated shell and stored theme for a registered user with a profile', async () => {
    state.claims = { sub: 'registered-user', is_anonymous: false };
    state.profile = { theme_preference: 'dark' };

    const shell = await renderLayout();

    expect(shell).toHaveAttribute('data-variant', 'app');
    expect(screen.getByTestId('theme-provider')).toHaveAttribute('data-user-id', 'registered-user');
    expect(screen.getByTestId('theme-provider')).toHaveAttribute('data-initial-theme', 'dark');
  });

  it('keeps the authenticated shell when a registered user has no profile yet', async () => {
    state.claims = { sub: 'registered-user', is_anonymous: false };

    const shell = await renderLayout();

    expect(shell).toHaveAttribute('data-variant', 'app');
    expect(screen.getByTestId('theme-provider')).toHaveAttribute('data-user-id', '');
  });

  it('keeps the authenticated shell when the profile lookup fails', async () => {
    state.claims = { sub: 'registered-user', is_anonymous: false };
    state.profileError = new Error('profile lookup failed');

    const shell = await renderLayout();

    expect(shell).toHaveAttribute('data-variant', 'app');
    expect(screen.getByTestId('theme-provider')).toHaveAttribute('data-initial-theme', '');
  });

  it('keeps the authenticated shell when the profile theme is invalid', async () => {
    state.claims = { sub: 'registered-user', is_anonymous: false };
    state.profile = { theme_preference: 'sepia' };

    const shell = await renderLayout();

    expect(shell).toHaveAttribute('data-variant', 'app');
    expect(screen.getByTestId('theme-provider')).toHaveAttribute('data-initial-theme', '');
  });
});
