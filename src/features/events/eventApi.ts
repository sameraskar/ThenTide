// src/features/events/eventApi.ts
// Client API operations for Event Rooms (Task 19.7)
// Requirements: 9.1-9.19, 10.1-10.12, 26.1-26.16

import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { toAppError, type AppError } from '@/lib/errors';
import type { EventCategory, EventPhase, EventRecordKind, PredictionSubkind } from '@/domain/events/types';

export interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: AppError;
}

export interface EventData {
  id: string;
  slug: string;
  title: string;
  category: EventCategory;
  starts_at: string;
  ends_at: string;
  prediction_cutoff_at: string;
  phase: EventPhase;
  predictions_frozen: boolean;
  is_following: boolean;
  outcome_summary?: string | null;
  parent_event_id?: string | null;
}

export interface EventPostData {
  id: string;
  event_id: string;
  author_id: string;
  author_handle?: string;
  author_name?: string;
  parent_post_id?: string | null;
  body: string;
  created_at: string;
  edited_at?: string | null;
  is_own?: boolean;
}

export interface EventRecordData {
  id: string;
  event_id: string;
  author_id: string;
  author_handle?: string;
  author_name?: string;
  kind: EventRecordKind;
  prediction_subkind?: PredictionSubkind | null;
  body: string;
  saved_from_post_id?: string | null;
  created_at: string;
  edited_at?: string | null;
  is_own?: boolean;
}

export interface EventRoomData {
  event: EventData;
  posts: EventPostData[];
  records: EventRecordData[];
  userPrediction?: EventRecordData | null;
  userNoticeAck: boolean;
  currentUserId?: string | null;
}

/**
 * Loads the complete data required to display an Event Room.
 * Accepts an optional Supabase client so Server Components pass the request-bound server client.
 */
export async function getEventRoom(slug: string, client?: SupabaseClient): Promise<ApiResult<EventRoomData>> {
  try {
    const supabase = client ?? createClient();
    const { data: { user } } = await supabase.auth.getUser();

    // 1. Fetch Event row with explicit column selection (Priority B)
    const { data: eventRow, error: eventErr } = await supabase
      .from('events')
      .select('id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, outcome_summary, parent_event_id, demo_scope, snapshot_phase')
      .eq('slug', slug)
      .single();

    if (eventErr || !eventRow) {
      return { ok: false, error: toAppError(eventErr ?? new Error('Event not found')) };
    }

    // 2. Derive phase and cutoff status
    const now = new Date();
    const startsAt = new Date(eventRow.starts_at);
    const endsAt = new Date(eventRow.ends_at);
    const cutoffAt = new Date(eventRow.prediction_cutoff_at);

    let phase: EventPhase = 'BEFORE';
    if (eventRow.demo_scope === 'showcase' && eventRow.snapshot_phase) {
      phase = eventRow.snapshot_phase;
    } else if (now < startsAt) {
      phase = 'BEFORE';
    } else if (now <= endsAt) {
      phase = 'DURING';
    } else {
      phase = 'AFTER';
    }

    const predictionsFrozen =
      eventRow.demo_scope === 'showcase' && eventRow.snapshot_phase
        ? eventRow.snapshot_phase === 'DURING' || eventRow.snapshot_phase === 'AFTER'
        : now >= cutoffAt;

    // 3. The caller's own follow state only (Req 26.9: no count is read or displayed). event_follows is readable by authenticated only (own rows, 0020): anonymous visitors skip the query.
    let isFollowing = false;
    let userNoticeAck = false;

    if (user) {
      const { data: followRow } = await supabase
        .from('event_follows')
        .select('event_id')
        .eq('event_id', eventRow.id)
        .eq('user_id', user.id)
        .maybeSingle();

      isFollowing = !!followRow;

      // 4. Check whether this user has acknowledged the Event Room notice (Req 26.15)
      const { data: profileRow } = await supabase
        .from('profiles')
        .select('event_room_notice_ack_at')
        .eq('id', user.id)
        .single();

      userNoticeAck = !!profileRow?.event_room_notice_ack_at;
    }

    // 5. Fetch visible posts
    const { data: postsData } = await supabase
      .from('event_posts')
      .select('id, event_id, author_id, parent_post_id, body, created_at, edited_at')
      .eq('event_id', eventRow.id)
      .eq('moderation_state', 'visible')
      .order('created_at', { ascending: false });

    // 6. Fetch visible records
    const { data: recordsData } = await supabase
      .from('event_records')
      .select('id, event_id, author_id, kind, prediction_subkind, body, saved_from_post_id, created_at, edited_at')
      .eq('event_id', eventRow.id)
      .eq('moderation_state', 'visible')
      .order('created_at', { ascending: false });

    // 7. Resolve authors (KH-12 / public_profiles: id, handle, display_name)
    const authorIds = Array.from(
      new Set([
        ...(postsData || []).map((p) => p.author_id),
        ...(recordsData || []).map((r) => r.author_id),
      ])
    );

    const authors = new Map<string, { handle: string; display_name: string }>();
    if (authorIds.length > 0) {
      const { data: authorRows } = await supabase.from('public_profiles').select('id, handle, display_name').in('id', authorIds);
      (authorRows || []).forEach((a) => {
        authors.set(a.id, { handle: a.handle, display_name: a.display_name });
      });
    }

    const posts: EventPostData[] = (postsData || []).map((p) => ({
      id: p.id,
      event_id: p.event_id,
      author_id: p.author_id,
      author_handle: authors.get(p.author_id)?.handle,
      author_name: authors.get(p.author_id)?.display_name,
      parent_post_id: p.parent_post_id,
      body: p.body,
      created_at: p.created_at,
      edited_at: p.edited_at,
      is_own: user ? p.author_id === user.id : false,
    }));

    const records: EventRecordData[] = (recordsData || []).map((r) => ({
      id: r.id,
      event_id: r.event_id,
      author_id: r.author_id,
      author_handle: authors.get(r.author_id)?.handle,
      author_name: authors.get(r.author_id)?.display_name,
      kind: r.kind,
      prediction_subkind: r.prediction_subkind,
      body: r.body,
      saved_from_post_id: r.saved_from_post_id,
      created_at: r.created_at,
      edited_at: r.edited_at,
      is_own: user ? r.author_id === user.id : false,
    }));

    // Find caller's original prediction for After phase (Req 9.18)
    const userPrediction = user
      ? records.find((r) => r.is_own && r.kind === 'prediction') ?? null
      : null;

    const event: EventData = {
      id: eventRow.id,
      slug: eventRow.slug,
      title: eventRow.title,
      category: eventRow.category,
      starts_at: eventRow.starts_at,
      ends_at: eventRow.ends_at,
      prediction_cutoff_at: eventRow.prediction_cutoff_at,
      phase,
      predictions_frozen: predictionsFrozen,
      is_following: isFollowing,
      outcome_summary: eventRow.outcome_summary,
      parent_event_id: eventRow.parent_event_id,
    };

    return {
      ok: true,
      value: {
        event,
        posts,
        records,
        userPrediction,
        userNoticeAck,
        currentUserId: user?.id ?? null,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function addEventRecord(
  eventId: string,
  kind: EventRecordKind,
  subkind: PredictionSubkind | undefined,
  text: string
): Promise<ApiResult<string>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('add_event_record', {
      p_event_id: eventId,
      p_kind: kind,
      p_subkind: subkind ?? null,
      p_text: text,
      p_source: null,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: data as string };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function editPrediction(recordId: string, text: string): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('edit_prediction', {
      p_record_id: recordId,
      p_text: text,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function deletePrediction(recordId: string): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('delete_prediction', {
      p_record_id: recordId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function addEventPost(
  eventId: string,
  parentPostId: string | null,
  text: string
): Promise<ApiResult<string>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('add_event_post', {
      p_event_id: eventId,
      p_parent_post_id: parentPostId ?? null,
      p_text: text,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: data as string };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function editEventPost(postId: string, text: string): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('edit_event_post', {
      p_post_id: postId,
      p_text: text,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function deleteEventPost(postId: string): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('delete_event_post', {
      p_post_id: postId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function savePostToRecord(postId: string): Promise<ApiResult<string>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('save_post_to_event_record', {
      p_post_id: postId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: data as string };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function followEvent(eventId: string): Promise<ApiResult<boolean>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('follow_event', {
      p_event_id: eventId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: !!data };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function unfollowEvent(eventId: string): Promise<ApiResult<boolean>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('unfollow_event', {
      p_event_id: eventId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: !!data };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function acknowledgeEventRoomNotice(): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    // KH-16: no direct profiles write. The SECURITY DEFINER RPC acts on the caller's own row and is idempotent (0007).
    const { error } = await supabase.rpc('acknowledge_event_room_notice');

    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
