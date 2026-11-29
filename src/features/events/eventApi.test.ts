import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const browserCreateClientMock = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => browserCreateClientMock(),
}));

import { getEventRoom } from './eventApi';

function createFakeClient(options: { userId?: string | null; demoScope?: 'none' | 'showcase' } = {}) {
  const { userId = null, demoScope = 'showcase' } = options;
  let eventsSelectColumns = '';
  const queriedTables: string[] = [];

  const client = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: userId ? { id: userId } : null },
      }),
    },
    from: vi.fn((table: string) => {
      queriedTables.push(table);
      if (table === 'events') {
        return {
          select: (cols: string) => {
            eventsSelectColumns = cols;
            return {
              eq: () => ({
                single: async () => ({
                  data: {
                    id: 'ev-mars-1',
                    slug: 'demo-mars-recovery-2026',
                    title: 'Mars Sample Return Recovery Decision 2026',
                    category: 'Science and research',
                    starts_at: '2026-06-01T12:00:00Z',
                    ends_at: '2026-08-01T12:00:00Z',
                    prediction_cutoff_at: '2026-05-15T12:00:00Z',
                    outcome_summary: 'Mission architecture was restructured.',
                    parent_event_id: null,
                    demo_scope: demoScope,
                    snapshot_phase: demoScope === 'showcase' ? 'AFTER' : null,
                  },
                  error: null,
                }),
              }),
            };
          },
        };
      }
      if (table === 'event_follows') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { event_id: 'ev-mars-1' }, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({ data: { event_room_notice_ack_at: '2026-01-01T00:00:00Z' }, error: null }),
            }),
          }),
        };
      }
      if (table === 'event_posts' || table === 'event_records') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table query: ${table}`);
    }),
  };

  return {
    client: client as unknown as SupabaseClient,
    getEventsSelectColumns: () => eventsSelectColumns,
    queriedTables,
  };
}

describe('getEventRoom', () => {
  it('queries only existing events columns (without non-existent description) and uses injected server client', async () => {
    const { client, getEventsSelectColumns, queriedTables } = createFakeClient({ userId: null });

    const res = await getEventRoom('demo-mars-recovery-2026', client);

    expect(browserCreateClientMock).not.toHaveBeenCalled();
    expect(res.ok).toBe(true);
    expect(res.value?.event.slug).toBe('demo-mars-recovery-2026');
    expect(res.value?.event.phase).toBe('AFTER');
    expect(res.value?.event.predictions_frozen).toBe(true);

    const cols = getEventsSelectColumns()
      .split(',')
      .map((c) => c.trim());
    expect(cols).not.toContain('description');
    expect(cols).toEqual([
      'id',
      'slug',
      'title',
      'category',
      'starts_at',
      'ends_at',
      'prediction_cutoff_at',
      'outcome_summary',
      'parent_event_id',
      'demo_scope',
      'snapshot_phase',
    ]);
    // Anonymous visitor must not query authenticated-only tables
    expect(queriedTables).not.toContain('event_follows');
    expect(queriedTables).not.toContain('profiles');
  });

  it('resolves follow status and notice acknowledgement when a signed-in server client is provided', async () => {
    const { client, queriedTables } = createFakeClient({ userId: 'user-42' });

    const res = await getEventRoom('demo-mars-recovery-2026', client);

    expect(res.ok).toBe(true);
    expect(res.value?.event.is_following).toBe(true);
    expect(res.value?.userNoticeAck).toBe(true);
    expect(res.value?.currentUserId).toBe('user-42');
    expect(queriedTables).toContain('event_follows');
    expect(queriedTables).toContain('profiles');
  });
});
