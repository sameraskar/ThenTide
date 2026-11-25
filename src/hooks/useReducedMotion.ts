'use client';

// prefers-reduced-motion as React state (Req 18.21). Use only where JavaScript drives a transition
// (for example the CapsuleBridge strokeDashoffset); CSS animations use Tailwind `motion-safe:` instead.
// SSR-safe: the server snapshot (and any environment without matchMedia) reports `true`, so nothing
// animates before the client has read the real preference; after hydration the hook re-renders with
// the browser value and follows later changes.
import { useSyncExternalStore } from 'react';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function mediaQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(REDUCED_MOTION_QUERY);
}

function subscribe(onChange: () => void): () => void {
  const mql = mediaQuery();
  if (mql === null) return () => {};
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

function getSnapshot(): boolean {
  return mediaQuery()?.matches ?? true;
}

function getServerSnapshot(): boolean {
  return true;
}

/** True when the user prefers reduced motion, or while the preference is unknown (server render). */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
