// src/features/notifications/useNotificationsRealtime.ts
// Realtime subscription hook with 10-second timeout and window-focus fallback (Task 21.3)
// Requirements: 16.13, 16.14, 16.15. Design lines 1040, 1043.

import { useEffect, useState, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { RealtimeChannel } from '@supabase/supabase-js';

let nextChannelInstance = 0;

export interface UseNotificationsRealtimeOptions {
  userId?: string | null;
  onNotificationChange?: () => void;
}

export function useNotificationsRealtime({
  userId,
  onNotificationChange,
}: UseNotificationsRealtimeOptions) {
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);
  const isSubscribedRef = useRef(false);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const callbackRef = useRef(onNotificationChange);
  callbackRef.current = onNotificationChange;

  const triggerChange = useCallback(() => {
    callbackRef.current?.();
  }, []);

  useEffect(() => {
    if (!userId) {
      isSubscribedRef.current = false;
      setIsSubscribed(false);
      setIsFallbackMode(false);
      return;
    }

    let supabase: ReturnType<typeof createClient>;
    try {
      supabase = createClient();
    } catch {
      isSubscribedRef.current = false;
      setIsSubscribed(false);
      setIsFallbackMode(true);
      return;
    }

    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    isSubscribedRef.current = false;

    // 1. Setup per-hook channel notifications:<uid>:<instance> (design line 1040)
    // Unique topic per hook instance prevents NotificationBadge and NotificationsList from colliding on
    // the singleton browser client's channel registry and throwing "cannot add 'postgres_changes' callbacks after 'subscribe()'".
    nextChannelInstance += 1;
    const channelName = `notifications:${userId}:${nextChannelInstance}`;
    const channel = supabase.channel(channelName);
    channelRef.current = channel;

    channel
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${userId}`,
        },
        () => {
          if (cancelled) return;
          // Trigger instant refresh on insert / update
          triggerChange();
        }
      )
      .subscribe((status) => {
        if (cancelled) return;
        if (status === 'SUBSCRIBED') {
          isSubscribedRef.current = true;
          setIsSubscribed(true);
          setIsFallbackMode(false);
          if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          isSubscribedRef.current = false;
          setIsSubscribed(false);
          setIsFallbackMode(true);
        }
      });

    // 2. 10-second subscription timeout fallback (Req 16.14, design line 1043)
    timeoutId = setTimeout(() => {
      if (!cancelled && !isSubscribedRef.current) {
        setIsFallbackMode(true);
      }
    }, 10_000);

    return () => {
      cancelled = true;
      isSubscribedRef.current = false;
      if (timeoutId) clearTimeout(timeoutId);
      if (typeof supabase.removeChannel === 'function') {
        void supabase.removeChannel(channel).catch(() => {});
      } else {
        void channel.unsubscribe();
      }
      channelRef.current = null;
    };
  }, [userId, triggerChange]);

  // 3. Fallback handlers on window focus and view open when Realtime is unavailable (Req 16.14)
  useEffect(() => {
    if (!isFallbackMode || !userId) return;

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
  }, [isFallbackMode, userId, triggerChange]);

  return {
    isSubscribed,
    isFallbackMode,
  };
}
