'use client';

// Theme preference persistence and bootstrap synchronization (design "Theme preference", Req 2.10, 18.4).
// 1. Initial bootstrap: applies stored Profile theme once per tab session (sessionStorage guard with in-memory fallback)
//    without writing back. A storage failure will not cause later selections to be overwritten.
// 2. Active changes: when an authenticated full user changes theme through any ThemeToggle, persists to their profile
//    via the authorized update_profile RPC. Writes are serialized in a FIFO queue with stale intermediate selections
//    coalesced, guaranteeing that the database's final stored value matches the user's latest selection.
// 3. Demo/sandbox and unauthenticated contexts have canPersist=false, preventing accidental profile writes.
// 4. Session safety: changing userId or unmounting drops any queued writes for the previous identity without leakage.
import { useTheme } from 'next-themes';
import { createContext, useContext, useEffect, useRef, useCallback, type ReactNode } from 'react';

import type { ThemePreference } from '@/domain/validation';
import { AppError, toAppError } from '@/lib/errors';
import { updateProfile } from '@/features/profile/profileApi';

const KEY_PREFIX = 'tt-theme-synced:';

export type ThemeSaveResult =
  | { ok: true; value: undefined; superseded?: boolean }
  | { ok: false; error: AppError };

export interface ThemePersistenceContextValue {
  canPersist: boolean;
  saveTheme: (theme: ThemePreference) => Promise<ThemeSaveResult>;
}

const DEFAULT_CONTEXT: ThemePersistenceContextValue = {
  canPersist: false,
  saveTheme: async () => ({ ok: true, value: undefined, superseded: false }),
};

export const ThemePersistenceContext = createContext<ThemePersistenceContextValue>(DEFAULT_CONTEXT);

export function useThemePersistence(): ThemePersistenceContextValue {
  return useContext(ThemePersistenceContext);
}

export interface ThemePersistenceProviderProps {
  children: ReactNode;
  userId?: string;
  initialTheme?: ThemePreference;
  canPersist?: boolean;
}

export function ThemePersistenceProvider({
  children,
  userId,
  initialTheme,
  canPersist: canPersistProp,
}: ThemePersistenceProviderProps) {
  const { theme: current, setTheme } = useTheme();
  const canPersist = canPersistProp ?? Boolean(userId);

  // In-memory one-time guard protecting against sessionStorage throwing or being disabled (Req 2.3)
  const hasBootstrappedRef = useRef(false);

  // Concurrency and serialized promise queue refs (Req 2.1)
  const inFlightRef = useRef(false);
  const queuedTargetRef = useRef<{
    theme: ThemePreference;
    ticket: number;
    userId?: string;
    resolve: (res: ThemeSaveResult) => void;
  } | null>(null);
  const latestTicketRef = useRef(0);
  const currentUserIdRef = useRef(userId);

  // Account/session change guard: if userId changes on the provider, invalidate queued work for prior user
  if (currentUserIdRef.current !== userId) {
    if (queuedTargetRef.current) {
      queuedTargetRef.current.resolve({ ok: true, value: undefined, superseded: true });
      queuedTargetRef.current = null;
    }
    latestTicketRef.current++;
    hasBootstrappedRef.current = false;
    currentUserIdRef.current = userId;
  }

  // Cleanup on unmount: invalidate pending tickets and drop queued requests
  useEffect(() => {
    return () => {
      if (queuedTargetRef.current) {
        queuedTargetRef.current.resolve({ ok: true, value: undefined, superseded: true });
        queuedTargetRef.current = null;
      }
      latestTicketRef.current++;
    };
  }, []);

  // Initial bootstrap: apply stored theme once per tab session if it differs from local storage.
  useEffect(() => {
    if (!userId || !initialTheme || current === undefined) return;
    if (hasBootstrappedRef.current) return;
    hasBootstrappedRef.current = true;

    try {
      const key = `${KEY_PREFIX}${userId}`;
      if (window.sessionStorage.getItem(key) === '1') return;
      window.sessionStorage.setItem(key, '1');
    } catch {
      // sessionStorage unavailable or throws: in-memory ref prevents any future re-application on this mount
    }

    if (current !== initialTheme) {
      setTheme(initialTheme);
    }
  }, [current, initialTheme, userId, setTheme]);

  // Dispatch runner for serialized queue with coalescing
  const dispatchSave = useCallback(
    async (
      target: ThemePreference,
      ticket: number,
      targetUserId: string | undefined,
      resolve: (res: ThemeSaveResult) => void,
    ) => {
      let result: ThemeSaveResult;
      try {
        const rpcRes = await updateProfile({ theme: target });
        result = rpcRes.ok
          ? { ok: true, value: undefined, superseded: false }
          : { ok: false, error: rpcRes.error };
      } catch (err) {
        // Guarantee no unhandled promise rejections for fire-and-forget callers
        result = {
          ok: false,
          error: toAppError(err),
        };
      }

      // Check if this request is still the active choice and target user hasn't changed
      if (ticket === latestTicketRef.current && currentUserIdRef.current === targetUserId) {
        resolve(result);
      } else {
        resolve({ ok: true, value: undefined, superseded: true });
      }

      // Process next queued request, if any
      if (queuedTargetRef.current) {
        const next = queuedTargetRef.current;
        queuedTargetRef.current = null;
        // Check if queued request matches current userId
        if (next.userId === currentUserIdRef.current) {
          dispatchSave(next.theme, next.ticket, next.userId, next.resolve);
        } else {
          next.resolve({ ok: true, value: undefined, superseded: true });
          inFlightRef.current = false;
        }
      } else {
        inFlightRef.current = false;
      }
    },
    [],
  );

  // Shared persistence function using the authorized update_profile RPC.
  const saveTheme = useCallback(
    (value: ThemePreference): Promise<ThemeSaveResult> => {
      if (!canPersist || !userId) {
        return Promise.resolve({ ok: true, value: undefined, superseded: false });
      }

      const ticket = ++latestTicketRef.current;

      return new Promise<ThemeSaveResult>((resolve) => {
        if (inFlightRef.current) {
          // Coalesce: if another request was already waiting in queue, resolve it as superseded
          if (queuedTargetRef.current) {
            queuedTargetRef.current.resolve({ ok: true, value: undefined, superseded: true });
          }
          // Queue the latest target with current user identity
          queuedTargetRef.current = { theme: value, ticket, userId, resolve };
          return;
        }

        // Start in-flight RPC
        inFlightRef.current = true;
        dispatchSave(value, ticket, userId, resolve);
      });
    },
    [canPersist, userId, dispatchSave],
  );

  return (
    <ThemePersistenceContext.Provider value={{ canPersist, saveTheme }}>
      {children}
    </ThemePersistenceContext.Provider>
  );
}
