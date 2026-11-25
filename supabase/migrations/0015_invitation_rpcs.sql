-- Purpose: Invitation RPCs (invite_member, accept_invitation, decline_invitation) and extended get_capsule_overview for groups and invitees
-- Requirements: 6.1, 6.2, 6.3, 6.4, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 6.16, 27.21
-- Rollback: drop function if exists public.invite_member; drop function if exists public.accept_invitation; drop function if exists public.decline_invitation; -- get_capsule_overview reverts to 0011 definition if rolled back.

-- RPC: invite_member (Req 6.1, 6.2, 6.3)
create or replace function public.invite_member(
  p_capsule_id uuid,
  p_invitee_handle text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_invitee public.profiles;
  v_now timestamptz;
  v_expires_at timestamptz;
  v_invitation_id uuid;
  v_inviter_handle text;
begin
  perform app.require_full_user();

  -- Materialize capsule first
  v_cap := app.materialize_capsule(p_capsule_id);

  select * into v_cap
  from public.capsules
  where id = p_capsule_id
  for update;

  if v_cap.owner_id <> auth.uid() then
    perform app.fail('TT_NOT_CREATOR', jsonb_build_object('message', 'Only the group creator can invite members'));
  end if;

  if v_cap.kind <> 'group' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('message', 'Capsule is not a group capsule'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);

  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_STATE', jsonb_build_object('status', v_cap.status, 'message', 'Capsule is not filling or deadline passed'));
  end if;

  -- Look up invitee by handle (case-insensitive)
  select * into v_invitee
  from public.profiles
  where lower(handle) = lower(btrim(p_invitee_handle));

  if not found or v_invitee.kind <> 'user' then
    perform app.fail('TT_USER_NOT_FOUND', jsonb_build_object('handle', p_invitee_handle));
  end if;

  -- Creator cannot invite themselves
  if v_invitee.id = v_cap.owner_id then
    perform app.fail('TT_VALIDATION', jsonb_build_object('message', 'Cannot invite yourself'));
  end if;

  -- Check existing membership or open invitation (Req 6.2)
  if exists (
    select 1 from public.capsule_members
    where capsule_id = p_capsule_id and user_id = v_invitee.id
  ) or exists (
    select 1 from public.invitations
    where capsule_id = p_capsule_id and invitee_id = v_invitee.id and status in ('INVITED', 'ACCEPTED')
  ) then
    perform app.fail('TT_ALREADY_INVITED', jsonb_build_object('invitee_id', v_invitee.id));
  end if;

  -- Expiry: earlier of 14 days and sealing deadline (Req 6.1)
  v_expires_at := least(v_now + interval '14 days', v_cap.sealing_deadline);

  insert into public.invitations (
    capsule_id,
    invitee_id,
    inviter_id,
    status,
    created_at,
    expires_at,
    demo_scope,
    sandbox_id
  )
  values (
    v_cap.id,
    v_invitee.id,
    auth.uid(),
    'INVITED',
    v_now,
    v_expires_at,
    v_cap.demo_scope,
    v_cap.sandbox_id
  )
  returning id into v_invitation_id;

  select handle into v_inviter_handle from public.profiles where id = auth.uid();

  -- Notify Invitee (Req 6.1, 16.1)
  perform app.notify(
    v_invitee.id,
    'capsule_invitation'::app.notification_type,
    jsonb_build_object(
      'capsule_id', v_cap.id,
      'capsule_title', v_cap.title,
      'invitation_id', v_invitation_id,
      'inviter_id', auth.uid(),
      'inviter_handle', v_inviter_handle
    ),
    'capsule_invitation:' || v_invitation_id || ':' || v_invitee.id,
    null,
    auth.uid(),
    v_cap.sandbox_id
  );

  perform app.audit('invitation.create', 'invitations', v_invitation_id, jsonb_build_object('invitee_id', v_invitee.id));

  return jsonb_build_object('ok', true, 'invitation_id', v_invitation_id, 'expires_at', v_expires_at);
end $$;

-- RPC: accept_invitation (Req 6.6, 6.7, 6.8)
create or replace function public.accept_invitation(
  p_invitation_id uuid,
  p_contract_version int
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations;
  v_cap public.capsules;
  v_now timestamptz;
  v_invitee_handle text;
begin
  perform app.require_full_user();

  select * into v_inv
  from public.invitations
  where id = p_invitation_id
  for update;

  if not found or v_inv.invitee_id <> auth.uid() then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('invitation_id', p_invitation_id));
  end if;

  v_cap := app.materialize_capsule(v_inv.capsule_id);

  select * into v_cap
  from public.capsules
  where id = v_inv.capsule_id
  for update;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Status check (Req 6.8, 6.10)
  if v_inv.status <> 'INVITED' then
    perform app.fail('TT_INVITATION_CLOSED', jsonb_build_object('status', v_inv.status));
  end if;

  if v_now >= v_inv.expires_at then
    update public.invitations set status = 'EXPIRED' where id = p_invitation_id;
    perform app.fail('TT_INVITATION_EXPIRED', jsonb_build_object('expires_at', v_inv.expires_at));
  end if;

  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  -- Version check (Req 6.7)
  if p_contract_version <> v_cap.in_force_version then
    perform app.fail('TT_VERSION_STALE', jsonb_build_object('in_force_version', v_cap.in_force_version, 'submitted_version', p_contract_version));
  end if;

  -- Update invitation
  update public.invitations
  set
    status = 'ACCEPTED',
    responded_at = v_now,
    accepted_version = p_contract_version
  where id = p_invitation_id;

  -- Add to capsule_members
  insert into public.capsule_members (
    capsule_id,
    user_id,
    accepted_version,
    accepted_at,
    is_creator,
    invitation_id,
    demo_scope,
    sandbox_id
  )
  values (
    v_cap.id,
    auth.uid(),
    p_contract_version,
    v_now,
    false,
    p_invitation_id,
    v_cap.demo_scope,
    v_cap.sandbox_id
  )
  on conflict do nothing;

  -- Record acceptance
  insert into public.contract_acceptances (
    capsule_id,
    version_no,
    user_id,
    accepted_at,
    demo_scope,
    sandbox_id
  )
  values (
    v_cap.id,
    p_contract_version,
    auth.uid(),
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  )
  on conflict do nothing;

  select handle into v_invitee_handle from public.profiles where id = auth.uid();

  -- Notify Group_Creator (Req 6.6, 16.1)
  perform app.notify(
    v_cap.owner_id,
    'contract_acceptance'::app.notification_type,
    jsonb_build_object(
      'capsule_id', v_cap.id,
      'capsule_title', v_cap.title,
      'user_id', auth.uid(),
      'handle', v_invitee_handle,
      'version', p_contract_version
    ),
    'contract_acceptance:' || p_invitation_id || ':' || v_cap.owner_id,
    null,
    auth.uid(),
    v_cap.sandbox_id
  );

  perform app.audit('invitation.accept', 'invitations', p_invitation_id, jsonb_build_object('version', p_contract_version));

  return jsonb_build_object('ok', true, 'capsule_id', v_cap.id, 'accepted_version', p_contract_version);
end $$;

-- RPC: decline_invitation (Req 6.9)
create or replace function public.decline_invitation(p_invitation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations;
  v_cap public.capsules;
  v_now timestamptz;
  v_handle text;
begin
  perform app.require_full_user();

  select * into v_inv
  from public.invitations
  where id = p_invitation_id
  for update;

  if not found or v_inv.invitee_id <> auth.uid() then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('invitation_id', p_invitation_id));
  end if;

  if v_inv.status <> 'INVITED' then
    perform app.fail('TT_INVITATION_CLOSED', jsonb_build_object('status', v_inv.status));
  end if;

  select * into v_cap from public.capsules where id = v_inv.capsule_id;
  v_now := app.clock_for(v_cap.sandbox_id);

  update public.invitations
  set
    status = 'DECLINED',
    responded_at = v_now
  where id = p_invitation_id;

  select handle into v_handle from public.profiles where id = auth.uid();

  -- Notify Group_Creator (Req 6.9, 16.1)
  perform app.notify(
    v_cap.owner_id,
    'contract_decline'::app.notification_type,
    jsonb_build_object(
      'capsule_id', v_cap.id,
      'capsule_title', v_cap.title,
      'user_id', auth.uid(),
      'handle', v_handle
    ),
    'contract_decline:' || p_invitation_id || ':' || v_cap.owner_id,
    null,
    auth.uid(),
    v_cap.sandbox_id
  );

  perform app.audit('invitation.decline', 'invitations', p_invitation_id, '{}'::jsonb);

  return jsonb_build_object('ok', true);
end $$;

-- RPC: get_capsule_overview (Enhanced for personal, group, and invitee views, Req 27.21, 6.4, 6.5, 7.21)
-- REPLACES public.get_capsule_overview(uuid) of 0011_timeline_read_rpcs.sql (CREATE OR REPLACE, identical argument list; strict superset: same null result for unreadable capsules, same owner/member/public-opened view, plus the invitee view). Grants restated below.
create or replace function public.get_capsule_overview(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_contrib_count int := 0;
  v_photo_count int := 0;
  v_is_owner boolean := false;
  v_is_member boolean := false;
  v_is_invitee boolean := false;
  v_invitation record;
  v_inviter record;
  v_in_force_ver record;
  v_pending_ver record;
  v_members jsonb;
  v_invitations jsonb;
  v_member_count int := 0;
begin
  select * into v_cap from public.capsules where id = p_capsule_id;
  if not found then
    return null;
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  v_is_owner := (v_cap.owner_id = auth.uid());

  if v_is_owner then
    v_is_member := true;
  else
    select exists (
      select 1 from public.capsule_members
      where capsule_id = p_capsule_id and user_id = auth.uid()
    ) into v_is_member;
  end if;

  -- If neither owner nor member, check if caller is an Invitee with an effective INVITED invitation (Req 27.21)
  if not v_is_member then
    select * into v_invitation
    from public.invitations
    where capsule_id = p_capsule_id
      and invitee_id = auth.uid()
      and status = 'INVITED'
      and v_now < expires_at;

    if found and (v_cap.status = 'FILLING' and v_now < v_cap.sealing_deadline) then
      v_is_invitee := true;
    end if;
  end if;

  -- Access authorization check: member, or invitee, or public opened capsule
  if not v_is_member and not v_is_invitee and not (v_cap.visibility = 'PUBLIC_ON_OPENING' and v_cap.status = 'OPENED') then
    return null;
  end if;

  -- Load in-force contract version details if group. Members and Invitees only: contract versions are audience-only in the RLS matrix (final privacy fix: a public viewer of an opened public capsule gets no contract rows).
  if v_cap.kind = 'group' and v_cap.in_force_version is not null and (v_is_member or v_is_invitee) then
    select * into v_in_force_ver
    from public.capsule_contract_versions
    where capsule_id = p_capsule_id and version_no = v_cap.in_force_version;
  end if;

  -- Accepted member count (count only for invitee, Req 27.21)
  select count(*) into v_member_count
  from public.capsule_members
  where capsule_id = p_capsule_id;

  -- Invitee view (strictly limited per Req 27.21)
  if v_is_invitee then
    select p.handle, p.display_name, p.avatar_path into v_inviter
    from public.profiles p
    where p.id = v_invitation.inviter_id;

    return jsonb_build_object(
      'id', v_cap.id,
      'kind', v_cap.kind,
      'title', v_cap.title,
      'description', v_cap.description,
      'status', v_cap.status,
      'sealing_deadline', v_cap.sealing_deadline,
      'opening_horizon', v_cap.opening_horizon,
      'filling_window', v_cap.filling_window,
      'is_owner', false,
      'is_member', false,
      'is_invitee', true,
      'member_count', v_member_count,
      'invitation', jsonb_build_object(
        'id', v_invitation.id,
        'status', v_invitation.status,
        'created_at', v_invitation.created_at,
        'expires_at', v_invitation.expires_at,
        'inviter_handle', v_inviter.handle,
        'inviter_display_name', v_inviter.display_name,
        'inviter_avatar_path', v_inviter.avatar_path
      ),
      'in_force_contract', case when v_in_force_ver.version_no is not null then jsonb_build_object(
        'version', v_in_force_ver.version_no,
        'canonical_text', v_in_force_ver.canonical_text,
        'filling_period', v_in_force_ver.filling_window,
        'sealing_deadline', v_in_force_ver.sealing_deadline,
        'opening_horizon', v_in_force_ver.opening_horizon,
        'visibility', v_in_force_ver.visibility,
        'allowed_types', v_in_force_ver.allowed_types,
        'linked_event_id', v_in_force_ver.linked_event_id
      ) else null end
    );
  end if;

  -- Full member / owner view
  select count(*) into v_contrib_count
  from public.capsule_contributions
  where capsule_id = p_capsule_id;

  select count(*) into v_photo_count
  from public.capsule_contributions
  where capsule_id = p_capsule_id and content_type = 'photo';

  -- Group roster details, invitations and pending proposal: Members only (RLS matrix: capsule_members, invitations, contract versions are audience-only; a public viewer gets none of them and no member count).
  if v_cap.kind = 'group' and v_is_member then
    select coalesce(jsonb_agg(row_to_json(m)), '[]'::jsonb) into v_members
    from (
      select
        cm.user_id,
        p.handle,
        p.display_name,
        p.avatar_path,
        cm.is_creator,
        cm.accepted_version,
        cm.accepted_at
      from public.capsule_members cm
      join public.profiles p on p.id = cm.user_id
      where cm.capsule_id = p_capsule_id
      order by cm.is_creator desc, cm.accepted_at asc
    ) m;

    -- If creator, also include invitation statuses
    if v_is_owner then
      select coalesce(jsonb_agg(row_to_json(inv)), '[]'::jsonb) into v_invitations
      from (
        select
          i.id,
          i.invitee_id,
          p.handle as invitee_handle,
          p.display_name as invitee_display_name,
          i.status,
          i.created_at,
          i.expires_at,
          i.responded_at
        from public.invitations i
        join public.profiles p on p.id = i.invitee_id
        where i.capsule_id = p_capsule_id
        order by i.created_at desc
      ) inv;
    end if;

    -- Check for pending proposal version
    select * into v_pending_ver
    from public.capsule_contract_versions
    where capsule_id = p_capsule_id and version_no > coalesce(v_cap.in_force_version, 0)
    order by version_no desc
    limit 1;
  end if;

  return jsonb_build_object(
    'id', v_cap.id,
    'kind', v_cap.kind,
    'status', v_cap.status,
    'visibility', v_cap.visibility,
    'title', v_cap.title,
    'description', v_cap.description,
    'owner_id', v_cap.owner_id,
    'created_at', v_cap.created_at,
    'sealing_deadline', v_cap.sealing_deadline,
    'sealed_at', v_cap.sealed_at,
    'opens_at', v_cap.opens_at,
    'opening_horizon', v_cap.opening_horizon,
    'filling_window', v_cap.filling_window,
    'in_force_version', v_cap.in_force_version,
    'contribution_count', v_contrib_count,
    'photo_count', v_photo_count,
    'is_owner', v_is_owner,
    'is_member', v_is_member,
    'is_invitee', false,
    'member_count', case when v_is_member then v_member_count else null end,
    'members', v_members,
    'invitations', v_invitations,
    'in_force_contract', case when v_in_force_ver.version_no is not null then jsonb_build_object(
      'version', v_in_force_ver.version_no,
      'canonical_text', v_in_force_ver.canonical_text,
      'filling_period', v_in_force_ver.filling_window,
      'sealing_deadline', v_in_force_ver.sealing_deadline,
      'opening_horizon', v_in_force_ver.opening_horizon,
      'visibility', v_in_force_ver.visibility,
      'allowed_types', v_in_force_ver.allowed_types,
      'linked_event_id', v_in_force_ver.linked_event_id
    ) else null end,
    'pending_contract', case when v_pending_ver.version_no is not null then jsonb_build_object(
      'version', v_pending_ver.version_no,
      'canonical_text', v_pending_ver.canonical_text,
      'filling_period', v_pending_ver.filling_window,
      'sealing_deadline', v_pending_ver.sealing_deadline,
      'opening_horizon', v_pending_ver.opening_horizon,
      'visibility', v_pending_ver.visibility,
      'allowed_types', v_pending_ver.allowed_types,
      'linked_event_id', v_pending_ver.linked_event_id,
      'proposed_by', v_pending_ver.proposed_by
    ) else null end
  );
end $$;

-- Permissions (Req 27.2)
revoke all on function public.invite_member(uuid, text) from public, anon, authenticated;
grant execute on function public.invite_member(uuid, text) to authenticated;

revoke all on function public.accept_invitation(uuid, int) from public, anon, authenticated;
grant execute on function public.accept_invitation(uuid, int) to authenticated;

revoke all on function public.decline_invitation(uuid) from public, anon, authenticated;
grant execute on function public.decline_invitation(uuid) to authenticated;

revoke all on function public.get_capsule_overview(uuid) from public, anon, authenticated;
grant execute on function public.get_capsule_overview(uuid) to authenticated;
