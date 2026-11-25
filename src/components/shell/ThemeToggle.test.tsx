import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toAppError } from '@/lib/errors';
import * as profileApi from '@/features/profile/profileApi';
import { ThemePersistenceProvider, useThemePersistence } from '@/features/profile/ThemePersistenceProvider';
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

describe('ThemeToggle and ThemePersistence (Req 2.10, 18.4)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    stubMatchMedia(false);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is a labelled radio group with System, Light and Dark, Light checked by default', () => {
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>,
    );
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['System', 'Light', 'Dark']);
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('defaults first-time visitors to Light even when OS prefers dark mode', () => {
    stubMatchMedia(true);
    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId={undefined}>
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Explicit System option still follows OS dark mode when chosen by the user
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'System' }));
    });
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('persists chosen theme across remounts for anonymous visitors', () => {
    stubMatchMedia(false);
    const { unmount } = render(
      <ThemeProvider>
        <ThemePersistenceProvider userId={undefined}>
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(localStorage.getItem('theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    unmount();

    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId={undefined}>
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('registered user without stored theme defaults to Light under OS dark mode', () => {
    stubMatchMedia(true);
    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-new-123" initialTheme={undefined}>
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
  });

  it('applies the chosen theme to <html data-theme> without a reload', () => {
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('component outside provider: local-only behaviour (no profile write)', () => {
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('anonymous user (userId undefined): no profile write', () => {
    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId={undefined}>
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
  });

  it('sandbox / demo session (canPersist explicitly false): no profile write', () => {
    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="demo-sandbox-operator" canPersist={false}>
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
  });

  it('authenticated full user: persistence enabled via updateProfile', async () => {
    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-full-123" initialTheme="light">
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(profileApi.updateProfile).toHaveBeenCalledWith({ theme: 'dark' });
  });

  it('public authenticated full user: persistence enabled via updateProfile', async () => {
    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-full-public" initialTheme="system">
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    });
    expect(profileApi.updateProfile).toHaveBeenCalledWith({ theme: 'light' });
  });

  it('initial theme synchronization: applies stored theme without a database write', () => {
    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-123" initialTheme="dark">
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
  });

  it('respects disablePersist prop even when canPersist is true', () => {
    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-123" initialTheme="light">
          <ThemeToggle disablePersist />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(profileApi.updateProfile).not.toHaveBeenCalled();
  });

  it('rapid consecutive selections: coalesces and guarantees sequential ordering with latest choice as final write', async () => {
    let resolveFirstRpc!: () => void;
    let resolveSecondRpc!: () => void;
    const calls: string[] = [];

    vi.mocked(profileApi.updateProfile).mockImplementation(async (params) => {
      const theme = params.theme;
      if (theme) {
        calls.push(theme);
      }
      if (theme === 'dark') {
        await new Promise<void>((res) => {
          resolveFirstRpc = res;
        });
      } else if (theme === 'system') {
        await new Promise<void>((res) => {
          resolveSecondRpc = res;
        });
      }
      return { ok: true, value: undefined };
    });

    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-123" initialTheme="light">
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );

    // 1. Select Dark (RPC starts, blocked)
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(calls).toEqual(['dark']);

    // 2. Select Light, then System while Dark is still in flight (Light coalesces into System)
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
      fireEvent.click(screen.getByRole('radio', { name: 'System' }));
    });
    // System has not been dispatched yet because Dark is still in flight
    expect(calls).toEqual(['dark']);

    // 3. Resolve Dark RPC
    await act(async () => {
      resolveFirstRpc();
    });

    // 4. Now System (the coalesced latest selection) must have been dispatched
    expect(calls).toEqual(['dark', 'system']);

    // 5. Complete System RPC
    await act(async () => {
      resolveSecondRpc();
    });

    // Final database write is guaranteed to be 'system'
    expect(calls[calls.length - 1]).toBe('system');
  });

  it('failed first request does not prevent subsequent selection from persisting', async () => {
    let callCount = 0;
    vi.mocked(profileApi.updateProfile).mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: false,
          error: toAppError(new Error('Temporary failure')),
        };
      }
      return { ok: true, value: undefined };
    });

    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-123" initialTheme="light">
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );

    // First selection fails
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    });
    expect(profileApi.updateProfile).toHaveBeenCalledWith({ theme: 'dark' });

    // Second selection should still proceed and succeed
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    });
    expect(profileApi.updateProfile).toHaveBeenCalledWith({ theme: 'light' });
  });

  it('storage API unavailable/throwing: in-memory ref prevents user selection from being overwritten by initial theme', () => {
    // Simulate sessionStorage throwing SecurityError (e.g. private mode or storage blocked)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Access denied (SecurityError)');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Access denied (SecurityError)');
    });

    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-123" initialTheme="dark">
          <ThemeToggle />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );

    // Initial mount applied dark once
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // User changes to light
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    });

    // Must remain light and NOT be reset to dark by the re-rendering effect
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('superseded requests resolve explicitly with { ok: true, superseded: true }', async () => {
    let resolveFirstRpc!: () => void;
    vi.mocked(profileApi.updateProfile).mockImplementation(async (params) => {
      if (params.theme === 'dark') {
        await new Promise<void>((res) => {
          resolveFirstRpc = res;
        });
      }
      return { ok: true, value: undefined };
    });

    let firstResult: any;
    let secondResult: any;

    function TestConsumer() {
      const { saveTheme } = useThemePersistence();
      return (
        <div>
          <button
            onClick={async () => {
              firstResult = await saveTheme('dark');
            }}
          >
            Save Dark
          </button>
          <button
            onClick={async () => {
              secondResult = await saveTheme('light');
            }}
          >
            Save Light
          </button>
        </div>
      );
    }

    render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-123" initialTheme="system">
          <TestConsumer />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );

    // Trigger dark (RPC starts and hangs)
    act(() => {
      fireEvent.click(screen.getByText('Save Dark'));
    });

    // While dark is in flight, trigger light (dark becomes superseded)
    act(() => {
      fireEvent.click(screen.getByText('Save Light'));
    });

    // Resolve dark
    await act(async () => {
      resolveFirstRpc();
    });

    expect(firstResult).toEqual({ ok: true, value: undefined, superseded: true });
    expect(secondResult).toEqual({ ok: true, value: undefined, superseded: false });
  });

  it('account change: changing userId cancels and drops queued writes for previous user', async () => {
    let resolveFirstRpc!: () => void;
    const calls: Array<{ theme: string }> = [];

    vi.mocked(profileApi.updateProfile).mockImplementation(async (params) => {
      calls.push({ theme: params.theme! });
      if (params.theme === 'dark') {
        await new Promise<void>((res) => {
          resolveFirstRpc = res;
        });
      }
      return { ok: true, value: undefined };
    });

    let firstResult: any;
    let queuedResult: any;

    function TestConsumer() {
      const { saveTheme } = useThemePersistence();
      return (
        <div>
          <button
            onClick={async () => {
              firstResult = await saveTheme('dark');
            }}
          >
            Save Dark
          </button>
          <button
            onClick={async () => {
              queuedResult = await saveTheme('light');
            }}
          >
            Save Light
          </button>
        </div>
      );
    }

    const { rerender } = render(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-A" initialTheme="system">
          <TestConsumer />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );

    // Start dark for user-A
    act(() => {
      fireEvent.click(screen.getByText('Save Dark'));
    });
    // Queue light for user-A
    act(() => {
      fireEvent.click(screen.getByText('Save Light'));
    });

    expect(calls).toEqual([{ theme: 'dark' }]);

    // User switches from user-A to user-B before dark finishes!
    rerender(
      <ThemeProvider>
        <ThemePersistenceProvider userId="user-B" initialTheme="system">
          <TestConsumer />
        </ThemePersistenceProvider>
      </ThemeProvider>,
    );

    // Now resolve user-A's dark RPC
    await act(async () => {
      resolveFirstRpc();
    });

    // User-A's queued light must NOT be dispatched under user-B!
    expect(calls).toEqual([{ theme: 'dark' }]);
    expect(queuedResult).toEqual({ ok: true, value: undefined, superseded: true });
  });
});
