-- NOTE: app.materialize_capsule(uuid) and public.cancel_capsule(uuid) defined here are intentionally REPLACED by 0016_group_sealing_roster.sql (CREATE OR REPLACE, identical signatures; the 0016 bodies are supersets that keep this logic).
-- Purpose: Personal capsule lifecycle RPCs and state materialization
-- Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 3.8, 3.9, 3.15, 3.16, 3.19, 14.1, 14.2, 14.3
-- Rollback: drop function if exists public.create_personal_capsule; drop function if exists public.start_filling; drop function if exists public.set_personal_horizon; drop function if exists public.set_personal_visibility; drop function if exists public.preview_seal; drop function if exists public.seal_personal_capsule; drop function if exists public.cancel_capsule; drop function if exists app.materialize_capsule;

-- Materializes effective transitions for a capsule before sensitive actions (Req 3.6, 3.13, 21.5)
create or replace function app.materialize_capsule(p_capsule_id uuid)
returns public.capsules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_state app.capsule_state_t;
begin
  select * into v_cap
  from public.capsules
  where id = p_capsule_id
  for update;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id));
  end if;

  v_state := app.capsule_state(v_cap);

  if v_cap.status is distinct from v_state.status then
    update public.capsules
    set
      status = v_state.status,
      sealed_at = coalesce(v_state.sealed_at, v_cap.sealed_at),
      opens_at = coalesce(v_state.opens_at, v_cap.opens_at)
    where id = p_capsule_id
    returning * into v_cap;

    perform app.audit(
      'capsule.materialize',
      'capsules',
      p_capsule_id,
      jsonb_build_object('from_status', v_state.status, 'to_status', v_cap.status),
      null,
      v_cap.sandbox_id
    );
  end if;

  return v_cap;
end $$;

-- RPC: create_personal_capsule (Req 3.1, 14.2)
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
    p_description,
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

-- RPC: start_filling (Req 3.4)
create or replace function public.start_filling(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_deadline timestamptz;
begin
  select * into v_cap from public.capsules where id = p_capsule_id for update;
  if not found then perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id)); end if;

  if v_cap.owner_id is distinct from auth.uid() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('message', 'only capsule owner can start filling'));
  end if;

  if v_cap.status <> 'DRAFT' then
    perform app.fail('TT_STATE', jsonb_build_object('current_status', v_cap.status, 'expected', 'DRAFT'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  v_deadline := date_trunc('milliseconds', v_now) + (case when v_cap.filling_window = 'P7D' then interval '7 days' else interval '30 days' end);

  update public.capsules
  set
    status = 'FILLING',
    sealing_deadline = v_deadline
  where id = p_capsule_id;

  perform app.audit('capsule.start_filling', 'capsules', p_capsule_id, jsonb_build_object('sealing_deadline', v_deadline), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true, 'sealing_deadline', v_deadline);
end $$;

-- RPC: set_personal_horizon (Req 3.9, 3.19)
create or replace function public.set_personal_horizon(
  p_capsule_id uuid,
  p_horizon app.opening_horizon
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
begin
  v_cap := app.materialize_capsule(p_capsule_id);
  if v_cap.owner_id is distinct from auth.uid() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('message', 'only capsule owner can change horizon'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  if v_cap.status not in ('DRAFT', 'FILLING') or (v_cap.status = 'FILLING' and v_now >= v_cap.sealing_deadline) then
    perform app.fail('TT_CAPSULE_SEALED_DATES', jsonb_build_object('status', v_cap.status));
  end if;

  update public.capsules set opening_horizon = p_horizon where id = p_capsule_id;
  perform app.audit('capsule.set_horizon', 'capsules', p_capsule_id, jsonb_build_object('opening_horizon', p_horizon), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true);
end $$;

-- RPC: set_personal_visibility (Req 14.3)
create or replace function public.set_personal_visibility(
  p_capsule_id uuid,
  p_visibility app.visibility,
  p_confirmed boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
begin
  v_cap := app.materialize_capsule(p_capsule_id);
  if v_cap.owner_id is distinct from auth.uid() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('message', 'only capsule owner can change visibility'));
  end if;

  if not coalesce(p_confirmed, false) then
    perform app.fail('TT_CONFIRMATION_REQUIRED', jsonb_build_object('message', 'explicit confirmation required to change visibility'));
  end if;

  if p_visibility not in ('PRIVATE', 'PUBLIC_ON_OPENING') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'visibility', 'reason', 'personal_capsules_must_be_private_or_public_on_opening'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  if v_cap.status not in ('DRAFT', 'FILLING') or (v_cap.status = 'FILLING' and v_now >= v_cap.sealing_deadline) then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  update public.capsules set visibility = p_visibility where id = p_capsule_id;
  perform app.audit('capsule.set_visibility', 'capsules', p_capsule_id, jsonb_build_object('visibility', p_visibility), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true);
end $$;

-- RPC: preview_seal (Req 3.8)
create or replace function public.preview_seal(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_opens_at timestamptz;
begin
  v_cap := app.materialize_capsule(p_capsule_id);
  if v_cap.owner_id is distinct from auth.uid() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('message', 'only capsule owner can preview seal'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_STATE', jsonb_build_object('current_status', v_cap.status, 'expected', 'FILLING'));
  end if;

  v_opens_at := app.add_horizon(v_now, v_cap.opening_horizon);

  return jsonb_build_object(
    'ok', true,
    'sealed_at', v_now,
    'opens_at', v_opens_at,
    'opening_horizon', v_cap.opening_horizon
  );
end $$;

-- RPC: seal_personal_capsule (Req 3.5, 3.7, 3.8)
create or replace function public.seal_personal_capsule(
  p_capsule_id uuid,
  p_expected_opens_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_opens_at timestamptz;
begin
  select * into v_cap from public.capsules where id = p_capsule_id for update;
  if not found then perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id)); end if;

  if v_cap.owner_id is distinct from auth.uid() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('message', 'only capsule owner can seal capsule'));
  end if;

  if v_cap.kind <> 'personal' then
    perform app.fail('TT_GROUP_MANUAL_SEAL', jsonb_build_object('message', 'group capsules cannot be manually sealed (Req 5.12)'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  v_opens_at := app.add_horizon(v_now, v_cap.opening_horizon);

  -- Confirmation freshness guard: must match expected opens_at within the same minute (Req 3.8)
  if date_trunc('minute', v_opens_at) is distinct from date_trunc('minute', p_expected_opens_at) then
    perform app.fail('TT_CONFIRMATION_STALE', jsonb_build_object('computed_opens_at', v_opens_at, 'expected_opens_at', p_expected_opens_at));
  end if;

  update public.capsules
  set
    status = 'SEALED',
    sealed_at = v_now,
    opens_at = v_opens_at
  where id = p_capsule_id;

  perform app.audit('capsule.seal', 'capsules', p_capsule_id, jsonb_build_object('sealed_at', v_now, 'opens_at', v_opens_at), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true, 'sealed_at', v_now, 'opens_at', v_opens_at);
end $$;

-- RPC: cancel_capsule (Req 3.15, 3.16)
create or replace function public.cancel_capsule(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
begin
  select * into v_cap from public.capsules where id = p_capsule_id for update;
  if not found then perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id)); end if;

  if v_cap.owner_id is distinct from auth.uid() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('message', 'only capsule owner can cancel capsule'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  if v_cap.status not in ('DRAFT', 'FILLING') or (v_cap.status = 'FILLING' and v_now >= v_cap.sealing_deadline) then
    perform app.fail('TT_CANNOT_CANCEL', jsonb_build_object('status', v_cap.status));
  end if;

  update public.capsules
  set
    status = 'CANCELLED'
  where id = p_capsule_id;

  perform app.audit('capsule.cancel', 'capsules', p_capsule_id, jsonb_build_object('status', 'CANCELLED'), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true);
end $$;

revoke all on function app.materialize_capsule(uuid) from public, anon, authenticated;

revoke all on function public.create_personal_capsule(text, text, app.filling_window, app.opening_horizon, uuid) from public, anon, authenticated;
grant execute on function public.create_personal_capsule(text, text, app.filling_window, app.opening_horizon, uuid) to authenticated;

revoke all on function public.start_filling(uuid) from public, anon, authenticated;
grant execute on function public.start_filling(uuid) to authenticated;

revoke all on function public.set_personal_horizon(uuid, app.opening_horizon) from public, anon, authenticated;
grant execute on function public.set_personal_horizon(uuid, app.opening_horizon) to authenticated;

revoke all on function public.set_personal_visibility(uuid, app.visibility, boolean) from public, anon, authenticated;
grant execute on function public.set_personal_visibility(uuid, app.visibility, boolean) to authenticated;

revoke all on function public.preview_seal(uuid) from public, anon, authenticated;
grant execute on function public.preview_seal(uuid) to authenticated;

revoke all on function public.seal_personal_capsule(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.seal_personal_capsule(uuid, timestamptz) to authenticated;

revoke all on function public.cancel_capsule(uuid) from public, anon, authenticated;
grant execute on function public.cancel_capsule(uuid) to authenticated;
