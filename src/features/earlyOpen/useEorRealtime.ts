// src/features/earlyOpen/useEorRealtime.ts
// Realtime subscription hook for early-open request and voting updates (Task 21.3)
// Requirements: 16.13, 16.14, 27.19. Design line 1041.

import { useEffect, useState, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { RealtimeChannel } from '@supabase/supabase-js';

export interface UseEorRealtimeOptions {
  capsuleId?: string | null;
  onEorChange?: () => void;
}

export function useEorRealtime({ capsuleId, onEorChange }: UseEorRealtimeOptions) {
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const callbackRef = useRef(onEorChange);
  callbackRef.current = onEorChange;

  const triggerChange = useCallback(() => {
    callbackRef.current?.();
  }, []);

  useEffect(() => {
    if (!capsuleId) {
      setIsSubscribed(false);
      setIsFallbackMode(false);
      return;
    }

    const supabase = createClient();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    // Channel eor:<capsule_id> (design line 1041)
    const channelName = `eor:${capsuleId}`;
    const channel = supabase.channel(channelName);
    channelRef.current = channel;

    channel
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'early_open_requests',
          filter: `capsule_id=eq.${capsuleId}`,
        },
        () => {
          triggerChange();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'early_open_votes',
          filter: `capsule_id=eq.${capsuleId}`,
        },
        () => {
          triggerChange();
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setIsSubscribed(true);
          setIsFallbackMode(false);
          if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setIsSubscribed(false);
          setIsFallbackMode(true);
        }
      });

    // 10-second timeout fallback
    timeoutId = setTimeout(() => {
      if (!isSubscribed) {
        setIsFallbackMode(true);
      }
    }, 10_000);

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      channel.unsubscribe();
      channelRef.current = null;
    };
  }, [capsuleId, triggerChange]);

  // Fallback handlers on window focus and visibility change
  useEffect(() => {
    if (!isFallbackMode || !capsuleId) return;

    let lastTrigger = 0;
    const throttledTrigger = () => {
      const now = Date.now();
      if (now - lastTrigger > 1000) {
        lastTrigger = now;
        triggerChange();
      }
    };

    const handleFocus = () => {
      throttledTrigger();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        throttledTrigger();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isFallbackMode, capsuleId, triggerChange]);

  return {
    isSubscribed,
    isFallbackMode,
  };
}
