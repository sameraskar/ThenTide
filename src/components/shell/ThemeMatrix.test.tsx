// Theme behaviour matrix (judge review 2026-11-26). getStoredTheme returns null for anonymous identities (src/features/profile/profileServer.ts), so the
// layouts mount ThemePersistenceProvider without userId/initialTheme for them; registered users receive their stored preference.
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as profileApi from '@/features/profile/profileApi';
import { ThemePersistenceProvider } from '@/features/profile/ThemePersistenceProvider';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { ThemeToggle } from './ThemeToggle';

vi.mock('@/features/profile/profileApi', () => ({
  updateProfile: vi.fn(async () => ({ ok: true, value: undefined })),
}));

function stubMatchMedia(prefersDark: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('dark') ? prefersDark : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

function renderWith(props: { userId?: string; initialTheme?: 'system' | 'light' | 'dark' }) {
  return render(
    <ThemeProvider>
      <ThemePersistenceProvider userId={props.userId} initialTheme={props.initialTheme}>
        <ThemeToggle />
      </ThemePersistenceProvider>
    </ThemeProvider>,
  );
}

describe('theme behaviour matrix', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    stubMatchMedia(true); // OS prefers dark in every case
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('first-time anonymous visitor: Light, and it stays Light (no profile preference is applied)', async () => {
    renderWith({});
    await act(async () => {});
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('theme')).not.toBe('system');
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
  });

  it('returning anonymous visitor with System stored in this browser: keeps System (browser value, not changed by the fix)', async () => {
    localStorage.setItem('theme', 'system');
    renderWith({});
    await act(async () => {});
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark', 'system'] as const)('registered user with an explicit %s preference gets it applied without a write', async (pref) => {
    renderWith({ userId: `user-${pref}`, initialTheme: pref });
    await act(async () => {});
    const label = pref === 'light' ? 'Light' : pref === 'dark' ? 'Dark' : 'System';
    expect(screen.getByRole('radio', { name: label })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe(pref === 'light' ? 'light' : 'dark');
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
  });
});