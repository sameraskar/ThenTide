// Client API wrappers for group invitations (Req 6.1, 6.6, 6.9).
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { toAppError } from '@/lib/errors';
import type { ApiResult } from '@/features/capsules/capsuleApi';
import type { GroupCapsuleOverview } from '@/features/groups/groupApi';

export interface UserInvitationItem {
  id: string;
  capsule_id: string;
  inviter_id: string;
  status: 'INVITED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';
  created_at: string;
  expires_at: string;
  capsules: {
    id: string;
    title: string;
    kind: string;
    status: string;
    sealing_deadline?: string | null;
  } | null;
  inviter: {
    handle: string;
    display_name: string;
    avatar_path?: string | null;
  } | null;
}

export async function inviteMember(
  capsuleId: string,
  inviteeHandle: string
): Promise<ApiResult<{ invitationId: string; expiresAt: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('invite_member', {
      p_capsule_id: capsuleId,
      p_invitee_handle: inviteeHandle,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; invitation_id: string; expires_at: string };
    return { ok: true, value: { invitationId: res.invitation_id, expiresAt: res.expires_at } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function acceptInvitation(
  invitationId: string,
  contractVersion: number
): Promise<ApiResult<{ capsuleId: string; acceptedVersion: number }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('accept_invitation', {
      p_invitation_id: invitationId,
      p_contract_version: contractVersion,
    });
    if (error) return { ok: false, error: toAppError(error) };
    const res = data as { ok: boolean; capsule_id: string; accepted_version: number };
    return { ok: true, value: { capsuleId: res.capsule_id, acceptedVersion: res.accepted_version } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function declineInvitation(invitationId: string): Promise<ApiResult<void>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('decline_invitation', {
      p_invitation_id: invitationId,
    });
    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: undefined };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export async function getInvitationCapsuleOverview(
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

export async function listUserInvitations(client?: SupabaseClient): Promise<ApiResult<UserInvitationItem[]>> {
  try {
    const supabase = client ?? createClient();
    const { data, error } = await supabase
      .from('invitations')
      .select('id, capsule_id, inviter_id, status, created_at, expires_at')
      .order('created_at', { ascending: false });

    if (error) return { ok: false, error: toAppError(error) };
    return { ok: true, value: (data ?? []) as unknown as UserInvitationItem[] };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
