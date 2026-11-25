// src/features/notifications/notificationsApi.ts
// Client API operations for notifications, read states, and unread counts (Task 21.2)
// Requirements: 16.6, 16.8, 16.9, 16.10, 16.11, 16.12, 27.28

import { createClient } from '@/lib/supabase/client';
import { toAppError, type AppError } from '@/lib/errors';
import type { NotificationItem, MarkReadResult } from '@/domain/notifications/types';

export interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: AppError;
}

export interface NotificationsPageResult {
  items: NotificationItem[];
  nextCursor?: string | null;
  hasMore: boolean;
}

/**
 * Lists the authenticated user's notifications in pages of 20, ordered by created_at descending (Req 16.8).
 */
export async function listNotifications(
  cursor?: string,
  limit: number = 20
): Promise<ApiResult<NotificationsPageResult>> {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { ok: false, error: toAppError(new Error('User not authenticated')) };
    }

    let query = supabase
      .from('notifications')
      .select('id, recipient_id, type, payload, idempotency_key, dedupe_scope, read_at, created_at')
      .eq('recipient_id', user.id)
      .order('created_at', { ascending: false })
      .limit(limit + 1);

    if (cursor) {
      query = query.lt('created_at', cursor);
    }

    const { data, error } = await query;
    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const rows = (data || []) as NotificationItem[];
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1]!.created_at : null;

    return {
      ok: true,
      value: {
        items,
        nextCursor,
        hasMore,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Marks a notification as read and evaluates whether the related item is accessible at Server_Time (Req 16.9, 16.10).
 */
export async function markNotificationRead(
  notificationId: string
): Promise<ApiResult<MarkReadResult>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('mark_notification_read', {
      p_notification_id: notificationId,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return { ok: true, value: data as MarkReadResult };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Fetches the count of unread notifications for the authenticated user (Req 16.12).
 */
export async function countUnreadNotifications(): Promise<ApiResult<number>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('count_unread_notifications');

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return { ok: true, value: Number(data) || 0 };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
