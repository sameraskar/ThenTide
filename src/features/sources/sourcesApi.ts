// src/features/sources/sourcesApi.ts
// Client API operations for Source Cards and metadata retrieval (Task 23.8)
// Requirements: 11.1-11.14, 11.24, 27.24

import { createClient } from '@/lib/supabase/client';
import { toAppError, type AppError } from '@/lib/errors';
import type { SourceCardItem, SaveSourceCardInput, ManualMetadataInput } from '@/domain/sources/types';

export interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: AppError;
}

/**
 * Saves a new Source Card linked to an Event (Req 8.7, 11.2, 11.4).
 */
export async function saveEventSourceCard(
  input: SaveSourceCardInput
): Promise<ApiResult<{ sourceCardId: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('save_event_source_card', {
      p_event_id: input.eventId,
      p_url: input.url,
      p_commentary: input.commentary || '',
      p_record_id: input.recordId || null,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const sourceCardId = (data as any)?.source_card_id;
    return { ok: true, value: { sourceCardId } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Sets manual metadata when automatic metadata retrieval is unavailable (Req 11.3, 11.14).
 */
export async function setSourceManualMetadata(
  input: ManualMetadataInput
): Promise<ApiResult<{ sourceCardId: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('set_source_manual_metadata', {
      p_source_card_id: input.sourceCardId,
      p_title: input.title,
      p_publisher: input.publisher || null,
      p_published_on: input.publishedOn || null,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const sourceCardId = (data as any)?.source_card_id;
    return { ok: true, value: { sourceCardId } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Invokes the fetch-source-metadata Edge Function (Req 11.1, 11.7, 11.25).
 * While EXTERNAL_FETCH_ENABLED=false, gracefully returns { status: 'metadata_unavailable', manualEntry: true }.
 */
export async function fetchSourceMetadata(
  sourceCardId: string
): Promise<ApiResult<{ status: string; manualEntry?: boolean; title?: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.functions.invoke('fetch-source-metadata', {
      body: { source_card_id: sourceCardId },
    });

    if (error) {
      return {
        ok: true,
        value: { status: 'metadata_unavailable', manualEntry: true },
      };
    }

    return { ok: true, value: data };
  } catch {
    return {
      ok: true,
      value: { status: 'metadata_unavailable', manualEntry: true },
    };
  }
}

/**
 * Lists Source Cards for an Event Room, checking domain policies for thumbnail display (Req 11.8, 11.9, 27.24).
 */
export async function listEventSourceCards(
  eventId: string
): Promise<ApiResult<SourceCardItem[]>> {
  try {
    const supabase = createClient();
    const { data: cards, error: cardsError } = await supabase
      .from('source_cards')
      .select('id, author_id, event_id, event_record_id, event_post_id, contribution_id, url, url_host, title, publisher, published_at, description, thumbnail_url, commentary, metadata_status, ai_status, saved_at')
      .eq('event_id', eventId)
      .is('contribution_id', null)
      .order('saved_at', { ascending: false });

    if (cardsError) {
      return { ok: false, error: toAppError(cardsError) };
    }

    if (!cards || cards.length === 0) {
      return { ok: true, value: [] };
    }

    // Fetch domain policies for thumbnails (Req 11.8, 11.9)
    const hosts = Array.from(new Set(cards.map((c) => c.url_host)));
    const { data: policies } = await supabase
      .from('source_domain_policies')
      .select('domain, thumbnail_display_permitted')
      .in('domain', hosts);

    const permittedMap = new Map<string, boolean>();
    (policies || []).forEach((p: any) => {
      permittedMap.set(p.domain, Boolean(p.thumbnail_display_permitted));
    });

    const items: SourceCardItem[] = cards.map((c: any) => ({
      id: c.id,
      author_id: c.author_id,
      event_id: c.event_id,
      event_record_id: c.event_record_id,
      event_post_id: c.event_post_id,
      contribution_id: c.contribution_id,
      url: c.url,
      url_host: c.url_host,
      title: c.title,
      publisher: c.publisher,
      published_at: c.published_at,
      description: c.description,
      thumbnail_url: c.thumbnail_url,
      commentary: c.commentary,
      metadata_status: c.metadata_status,
      ai_status: c.ai_status,
      saved_at: c.saved_at,
      thumbnail_display_permitted: permittedMap.get(c.url_host) ?? false,
    }));

    return { ok: true, value: items };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
