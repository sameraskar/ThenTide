-- Purpose: Corrective migration for two runtime defects found by the 2026-11-23 remote pgTAP remediation (yozyuwvodwltxbzujofh).
-- Requirements: 3.1 (create a personal capsule), 6.4, 6.5, 27.21 (capsule overview for owner, member, invitee and public viewer).
-- Rollback: re-run the 0009 definition of public.create_personal_capsule and the 0015 definition of public.get_capsule_overview (restores the defects).
--
-- Defect 1 (0009, public.create_personal_capsule): p_description defaults to null and the validation explicitly accepts null ("if p_description is not null
-- and length(...) > 2000"), but the value is inserted unchanged into capsules.description, which is NOT NULL. Every call without a description fails
-- with 23502, including the web client, which sends "params.description ?? null" (src/features/capsules/capsuleApi.ts). Confirmed remotely in a
-- rolled-back transaction as role authenticated. Change: the inserted value is coalesce(p_description, ''), as create_group_capsule (0014) already does.
--
-- Defect 2 (0015, public.get_capsule_overview): v_in_force_ver and v_pending_ver are declared "record" and are only assigned inside conditional branches.
-- PL/pgSQL raises 55000 'record "v_in_force_ver" is not assigned yet' when the final jsonb_build_object reads v_in_force_ver.version_no without an
-- assignment. Affected callers: the owner of every personal capsule, the creator of a DRAFT group capsule (in_force_version is null), and the public viewer
-- of an opened PUBLIC_ON_OPENING group capsule (not a Member, so neither variable is assigned). Confirmed remotely (owner of a personal capsule and creator
-- of a DRAFT group capsule, both 55000). Change: both variables are declared with the row type public.capsule_contract_versions; an unassigned row
-- variable has all fields null, so the existing "case when v_..._ver.version_no is not null" expressions return null as intended.
--
-- Everything else is the latest body verbatim (0009 and 0015; no later migration redefines either function): authorization, the invitee view, the
-- member-only roster, invitations and pending contract, the null result for unreadable capsules, validation and audit. SECURITY DEFINER and
-- search_path '' are restated by the bodies. CREATE OR REPLACE keeps owner and ACL; the revoke/grant pairs restate 0009 and 0015 exactly (EXECUTE for
-- authenticated only). No table, policy, grant or data is changed.

-- 1. public.create_personal_capsule (body of 0009, one change) ------------------------------------------------------------------------------------

create or replace function public.create_personal_capsule(
  p_title text,
  p_description text default null,
  p_filling_window app.filling_window default 'P7D',
  p_opening_horizon app.opening_horizon default 'P1Y',
  p_event_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cap_id uuid;
  v_now timestamptz;
  v_sandbox_id uuid;
  v_scope app.demo_scope;
begin
  perform app.require_full_user();
  v_now := app.clock_for(null);
  v_scope := 'none';

  -- Validation: title length 1..120
  if p_title is null or length(trim(p_title)) < 1 or length(p_title) > 120 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'title', 'reason', 'length_between_1_and_120'));
  end if;

  -- Validation: description <= 2000
  if p_description is not null and length(p_description) > 2000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'description', 'reason', 'max_length_2000'));
  end if;

  insert into public.capsules (
    kind,
    status,
    visibility,
    owner_id,
    title,
    description,
    filling_window,
    opening_horizon,
    draft_event_id,
    sealing_deadline,
    demo_scope,
    sandbox_id
  ) values (
    'personal',
    'DRAFT',
    'PRIVATE', -- Starts strictly private (Req 3.1, 14.2)
    v_uid,
    trim(p_title),
    coalesce(p_description, ''), -- 0033: capsules.description is NOT NULL; a null description is stored as '' (as create_group_capsule does)
    p_filling_window,
    p_opening_horizon,
    p_event_id,
    v_now, -- Set to now during draft, computed at start_filling
    v_scope,
    null
  ) returning id into v_cap_id;

  perform app.audit('capsule.create', 'capsules', v_cap_id, jsonb_build_object('kind', 'personal', 'title', p_title));

  return jsonb_build_object('ok', true, 'capsule_id', v_cap_id);
end $$;

revoke all on function public.create_personal_capsule(text, text, app.filling_window, app.opening_horizon, uuid) from public, anon, authenticated;
grant execute on function public.create_personal_capsule(text, text, app.filling_window, app.opening_horizon, uuid) to authenticated;

-- 2. public.get_capsule_overview (body of 0015, two declaration changes) -----------------------------------------------------------------------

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
  v_in_force_ver public.capsule_contract_versions; -- 0033: row type (was record), unassigned fields read as null
  v_pending_ver public.capsule_contract_versions; -- 0033: row type (was record), unassigned fields read as null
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

revoke all on function public.get_capsule_overview(uuid) from public, anon, authenticated;
grant execute on function public.get_capsule_overview(uuid) to authenticated;
