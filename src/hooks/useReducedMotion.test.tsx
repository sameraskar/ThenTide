import { act, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { REDUCED_MOTION_QUERY, useReducedMotion } from './useReducedMotion';

// jsdom has no matchMedia; this minimal MediaQueryList stands in for the browser API.
function installMatchMedia(initial: boolean) {
  const listeners = new Set<() => void>();
  const mql = {
    matches: initial,
    media: REDUCED_MOTION_QUERY,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  };
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => {
    expect(query).toBe(REDUCED_MOTION_QUERY);
    return mql;
  }) as unknown as typeof window.matchMedia;
  return {
    set(matches: boolean) {
      mql.matches = matches;
      listeners.forEach((l) => l());
    },
    listenerCount: () => listeners.size,
    restore: () => {
      window.matchMedia = original;
    },
  };
}

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});

function Probe() {
  return <span>{useReducedMotion() ? 'reduced' : 'full'}</span>;
}

describe('useReducedMotion (Req 18.21)', () => {
  it('reports reduced motion during server rendering', () => {
    expect(renderToString(<Probe />)).toContain('reduced');
  });

  it('follows the media query and its changes', () => {
    const media = installMatchMedia(false);
    restore = media.restore;
    const { result, unmount } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);
    act(() => media.set(true));
    expect(result.current).toBe(true);
    unmount();
    expect(media.listenerCount()).toBe(0);
  });

  it('defaults to reduced motion without matchMedia', () => {
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(true);
  });
});
