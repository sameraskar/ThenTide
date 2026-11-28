// Regression tests for getStoredTheme (judge review 2026-11-26): an anonymous Demo_Session_Identity's demo_operator profile carried the column default
// 'system' (sessions created before 0047), and the layouts applied it after hydration, so a Light first paint switched to the OS theme.
// The server Supabase client is mocked; no network.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const state = vi.hoisted(() => ({
  claims: null as Record<string, unknown> | null,
  row: null as Record<string, unknown> | null,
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
        maybeSingle: async () => ({ data: state.row, error: null }),
      };
      return chain;
    },
  }),
}));

import { getStoredTheme } from './profileServer';

beforeEach(() => {
  state.claims = null;
  state.row = null;
  state.from.mockReset();
});

describe('getStoredTheme', () => {
  it('returns null for an anonymous demo identity and does not read its profile', async () => {
    state.claims = { sub: 'anon-1', is_anonymous: true };
    state.row = { theme_preference: 'system' };
    expect(await getStoredTheme()).toBeNull();
    expect(state.from).not.toHaveBeenCalled();
  });

  it.each(['system', 'dark', 'light'] as const)('returns the saved %s preference of a registered user unchanged', async (theme) => {
    state.claims = { sub: 'user-1', is_anonymous: false };
    state.row = { theme_preference: theme };
    expect(await getStoredTheme()).toEqual({ userId: 'user-1', theme });
  });

  it('returns null without a signed-in subject', async () => {
    expect(await getStoredTheme()).toBeNull();
  });
});