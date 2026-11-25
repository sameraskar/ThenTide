// Client API wrappers for early-opening requests, voting, and public feeds (Req 7.1, 7.9, 7.21, 15.5, 27.21, 27.39).
import { createClient } from '@/lib/supabase/client';
import { toAppError, type AppError } from '@/lib/errors';
import type { ApiResult } from '@/features/capsules/capsuleApi';
import type { EarlyOpenStatus, Decision } from '@/domain/vote/types';

export interface UnvotedMember {
  user_id: string;
  handle: string;
  display_name: string;
  avatar_path?: string | null;
}

export interface EarlyOpenRequestInfo {
  id: string;
  status: EarlyOpenStatus;
  raw_status: EarlyOpenStatus;
  proposed_open_at: string;
  created_at: string;
  expires_at: string;
  closed_at?: string | null;
  requested_by_id: string;
  requested_by_handle: string;
  requested_by_name: string;
}

export interface EarlyOpenVotesSummary {
  total_roster: number;
  unvoted_count?: number;
  accept_count?: number;
}

export interface EarlyOpenStatusData {
  has_request: boolean;
  request?: EarlyOpenRequestInfo;
  user_vote?: UiVoteDecision | null;
  votes_summary?: EarlyOpenVotesSummary;
  unvoted_members?: UnvotedMember[];
}

export interface PublicCapsuleSummary {
  id: string;
  title: string;
  description: string;
  kind: 'personal' | 'group' | 'annual';
  opens_at: string;
  sealed_at?: string | null;
  contribution_count: number;
}

/**
 * Creates an Early_Open_Request for a sealed group capsule (Req 7.1).
 */
export async function createEarlyOpenRequest(
  capsuleId: string,
  proposedOpenAt: string
): Promise<ApiResult<{ requestId: string; expiresAt: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('create_early_open_request', {
      p_capsule_id: capsuleId,
      p_proposed_open_at: proposedOpenAt,
    });

    if (error) return { ok: false, error: toAppError(error) };
    return {
      ok: true,
      value: {
        requestId: (data as { request_id: string }).request_id,
        expiresAt: (data as { expires_at: string }).expires_at,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/** UI vocabulary for a vote; the database enum app.vote_decision is 'ACCEPT' | 'REJECT' (domain type Decision). */
export type UiVoteDecision = 'accept' | 'reject';

/** Maps the UI decision to the app.vote_decision enum label sent to the RPC (lower-case values fail with 22P02). */
export function toDecision(decision: UiVoteDecision): Decision {
  return decision === 'accept' ? 'ACCEPT' : 'REJECT';
}

/** Maps a stored vote (enum label, any case) back to the UI vocabulary; anything else is null. */
export function fromDecision(value: unknown): UiVoteDecision | null {
  if (typeof value !== 'string') return null;
  const upper = value.toUpperCase();
  return upper === 'ACCEPT' ? 'accept' : upper === 'REJECT' ? 'reject' : null;
}

/**
 * Casts an Early_Open_Vote (accept or reject) on a pending request (Req 7.9).
 */
export async function voteEarlyOpenRequest(
  requestId: string,
  decision: UiVoteDecision
): Promise<ApiResult<{ status: EarlyOpenStatus; decision: UiVoteDecision }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('vote_early_open_request', {
      p_request_id: requestId,
      p_decision: toDecision(decision),
    });

    if (error) return { ok: false, error: toAppError(error) };
    return {
      ok: true,
      value: {
        status: (data as { status: EarlyOpenStatus }).status,
        decision,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Retrieves the current Early_Open_Request status and unvoted roster members (Req 7.21).
 */
export async function getEarlyOpenStatus(
  capsuleId: string
): Promise<ApiResult<EarlyOpenStatusData | null>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_early_open_status', {
      p_capsule_id: capsuleId,
    });

    if (error) return { ok: false, error: toAppError(error) };
    const status = data as (Omit<EarlyOpenStatusData, 'user_vote'> & { user_vote?: unknown }) | null;
    if (!status) return { ok: true, value: null };
    // The RPC returns the stored enum label ('ACCEPT' | 'REJECT' | null); normalize it to the UI vocabulary.
    return { ok: true, value: { ...status, user_vote: fromDecision(status.user_vote) } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Fetches recent public opened capsules for the public feed / explore (Req 15.5, 27.21).
 */
export async function listRecentPublicCapsules(
  cursor?: string,
  days?: number,
  limit?: number
): Promise<ApiResult<PublicCapsuleSummary[]>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('list_recent_public_capsules', {
      p_cursor: cursor ?? null,
      p_days: days ?? null,
      p_limit: limit ?? 20,
    });

    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: (data as PublicCapsuleSummary[]) ?? [] };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
