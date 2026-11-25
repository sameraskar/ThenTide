// Client API wrappers for capsules and contributions (Req 3.1, 3.4, 3.8, 4.1, 14.3, 28.1).
import { createClient } from '@/lib/supabase/client';
import type { FillingWindow, OpeningHorizon, ContributionType, ContractVisibility } from '@/domain/contract/types';
import { toAppError, type AppError } from '@/lib/errors';

export type ApiResult<T = void> =
  | { ok: true; value: T }
  | { ok: false; error: AppError };

export interface CreatePersonalCapsuleParams {
  title: string;
  description?: string;
  fillingWindow: FillingWindow;
  openingHorizon: OpeningHorizon;
  eventId?: string;
}

export interface CapsuleOverview {
  id: string;
  kind: 'personal' | 'group' | 'annual';
  status: 'DRAFT' | 'FILLING' | 'SEALED' | 'OPENED' | 'CANCELLED';
  visibility: ContractVisibility | 'PRIVATE';
  title: string;
  description?: string | null;
  owner_id: string;
  created_at: string;
  sealing_deadline: string;
  sealed_at?: string | null;
  opens_at?: string | null;
  opening_horizon: OpeningHorizon;
  filling_window: FillingWindow;
  contribution_count: number;
  photo_count: number;
  is_owner: boolean;
  is_member: boolean;
}

export async function createPersonalCapsule(params: CreatePersonalCapsuleParams): Promise<ApiResult<{ capsuleId: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('create_personal_capsule', {
      p_title: params.title,
      p_description: params.description ?? null,
      p_filling_window: params.fillingWindow,
      p_opening_horizon: params.openingHorizon,
      p_event_id: params.eventId ?? null,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; capsule_id: string };
    return { ok: true, value: { capsuleId: res.capsule_id } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function startFilling(capsuleId: string): Promise<ApiResult<{ sealingDeadline: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('start_filling', {
      p_capsule_id: capsuleId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; sealing_deadline: string };
    return { ok: true, value: { sealingDeadline: res.sealing_deadline } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function previewSeal(capsuleId: string): Promise<ApiResult<{ sealedAt: string; opensAt: string; openingHorizon: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('preview_seal', {
      p_capsule_id: capsuleId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; sealed_at: string; opens_at: string; opening_horizon: string };
    return { ok: true, value: { sealedAt: res.sealed_at, opensAt: res.opens_at, openingHorizon: res.opening_horizon } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function sealPersonalCapsule(capsuleId: string, expectedOpensAt: string): Promise<ApiResult<{ sealedAt: string; opensAt: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('seal_personal_capsule', {
      p_capsule_id: capsuleId,
      p_expected_opens_at: expectedOpensAt,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; sealed_at: string; opens_at: string };
    return { ok: true, value: { sealedAt: res.sealed_at, opensAt: res.opens_at } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function cancelCapsule(capsuleId: string): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('cancel_capsule', {
      p_capsule_id: capsuleId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: undefined };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function getCapsuleOverview(capsuleId: string): Promise<ApiResult<CapsuleOverview | null>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_capsule_overview', {
      p_capsule_id: capsuleId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: data as CapsuleOverview | null };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export interface AddContributionParams {
  capsuleId: string;
  type: ContributionType;
  text?: string;
  predictionText?: string;
  videoUrl?: string;
  eventId?: string;
}

export async function addContribution(params: AddContributionParams): Promise<ApiResult<{ contributionId: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('add_contribution', {
      p_capsule_id: params.capsuleId,
      p_type: params.type,
      p_text: params.text ?? null,
      p_prediction_text: params.predictionText ?? null,
      p_video_url: params.videoUrl ?? null,
      p_event_id: params.eventId ?? null,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; contribution_id: string };
    return { ok: true, value: { contributionId: res.contribution_id } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function setPublishPublicly(contributionId: string, value: boolean): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('set_publish_publicly', {
      p_contribution_id: contributionId,
      p_value: value,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: undefined };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function setAiProcessingConsent(contributionId: string, value: boolean): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('set_ai_processing_consent', {
      p_contribution_id: contributionId,
      p_value: value,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: undefined };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
