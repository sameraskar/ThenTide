'use client';

import { useEffect, useState, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { formatUnreadBadge } from '@/domain/notifications/formatUnreadBadge';
import { countUnreadNotifications } from './notificationsApi';
import { useNotificationsRealtime } from './useNotificationsRealtime';

export function NotificationBadge() {
  const [count, setCount] = useState<number>(0);
  const [userId, setUserId] = useState<string | null>(null);

  const refreshCount = useCallback(async () => {
    const res = await countUnreadNotifications();
    if (res.ok && typeof res.value === 'number') {
      setCount(res.value);
    }
  }, []);

  useEffect(() => {
    let active = true;
    try {
      const supabase = createClient();
      supabase.auth
        .getUser()
        .then(({ data }) => {
          if (!active) return;
          if (data?.user?.id) {
            setUserId(data.user.id);
            refreshCount();
          }
        })
        .catch(() => {});
    } catch {
      // Configuration error or unconfigured client in testing / SSR
    }

    return () => {
      active = false;
    };
  }, [refreshCount]);

  useNotificationsRealtime({
    userId: userId ?? '',
    onNotificationChange: refreshCount,
  });

  const formatted = formatUnreadBadge(count);
  if (!formatted) return null;

  return (
    <span
      data-testid="unread-notifications-badge"
      aria-label={`${formatted} unread notifications`}
      className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-text px-1 font-sans text-[10px] font-bold leading-none text-bg"
    >
      {formatted}
    </span>
  );
}
