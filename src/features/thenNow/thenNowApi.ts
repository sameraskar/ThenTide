// src/features/thenNow/thenNowApi.ts
// Client API for Then-vs-Now Presentation and Reflections (Task 25.10; Requirements 13.1-13.13)

import { createClient } from '@/lib/supabase/client';
import { toAppError, type AppError } from '@/lib/errors';

export interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: AppError;
}

export interface ReflectionItem {
  id: string;
  author_id: string;
  author_handle?: string;
  author_name?: string;
  body: string;
  content: string;
  created_at: string;
}

export interface PresentationData {
  contribution_id: string;
  capsule_id: string;
  then: {
    id: string;
    type: string;
    text_content?: string;
    source_url?: string;
    media_asset_id?: string;
    created_at: string;
    source_card?: {
      id: string;
      url: string;
      title: string;
      publisher?: string;
      published_on?: string;
      commentary?: string;
      thumbnail_asset_id?: string;
      domain_status?: string;
    } | null;
  };
  known_then: {
    status: 'pending' | 'ready' | 'unavailable' | 'failed' | 'not_requested';
    label?: string;
    title?: string;
    /** 'presentation' when the section comes from the stored presentation (seeded demo or worker output) instead of the capture snapshot. */
    source?: 'presentation';
    classification?: string;
    evidence_label?: string;
    summary?: Array<{ text: string; citationIds: string[]; unsourced?: boolean }>;
    claims?: Array<{ text: string; stances: Array<{ sourceId: string; stance: string }> }>;
    missing_evidence?: boolean;
    model?: string;
    generated_at?: string;
  } | null;
  happened_later: {
    status?: string;
    label?: string;
    paragraphs?: Array<{ text: string; citationIds: string[]; unsourced?: boolean }>;
    missing_evidence?: boolean;
  } | null;
  different_perspectives: Array<{
    /** Canonical shape (design.md); optional so a legacy or hand-written entry without a citation cannot crash the client. */
    sourceRef?: { type: string; id: string } | null;
    text: string;
    citationIds?: string[];
  }>;
  bigger_picture: {
    status?: string;
    label?: string;
    paragraphs?: Array<{ text: string; citationIds: string[]; unsourced?: boolean }>;
    missing_evidence?: boolean;
  } | null;
  now: ReflectionItem[];
  outcome: 'measurable' | 'subjective' | 'unresolved';
  is_demo?: boolean;
}

/**
 * Fetches the assembled Then-vs-Now presentation for a contribution.
 */
export async function getPresentation(
  contributionId: string
): Promise<ApiResult<PresentationData>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_presentation', {
      p_contribution_id: contributionId,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return { ok: true, value: data as PresentationData };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Adds a present-day Reflection to an opened contribution (Req 13.11-13.13; 1 to 5,000 chars).
 */
export async function addReflection(
  contributionId: string,
  body: string
): Promise<ApiResult<{ reflectionId: string }>> {
  try {
    const trimmed = body.trim();
    if (trimmed.length < 1 || trimmed.length > 5000) {
      return {
        ok: false,
        error: toAppError(new Error('Reflection must be between 1 and 5,000 characters.')),
      };
    }

    const supabase = createClient();
    const { data, error } = await supabase.rpc('add_reflection', {
      p_contribution_id: contributionId,
      p_body: trimmed,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const res = data as { ok: boolean; reflection_id?: string; error?: string };
    if (!res.ok) {
      return { ok: false, error: toAppError(new Error(res.error || 'Failed to add reflection')) };
    }

    return { ok: true, value: { reflectionId: res.reflection_id || '' } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Loads contribution IDs for a capsule to render their presentations.
 */
export async function listCapsuleContributions(
  capsuleId: string
): Promise<ApiResult<Array<{ id: string; type: string; created_at: string }>>> {
  try {
    const supabase = createClient();
    // Granted columns only (0005): content_type is the real column name and moderation_state is not granted (KH-8).
    // There is no capsule-level list RPC and get_presentation takes one contribution id. A quarantined row may still be listed
    // here (metadata policy: audience sees every state), but get_presentation refuses it (app.can_read_payload is false for
    // quarantined), and the view skips contributions whose presentation does not load.
    const { data, error } = await supabase
      .from('capsule_contributions')
      .select('id, content_type, created_at')
      .eq('capsule_id', capsuleId)
      .order('created_at', { ascending: true });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return {
      ok: true,
      value: (data ?? []).map((row) => ({ id: row.id, type: row.content_type, created_at: row.created_at })),
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
