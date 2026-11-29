// Home and Archive Pulse client API (Req 15.1, 15.4, 15.5, 15.8, 15.9).
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { toAppError } from '@/lib/errors';
import type { ApiResult } from '@/features/capsules/capsuleApi';
import type { ArchivePulseSectionKey } from './types';

function encodeCursor(payload: string): string {
  if (typeof btoa === 'function') {
    return btoa(payload);
  }
  return Buffer.from(payload, 'utf8').toString('base64');
}

/**
 * Fetches an Archive Pulse section via get_archive_pulse_section RPC.
 * Paginates keyset cursor at 20 items per page (Req 15.6).
 * Accepts an optional Supabase client so Server Components pass the request-bound server client.
 */
export async function getArchivePulseSection<T>(
  section: ArchivePulseSectionKey,
  cursor: string | null = null,
  limit: number = 20,
  client?: SupabaseClient,
): Promise<ApiResult<{ items: T[]; nextCursor: string | null }>> {
  try {
    const supabase = client ?? createClient();
    const { data, error } = await supabase.rpc('get_archive_pulse_section', {
      p_section: section,
      p_cursor: cursor ?? undefined,
      p_limit: limit,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const items = (data ?? []) as T[];
    let nextCursor: string | null = null;
    if (items.length >= limit && items.length > 0) {
      const last = items[items.length - 1] as Record<string, unknown>;
      // Encode standard keyset cursor: { time, id }
      const timeVal = last.starts_at ?? last.opens_at ?? last.created_at;
      const idVal = last.id;
      if (typeof timeVal === 'string' && typeof idVal === 'string') {
        const payload = JSON.stringify({ time: timeVal, id: idVal });
        nextCursor = encodeCursor(payload);
      }
    }

    return {
      ok: true,
      value: {
        items,
        nextCursor,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
