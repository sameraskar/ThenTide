'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Heading, Text } from '@/components/ui/Text';
import { formatLocal } from '@/domain/dates/formatting';
import type { NotificationItem, NotificationType } from '@/domain/notifications/types';
import {
  listNotifications,
  markNotificationRead,
} from './notificationsApi';
import { useNotificationsRealtime } from './useNotificationsRealtime';

interface NotificationsListProps {
  userId: string;
}

function getNotificationTitle(type: NotificationType, payload: Record<string, any>): string {
  switch (type) {
    case 'capsule_invitation':
      return `Invitation to join ${payload.capsule_title || 'a group capsule'}`;
    case 'contract_acceptance':
      return `${payload.handle || 'A member'} accepted the contract for ${payload.capsule_title || 'the capsule'}`;
    case 'contract_decline':
      return `${payload.handle || 'An invitee'} declined the invitation to ${payload.capsule_title || 'the capsule'}`;
    case 'contract_version_proposed':
      return `New contract terms proposed for ${payload.capsule_title || 'a capsule'}`;
    case 'group_contributions':
      return `New contributions added to ${payload.capsule_title || 'your group capsule'}`;
    case 'early_open_request':
      return `Early-opening requested for ${payload.capsule_title || 'a capsule'}`;
    case 'early_open_outcome':
      return `Early-opening outcome for ${payload.capsule_title || 'capsule'}: ${payload.outcome || 'concluded'}`;
    case 'capsule_sealed':
      return `Capsule sealed: ${payload.capsule_title || 'Capsule'}`;
    case 'capsule_cancelled':
      return `Capsule cancelled: ${payload.capsule_title || 'Capsule'}`;
    case 'capsule_opened':
      return `Capsule unlocked & opened: ${payload.capsule_title || 'Capsule'}`;
    case 'event_activity':
      return `New activity in ${payload.event_title || 'followed event'}`;
    case 'then_now_reflection':
      return `New reflection in ${payload.capsule_title || 'group capsule'}`;
    case 'content_check_notice':
      return `Content check notice`;
    default:
      return 'Notification';
  }
}

export function NotificationsList({ userId }: NotificationsListProps) {
  const router = useRouter();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ id: string; text: string; isError?: boolean } | null>(null);

  const fetchInitial = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await listNotifications(undefined, 20);
    if (!res.ok || !res.value) {
      setError(res.error?.message ?? 'Failed to load notifications.');
    } else {
      setItems(res.value.items);
      setNextCursor(res.value.nextCursor ?? null);
      setHasMore(res.value.hasMore);
    }
    setLoading(false);
  }, []);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    const res = await listNotifications(nextCursor, 20);
    if (res.ok && res.value) {
      setItems((prev) => [...prev, ...res.value!.items]);
      setNextCursor(res.value.nextCursor ?? null);
      setHasMore(res.value.hasMore);
    }
    setLoadingMore(false);
  };

  useEffect(() => {
    fetchInitial();
  }, [fetchInitial]);

  // Realtime subscription with fallback (Req 16.13, 16.14)
  useNotificationsRealtime({
    userId,
    onNotificationChange: fetchInitial,
  });

  const handleNotificationClick = async (notif: NotificationItem) => {
    setActionMessage(null);

    // Call markNotificationRead (Req 16.9)
    const res = await markNotificationRead(notif.id);

    if (!res.ok) {
      // Req 16.11: If setting read_at fails, leave displayed as unread and display error
      setActionMessage({
        id: notif.id,
        text: 'Failed to update notification read status. Please try again.',
        isError: true,
      });
      return;
    }

    // Update read state locally
    setItems((prev) =>
      prev.map((item) => (item.id === notif.id ? { ...item, read_at: new Date().toISOString() } : item))
    );

    const markResult = res.value;
    if (markResult && markResult.accessible) {
      // Navigate to target
      if (markResult.related_type === 'capsule' && markResult.related_id) {
        router.push(`/capsules/${markResult.related_id}`);
      } else if (markResult.related_type === 'event' && notif.payload.event_slug) {
        router.push(`/events/${notif.payload.event_slug}`);
      } else if (markResult.related_type === 'invitation' && markResult.related_id) {
        router.push(`/invitations/${markResult.related_id}`);
      } else if (markResult.related_type === 'early_open_request' && notif.payload.capsule_id) {
        router.push(`/capsules/${notif.payload.capsule_id}`);
      }
    } else {
      // Req 16.10: Keep marked as read and show message indicating item is unavailable
      setActionMessage({
        id: notif.id,
        text: 'This item is no longer available.',
        isError: false,
      });
    }
  };

  if (loading) {
    return (
      <Card padding="md" className="text-center py-10">
        <Text tone="muted">Loading notifications...</Text>
      </Card>
    );
  }

  if (error) {
    return (
      <Card padding="md" className="border-danger py-6 text-center space-y-3">
        <Text className="text-danger">{error}</Text>
        <div>
          <Button variant="secondary" onClick={fetchInitial}>
            Retry
          </Button>
        </div>
      </Card>
    );
  }

  if (items.length === 0) {
    return (
      <Card padding="md" className="text-center py-12 space-y-2 bg-surface-alt">
        <Heading as="h3">No Notifications</Heading>
        <Text tone="muted" className="text-sm">
          You are completely up to date. Activity on your capsules and followed events will appear here.
        </Text>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        {items.map((item) => {
          const isUnread = !item.read_at;
          const title = getNotificationTitle(item.type, item.payload);
          const feedback = actionMessage?.id === item.id ? actionMessage : null;

          return (
            <Card
              key={item.id}
              padding="md"
              onClick={() => handleNotificationClick(item)}
              className={`cursor-pointer transition-colors space-y-2 ${
                isUnread
                  ? 'border-accent bg-surface shadow-sm'
                  : 'bg-surface-alt border-border opacity-85'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  {isUnread && (
                    <span className="w-2 h-2 rounded-full bg-accent inline-block" title="Unread" />
                  )}
                  <Badge tone={isUnread ? 'accent' : 'neutral'}>
                    {item.type.replace(/_/g, ' ')}
                  </Badge>
                </div>
                <span className="text-text-muted">
                  {formatLocal(new Date(item.created_at))}
                </span>
              </div>

              <div className="space-y-1">
                <Heading as="h3" className="text-sm font-semibold text-text">
                  {title}
                </Heading>
              </div>

              {feedback && (
                <div
                  className={`text-xs p-2 rounded ${
                    feedback.isError ? 'bg-danger/10 text-danger' : 'bg-warning/10 text-warning'
                  }`}
                >
                  {feedback.text}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {hasMore && (
        <div className="text-center pt-4">
          <Button
            variant="secondary"
            onClick={handleLoadMore}
            disabled={loadingMore}
          >
            {loadingMore ? 'Loading more...' : 'Load More Notifications'}
          </Button>
        </div>
      )}
    </div>
  );
}
