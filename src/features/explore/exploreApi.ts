// src/features/explore/exploreApi.ts
// Client API operations for Explore and Archive Pulse (Task 19.4, 19.8)
// Requirements: 8.15, 8.16, 8.17, 8.18, 8.19, 15.1, 15.4, 15.5, 15.9, 15.11

import { createClient } from '@/lib/supabase/client';
import { toAppError, type AppError } from '@/lib/errors';
import type { EventPhase } from '@/domain/events/types';

export interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: AppError;
}

export interface ExploreEventItem {
  id: string;
  slug: string;
  title: string;
  /** Database event enum value, formatted for display by the shared category-label helper. */
  category: string;
  starts_at: string;
  ends_at: string;
  prediction_cutoff_at: string;
  phase: EventPhase;
  predictions_frozen: boolean;
  is_following: boolean;
  parent_event_id?: string | null;
  outcome_summary?: string | null;
  demo_scope: string;
}

/**
 * Fetches canonical events for Explore, with optional category filter and keyset pagination.
 * Allowed for anonymous visitors and authenticated users (Req 8.15, 8.18).
 */
export async function listExploreEvents(
  category?: string,
  cursor?: string,
  limit?: number
): Promise<ApiResult<ExploreEventItem[]>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('list_explore_events', {
      p_category: category ?? null,
      p_cursor: cursor ?? null,
      p_limit: limit ?? 20,
    });

    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: (data as ExploreEventItem[]) ?? [] };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Fetches a single section of the Archive Pulse for Home (Req 15.1, 15.9).
 */
export async function getArchivePulseSection(
  section: 'filling_capsules' | 'upcoming_openings' | 'group_activity' | 'followed_events' | 'recent_public_capsules',
  cursor?: string,
  limit?: number
): Promise<ApiResult<any[]>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_archive_pulse_section', {
      p_section: section,
      p_cursor: cursor ?? null,
      p_limit: limit ?? 20,
    });

    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: (data as any[]) ?? [] };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
