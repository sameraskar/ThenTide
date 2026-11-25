-- Purpose: Group capsule creation, contract confirmation, and version proposals RPCs
-- Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.8, 5.13, 5.14, 5.15, 5.16, 5.17, 5.18, 27.39
-- Rollback: drop function if exists public.create_group_capsule; drop function if exists public.confirm_group_contract; drop function if exists public.propose_contract_version; drop function if exists public.accept_contract_version;

-- RPC: create_group_capsule (Req 5.1, 5.2, 5.5)
create or replace function public.create_group_capsule(
  p_title text,
  p_description text default '',
  p_filling_period app.filling_window default 'P30D',
  p_opening_horizon app.opening_horizon default 'P1Y',
  p_visibility app.visibility default 'GROUP_PRIVATE',
  p_allowed_types app.contribution_type[] default array['text'::app.contribution_type, 'prediction', 'photo', 'source_link', 'video_link'],
  p_event_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capsule_id uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_desc text := coalesce(p_description, '');
  v_now timestamptz;
begin
  -- Full User required (Req 27.39)
  perform app.require_full_user();

  -- Validation bounds (Req 5.1, 5.5)
  if char_length(v_title) < 1 or char_length(v_title) > 120 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'title', 'message', 'Title must be between 1 and 120 characters'));
  end if;

  if char_length(v_desc) > 2000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'description', 'message', 'Description must be at most 2000 characters'));
  end if;

  if p_filling_period not in ('P7D', 'P30D') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'filling_period', 'message', 'Filling period must be P7D or P30D'));
  end if;

  if p_opening_horizon not in ('P30D', 'P6M', 'P1Y', 'P3Y', 'P5Y') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'opening_horizon', 'message', 'Opening horizon must be P30D, P6M, P1Y, P3Y, or P5Y'));
  end if;

  if p_visibility not in ('GROUP_PRIVATE', 'PUBLIC_ON_OPENING') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'visibility', 'message', 'Group visibility must be GROUP_PRIVATE or PUBLIC_ON_OPENING'));
  end if;

  if p_allowed_types is null or cardinality(p_allowed_types) < 1 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'allowed_types', 'message', 'At least one allowed contribution type is required'));
  end if;

  v_now := app.clock_for(null);

  insert into public.capsules (
    kind,
    owner_id,
    title,
    description,
    status,
    visibility,
    filling_window,
    opening_horizon,
    draft_allowed_types,
    draft_event_id,
    created_at,
    demo_scope
  )
  values (
    'group',
    auth.uid(),
    v_title,
    v_desc,
    'DRAFT',
    p_visibility,
    p_filling_period,
    p_opening_horizon,
    p_allowed_types,
    p_event_id,
    v_now,
    'none'
  )
  returning id into v_capsule_id;

  perform app.audit(
    'capsule.create_group',
    'capsules',
    v_capsule_id,
    jsonb_build_object(
      'title', v_title,
      'filling_period', p_filling_period,
      'opening_horizon', p_opening_horizon,
      'visibility', p_visibility
    )
  );

  return jsonb_build_object('ok', true, 'capsule_id', v_capsule_id);
end $$;

-- RPC: confirm_group_contract (Req 5.3, 5.4, 5.8)
create or replace function public.confirm_group_contract(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_deadline timestamptz;
  v_canonical_text text;
  v_sha256 bytea;
begin
  perform app.require_full_user();

  select * into v_cap
  from public.capsules
  where id = p_capsule_id
  for update;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id));
  end if;

  if v_cap.owner_id <> auth.uid() then
    perform app.fail('TT_NOT_CREATOR', jsonb_build_object('message', 'Only the group creator can confirm the contract'));
  end if;

  if v_cap.kind <> 'group' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('message', 'Capsule is not a group capsule'));
  end if;

  if v_cap.status <> 'DRAFT' then
    perform app.fail('TT_STATE', jsonb_build_object('status', v_cap.status, 'message', 'Capsule is not in DRAFT status'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Server calculates sealing deadline from Server_Time and filling window only (Req 5.3, 5.4)
  v_deadline := v_now + case v_cap.filling_window
    when 'P7D' then interval '7 days'
    when 'P30D' then interval '30 days'
  end;
  v_deadline := date_trunc('milliseconds', v_deadline);

  -- Generate canonical contract text and sha256 (Req 25.1, 25.5)
  v_canonical_text := app.contract_canonical_text(
    1,
    v_cap.filling_window,
    v_deadline,
    v_cap.opening_horizon,
    v_cap.visibility,
    v_cap.draft_allowed_types,
    v_cap.draft_event_id
  );
  v_sha256 := extensions.digest(v_canonical_text, 'sha256');

  -- Create Contract_Version 1 (Req 5.3, 5.15)
  insert into public.capsule_contract_versions (
    capsule_id,
    version_no,
    canonical_text,
    canonical_sha256,
    filling_window,
    sealing_deadline,
    opening_horizon,
    visibility,
    allowed_types,
    linked_event_id,
    proposed_by,
    created_at,
    demo_scope,
    sandbox_id
  )
  values (
    v_cap.id,
    1,
    v_canonical_text,
    v_sha256,
    v_cap.filling_window,
    v_deadline,
    v_cap.opening_horizon,
    v_cap.visibility,
    v_cap.draft_allowed_types,
    v_cap.draft_event_id,
    v_cap.owner_id,
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  );

  -- Record creator's acceptance (Req 5.8)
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
    1,
    v_cap.owner_id,
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  );

  -- Record creator as Accepted_Member (Req 5.8, 6.11)
  insert into public.capsule_members (
    capsule_id,
    user_id,
    accepted_version,
    accepted_at,
    is_creator,
    demo_scope,
    sandbox_id
  )
  values (
    v_cap.id,
    v_cap.owner_id,
    1,
    v_now,
    true,
    v_cap.demo_scope,
    v_cap.sandbox_id
  );

  -- Transition capsule status to FILLING (Req 5.3)
  update public.capsules
  set
    status = 'FILLING',
    sealing_deadline = v_deadline,
    in_force_version = 1,
    filling_started_at = v_now,
    event_id = v_cap.draft_event_id
  where id = v_cap.id;

  perform app.audit(
    'contract.confirm_v1',
    'capsules',
    v_cap.id,
    jsonb_build_object('deadline', v_deadline, 'version', 1)
  );

  return jsonb_build_object('ok', true, 'version', 1, 'sealing_deadline', v_deadline);
end $$;

-- RPC: propose_contract_version (Req 5.13, 5.14, 5.15, 5.16, 5.17)
create or replace function public.propose_contract_version(
  p_capsule_id uuid,
  p_opening_horizon app.opening_horizon,
  p_visibility app.visibility,
  p_allowed_types app.contribution_type[],
  p_event_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_curr public.capsule_contract_versions;
  v_max_version int;
  v_new_version int;
  v_member_count int;
  v_other_member record;
  v_now timestamptz;
  v_canonical_text text;
  v_sha256 bytea;
begin
  perform app.require_full_user();

  -- Materialize effective status first
  v_cap := app.materialize_capsule(p_capsule_id);

  select * into v_cap
  from public.capsules
  where id = p_capsule_id
  for update;

  if v_cap.owner_id <> auth.uid() then
    perform app.fail('TT_NOT_CREATOR', jsonb_build_object('message', 'Only the group creator can propose a contract version'));
  end if;

  if v_cap.kind <> 'group' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('message', 'Capsule is not a group capsule'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Must be FILLING and before deadline (Req 5.13, 5.20)
  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  select * into v_curr
  from public.capsule_contract_versions
  where capsule_id = p_capsule_id and version_no = v_cap.in_force_version;

  if not found then
    perform app.fail('TT_STATE', jsonb_build_object('message', 'In-force contract version not found'));
  end if;

  -- Only one proposed Contract_Version awaiting acceptance at a time (Req 5.17)
  select max(version_no) into v_max_version
  from public.capsule_contract_versions
  where capsule_id = p_capsule_id;

  if v_max_version > v_cap.in_force_version then
    perform app.fail('TT_PROPOSAL_PENDING', jsonb_build_object('pending_version', v_max_version));
  end if;

  -- Validate options
  if p_opening_horizon not in ('P30D', 'P6M', 'P1Y', 'P3Y', 'P5Y') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'opening_horizon'));
  end if;

  if p_visibility not in ('GROUP_PRIVATE', 'PUBLIC_ON_OPENING') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'visibility'));
  end if;

  if p_allowed_types is null or cardinality(p_allowed_types) < 1 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'allowed_types', 'message', 'Allowed types must be non-empty'));
  end if;

  -- At least one changeable term must differ from the in-force version
  if v_curr.opening_horizon = p_opening_horizon
     and v_curr.visibility = p_visibility
     and v_curr.allowed_types = p_allowed_types
     and (v_curr.linked_event_id is not distinct from p_event_id) then
    perform app.fail('TT_VALIDATION', jsonb_build_object('message', 'No terms changed'));
  end if;

  -- Filling period and sealing deadline are immutable (copied from in-force version, Req 5.16)
  v_new_version := v_cap.in_force_version + 1;

  v_canonical_text := app.contract_canonical_text(
    v_new_version,
    v_curr.filling_window,
    v_curr.sealing_deadline,
    p_opening_horizon,
    p_visibility,
    p_allowed_types,
    p_event_id
  );
  v_sha256 := extensions.digest(v_canonical_text, 'sha256');

  -- Store new Contract_Version snapshot (Req 5.15)
  insert into public.capsule_contract_versions (
    capsule_id,
    version_no,
    canonical_text,
    canonical_sha256,
    filling_window,
    sealing_deadline,
    opening_horizon,
    visibility,
    allowed_types,
    linked_event_id,
    proposed_by,
    created_at,
    demo_scope,
    sandbox_id
  )
  values (
    v_cap.id,
    v_new_version,
    v_canonical_text,
    v_sha256,
    v_curr.filling_window,
    v_curr.sealing_deadline,
    p_opening_horizon,
    p_visibility,
    p_allowed_types,
    p_event_id,
    auth.uid(),
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  );

  -- Record creator's acceptance of the proposed version (Req 5.13)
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
    v_new_version,
    auth.uid(),
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  );

  -- Check if creator is currently the only member (Req 5.18)
  select count(*) into v_member_count
  from public.capsule_members
  where capsule_id = v_cap.id;

  if v_member_count = 1 then
    update public.capsules
    set
      in_force_version = v_new_version,
      opening_horizon = p_opening_horizon,
      visibility = p_visibility,
      event_id = p_event_id
    where id = v_cap.id;

    perform app.audit('contract.version_in_force', 'capsules', v_cap.id, jsonb_build_object('version', v_new_version));
  else
    -- Notify every other Accepted_Member of proposed Contract_Version (Req 5.13, 16.1)
    for v_other_member in
      select user_id from public.capsule_members where capsule_id = v_cap.id and user_id <> auth.uid()
    loop
      perform app.notify(
        v_other_member.user_id,
        'contract_version_proposed'::app.notification_type,
        jsonb_build_object('capsule_id', v_cap.id, 'capsule_title', v_cap.title, 'version', v_new_version, 'proposed_by', auth.uid()),
        'contract_version_proposed:' || v_cap.id || ':v' || v_new_version || ':' || v_other_member.user_id,
        null,
        auth.uid(),
        v_cap.sandbox_id
      );
    end loop;
  end if;

  perform app.audit('contract.propose_version', 'capsules', v_cap.id, jsonb_build_object('version', v_new_version));

  return jsonb_build_object('ok', true, 'version', v_new_version, 'in_force', (v_member_count = 1));
end $$;

-- RPC: accept_contract_version (Req 5.18)
create or replace function public.accept_contract_version(
  p_capsule_id uuid,
  p_version int
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_ver public.capsule_contract_versions;
  v_pending_version int;
  v_member_count int;
  v_accept_count int;
  v_in_force boolean := false;
  v_now timestamptz;
begin
  perform app.require_full_user();

  -- Verify membership
  if not exists (
    select 1 from public.capsule_members
    where capsule_id = p_capsule_id and user_id = auth.uid()
  ) then
    perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', p_capsule_id));
  end if;

  v_cap := app.materialize_capsule(p_capsule_id);

  select * into v_cap
  from public.capsules
  where id = p_capsule_id
  for update;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Capsule must be FILLING and before deadline (Req 5.20)
  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  -- Version must equal pending proposal
  select max(version_no) into v_pending_version
  from public.capsule_contract_versions
  where capsule_id = p_capsule_id;

  if p_version <= v_cap.in_force_version or p_version <> v_pending_version then
    perform app.fail('TT_VERSION_NOT_PENDING', jsonb_build_object('in_force_version', v_cap.in_force_version, 'pending_version', v_pending_version));
  end if;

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
    p_capsule_id,
    p_version,
    auth.uid(),
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  )
  on conflict do nothing;

  -- Update member record
  update public.capsule_members
  set
    accepted_version = p_version,
    accepted_at = v_now
  where capsule_id = p_capsule_id and user_id = auth.uid();

  -- Check if every current Accepted_Member has accepted (Req 5.18)
  select count(*) into v_accept_count
  from public.contract_acceptances
  where capsule_id = p_capsule_id and version_no = p_version;

  select count(*) into v_member_count
  from public.capsule_members
  where capsule_id = p_capsule_id;

  if v_accept_count = v_member_count then
    v_in_force := true;
    select * into v_ver
    from public.capsule_contract_versions
    where capsule_id = p_capsule_id and version_no = p_version;

    update public.capsules
    set
      in_force_version = p_version,
      opening_horizon = v_ver.opening_horizon,
      visibility = v_ver.visibility,
      event_id = v_ver.linked_event_id
    where id = p_capsule_id;

    perform app.audit('contract.version_in_force', 'capsules', p_capsule_id, jsonb_build_object('version', p_version));
  end if;

  perform app.audit('contract.accept_version', 'capsules', p_capsule_id, jsonb_build_object('version', p_version, 'in_force', v_in_force));

  return jsonb_build_object('ok', true, 'version', p_version, 'in_force', v_in_force);
end $$;

-- Privilege management (Req 27.2, 27.5)
revoke all on function public.create_group_capsule(text, text, app.filling_window, app.opening_horizon, app.visibility, app.contribution_type[], uuid) from public, anon, authenticated;
grant execute on function public.create_group_capsule(text, text, app.filling_window, app.opening_horizon, app.visibility, app.contribution_type[], uuid) to authenticated;

revoke all on function public.confirm_group_contract(uuid) from public, anon, authenticated;
grant execute on function public.confirm_group_contract(uuid) to authenticated;

revoke all on function public.propose_contract_version(uuid, app.opening_horizon, app.visibility, app.contribution_type[], uuid) from public, anon, authenticated;
grant execute on function public.propose_contract_version(uuid, app.opening_horizon, app.visibility, app.contribution_type[], uuid) to authenticated;

revoke all on function public.accept_contract_version(uuid, int) from public, anon, authenticated;
grant execute on function public.accept_contract_version(uuid, int) to authenticated;
