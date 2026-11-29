import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
}));

// Simulate Supabase RealtimeChannel registry behavior:
// Calling supabase.channel(name) twice for the same topic returns the same channel instance,
// and calling .on('postgres_changes', ...) after .subscribe() throws the exact realtime-js error.
const channelRegistry = new Map<string, {
  topic: string;
  subscribed: boolean;
  callbacks: Array<() => void>;
  on: (event: string, filter: unknown, cb: () => void) => unknown;
  subscribe: (statusCb?: (status: string) => void) => unknown;
  unsubscribe: () => Promise<'ok'>;
}>();

const removeChannelMock = vi.fn(async (ch: { topic: string }) => {
  const shortTopic = ch.topic.replace(/^realtime:/, '');
  channelRegistry.delete(shortTopic);
  return 'ok';
});

const supabaseMock = {
  auth: {
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-123' } } }),
  },
  channel: vi.fn((name: string) => {
    const existing = channelRegistry.get(name);
    if (existing) return existing;

    const ch = {
      topic: `realtime:${name}`,
      subscribed: false,
      callbacks: [] as Array<() => void>,
      on(_event: string, _filter: unknown, cb: () => void) {
        if (ch.subscribed) {
          throw new Error(
            `cannot add 'postgres_changes' callbacks for ${ch.topic} after 'subscribe()'`,
          );
        }
        ch.callbacks.push(cb);
        return ch;
      },
      subscribe(statusCb?: (status: string) => void) {
        ch.subscribed = true;
        statusCb?.('SUBSCRIBED');
        return ch;
      },
      unsubscribe: vi.fn(async () => 'ok' as const),
    };
    channelRegistry.set(name, ch);
    return ch;
  }),
  removeChannel: removeChannelMock,
};

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => supabaseMock,
}));

const countUnreadMock = vi.fn();
const listNotificationsMock = vi.fn();

vi.mock('./notificationsApi', () => ({
  countUnreadNotifications: (...args: unknown[]) => countUnreadMock(...args),
  listNotifications: (...args: unknown[]) => listNotificationsMock(...args),
  markNotificationRead: vi.fn(),
}));

import { NotificationBadge } from './NotificationBadge';
import { NotificationsList } from './NotificationsList';

describe('Notifications realtime multi-mount behavior', () => {
  beforeEach(() => {
    channelRegistry.clear();
    vi.clearAllMocks();
    countUnreadMock.mockResolvedValue({ ok: true, value: 2 });
    listNotificationsMock.mockResolvedValue({
      ok: true,
      value: { items: [], nextCursor: null, hasMore: false },
    });
  });

  it('removes old channels and safely creates fresh subscriptions after remounting', async () => {
    const firstMount = render(
      <>
        <NotificationBadge />
        <NotificationsList userId="user-123" />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('unread-notifications-badge')).toHaveTextContent('2');
      expect(screen.getByText('No Notifications')).toBeInTheDocument();
      expect(supabaseMock.channel).toHaveBeenCalledTimes(2);
      expect(channelRegistry.size).toBe(2);
    });

    const firstTopics = supabaseMock.channel.mock.calls.map((c) => c[0]);
    const oldChannels = Array.from(channelRegistry.values());
    expect(firstTopics).toHaveLength(2);
    expect(new Set(firstTopics).size).toBe(2);
    expect(oldChannels).toHaveLength(2);
    for (const topic of firstTopics) {
      expect(topic).toMatch(/^notifications:user-123:\d+$/);
    }

    // Both live channels independently invalidate their consumer.
    await act(async () => {
      for (const channel of oldChannels) {
        for (const callback of channel.callbacks) callback();
      }
    });
    await waitFor(() => {
      expect(countUnreadMock).toHaveBeenCalledTimes(2);
      expect(listNotificationsMock).toHaveBeenCalledTimes(2);
    });

    firstMount.unmount();

    // removeChannel mutates the same registry that channel() consults, modeling real client removal.
    expect(removeChannelMock).toHaveBeenCalledTimes(2);
    expect(removeChannelMock.mock.calls.map(([channel]) => channel)).toEqual(
      expect.arrayContaining(oldChannels),
    );
    expect(channelRegistry.size).toBe(0);
    for (const topic of firstTopics) {
      expect(channelRegistry.has(topic)).toBe(false);
    }

    // A stale event retained by the old channel must not refresh an unmounted component.
    await act(async () => {
      for (const channel of oldChannels) {
        for (const callback of channel.callbacks) callback();
      }
    });
    expect(countUnreadMock).toHaveBeenCalledTimes(2);
    expect(listNotificationsMock).toHaveBeenCalledTimes(2);

    // If cleanup failed, this render would reuse a subscribed channel and .on() would throw.
    const secondMount = render(
      <>
        <NotificationBadge />
        <NotificationsList userId="user-123" />
      </>,
    );

    await waitFor(() => {
      expect(countUnreadMock).toHaveBeenCalledTimes(3);
      expect(listNotificationsMock).toHaveBeenCalledTimes(3);
      expect(supabaseMock.channel).toHaveBeenCalledTimes(4);
      expect(channelRegistry.size).toBe(2);
    });

    const allTopics = supabaseMock.channel.mock.calls.map((c) => c[0]);
    const freshTopics = allTopics.slice(firstTopics.length);
    const freshChannels = Array.from(channelRegistry.values());
    expect(allTopics).toHaveLength(4);
    expect(freshTopics).toHaveLength(2);
    expect(new Set(freshTopics).size).toBe(2);
    expect(freshTopics.some((topic) => firstTopics.includes(topic))).toBe(false);
    expect(freshChannels).toHaveLength(2);

    await act(async () => {
      for (const channel of freshChannels) {
        for (const callback of channel.callbacks) callback();
      }
    });
    await waitFor(() => {
      expect(countUnreadMock).toHaveBeenCalledTimes(4);
      expect(listNotificationsMock).toHaveBeenCalledTimes(4);
    });

    secondMount.unmount();
  });
});
