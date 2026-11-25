// Client API wrapper for Timeline data fetching (Req 17.1, 17.4, 17.8).
import { createClient } from '@/lib/supabase/client';
import type { TimelineFilter, TimelineItem } from '@/domain/timeline/types';
import { toAppError, type AppError } from '@/lib/errors';

export type TimelineApiResult =
  | { ok: true; items: TimelineItem[] }
  | { ok: false; error: AppError };

export async function fetchTimelineItems(
  filter: TimelineFilter = 'All',
  cursor?: string,
  limit: number = 20,
): Promise<TimelineApiResult> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_timeline', {
      p_filter: filter,
      p_cursor: cursor ?? null,
      p_limit: limit,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const items = (data as unknown as TimelineItem[]) || [];
    return { ok: true, items };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
