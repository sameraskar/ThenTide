// Client API wrappers for group capsules and contracts (Req 5.1, 5.3, 5.13, 5.18, 27.39).
import { createClient } from '@/lib/supabase/client';
import type {
  FillingWindow,
  OpeningHorizon,
  ContributionType,
  ContractVisibility,
} from '@/domain/contract/types';
import { toAppError } from '@/lib/errors';
import type { ApiResult } from '@/features/capsules/capsuleApi';

export interface CreateGroupCapsuleParams {
  title: string;
  description?: string;
  fillingPeriod: FillingWindow;
  openingHorizon: OpeningHorizon;
  visibility: ContractVisibility;
  allowedTypes: ContributionType[];
  eventId?: string;
}

export interface GroupMemberItem {
  user_id: string;
  handle: string;
  display_name: string;
  avatar_path?: string | null;
  is_creator: boolean;
  accepted_version: number;
  accepted_at: string;
}

export interface GroupInvitationItem {
  id: string;
  invitee_id: string;
  invitee_handle: string;
  invitee_display_name: string;
  status: 'INVITED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';
  created_at: string;
  expires_at: string;
  responded_at?: string | null;
}

export interface ContractDetails {
  version: number;
  canonical_text: string;
  filling_period: FillingWindow;
  sealing_deadline: string;
  opening_horizon: OpeningHorizon;
  visibility: ContractVisibility;
  allowed_types: ContributionType[];
  linked_event_id: string | null;
  proposed_by?: string;
}

export interface GroupCapsuleOverview {
  id: string;
  kind: 'personal' | 'group' | 'annual';
  status: 'DRAFT' | 'FILLING' | 'SEALED' | 'OPENED' | 'CANCELLED';
  visibility: ContractVisibility;
  title: string;
  description?: string | null;
  owner_id: string;
  created_at: string;
  sealing_deadline?: string | null;
  sealed_at?: string | null;
  opens_at?: string | null;
  opening_horizon: OpeningHorizon;
  filling_window: FillingWindow;
  in_force_version?: number | null;
  contribution_count: number;
  photo_count: number;
  is_owner: boolean;
  is_member: boolean;
  is_invitee?: boolean;
  member_count: number;
  members?: GroupMemberItem[];
  invitations?: GroupInvitationItem[];
  in_force_contract?: ContractDetails | null;
  pending_contract?: ContractDetails | null;
  invitation?: {
    id: string;
    status: string;
    created_at: string;
    expires_at: string;
    inviter_handle: string;
    inviter_display_name: string;
    inviter_avatar_path?: string | null;
  } | null;
}

export async function createGroupCapsule(
  params: CreateGroupCapsuleParams
): Promise<ApiResult<{ capsuleId: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('create_group_capsule', {
      p_title: params.title,
      p_description: params.description ?? '',
      p_filling_period: params.fillingPeriod,
      p_opening_horizon: params.openingHorizon,
      p_visibility: params.visibility,
      p_allowed_types: params.allowedTypes,
      p_event_id: params.eventId ?? null,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; capsule_id: string };
    return { ok: true, value: { capsuleId: res.capsule_id } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function confirmGroupContract(
  capsuleId: string
): Promise<ApiResult<{ version: number; sealingDeadline: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('confirm_group_contract', {
      p_capsule_id: capsuleId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; version: number; sealing_deadline: string };
    return { ok: true, value: { version: res.version, sealingDeadline: res.sealing_deadline } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export interface ProposeContractParams {
  capsuleId: string;
  openingHorizon: OpeningHorizon;
  visibility: ContractVisibility;
  allowedTypes: ContributionType[];
  eventId?: string;
}

export async function proposeContractVersion(
  params: ProposeContractParams
): Promise<ApiResult<{ version: number; inForce: boolean }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('propose_contract_version', {
      p_capsule_id: params.capsuleId,
      p_opening_horizon: params.openingHorizon,
      p_visibility: params.visibility,
      p_allowed_types: params.allowedTypes,
      p_event_id: params.eventId ?? null,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; version: number; in_force: boolean };
    return { ok: true, value: { version: res.version, inForce: res.in_force } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function acceptContractVersion(
  capsuleId: string,
  version: number
): Promise<ApiResult<{ version: number; inForce: boolean }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('accept_contract_version', {
      p_capsule_id: capsuleId,
      p_version: version,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; version: number; in_force: boolean };
    return { ok: true, value: { version: res.version, inForce: res.in_force } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function getGroupCapsuleOverview(
  capsuleId: string
): Promise<ApiResult<GroupCapsuleOverview | null>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_capsule_overview', {
      p_capsule_id: capsuleId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: data as GroupCapsuleOverview | null };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Row of the groups list. owner_id is deliberately absent: 0005 does not grant capsules.owner_id to authenticated and the list never needs it
 * (cards show title, status and dates; creator and role details come from get_capsule_overview, which returns is_owner for the caller, KH-7).
 */
export type GroupCapsuleListItem = Pick<
  GroupCapsuleOverview,
  'id' | 'title' | 'status' | 'visibility' | 'sealing_deadline' | 'opens_at' | 'kind'
>;

export async function listUserGroupCapsules(): Promise<ApiResult<GroupCapsuleListItem[]>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('list_my_group_capsules');

    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: (data ?? []) as GroupCapsuleListItem[] };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
