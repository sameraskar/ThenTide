-- NOTE: public.add_contribution(uuid, app.contribution_type, text, text, text, jsonb, uuid) defined here is intentionally REPLACED by 0025_source_cards.sql (CREATE OR REPLACE, identical signature, strict superset).
-- NOTE: app.content_check(text, text) defined here is DROPPED in 0027_moderation_reports.sql and replaced by app.content_check(text, text, int) (a second overload would make every 1- or 2-argument call ambiguous).
-- Purpose: Contribution, reflection and consent RPCs
-- Requirements: 4.1, 4.2, 4.3, 4.4, 4.6, 4.15, 4.18, 4.19, 13.11, 13.12, 13.13, 14.8, 14.9, 14.10, 14.17, 19.11, 28.1, 28.2, 28.3, 28.4, 28.8
-- Rollback: drop function if exists public.add_contribution; drop function if exists public.edit_contribution; drop function if exists public.delete_contribution; drop function if exists public.set_publish_publicly; drop function if exists public.set_ai_processing_consent; drop function if exists public.add_reflection; drop function if exists app.content_check;

-- Helper: simple content safety check (Req 19.11)
create or replace function app.content_check(p_text text, p_url text default null)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_url is not null then
    if p_url ~* '^\s*(javascript|data|vbscript|file|blob):' then
      return false;
    end if;
  end if;
  return true;
end $$;

-- RPC: add_contribution (Req 4.1 to 4.6)
create or replace function public.add_contribution(
  p_capsule_id uuid,
  p_type app.contribution_type,
  p_text text default null,
  p_prediction_text text default null,
  p_video_url text default null,
  p_source jsonb default null,
  p_event_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_cid uuid;
  v_body text;
  v_check_passed boolean;
begin
  perform app.require_full_user();

  -- Materialize effective state
  v_cap := app.materialize_capsule(p_capsule_id);
  v_now := app.clock_for(v_cap.sandbox_id);

  -- Lifecycle and deadline check: must be effectively FILLING before deadline (Req 4.1, 4.2)
  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  -- Membership check
  if v_cap.kind = 'personal' then
    if v_cap.owner_id is distinct from auth.uid() then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', p_capsule_id));
    end if;
  else
    if not exists (
      select 1 from public.capsule_members
      where capsule_id = p_capsule_id and user_id = auth.uid()
    ) then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', p_capsule_id));
    end if;
  end if;

  -- Prepare body text (prediction text stored in body_text if prediction type)
  if p_type = 'prediction' then
    v_body := coalesce(p_prediction_text, p_text);
  else
    v_body := p_text;
  end if;

  -- Content validation
  if v_body is not null and (char_length(v_body) < 1 or char_length(v_body) > 10000) then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'text', 'reason', 'length_between_1_and_10000'));
  end if;

  if p_video_url is not null then
    if char_length(p_video_url) > 2048 or p_video_url !~* '^https?://' then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'video_url', 'reason', 'must_be_valid_http_or_https_url'));
    end if;
  end if;

  v_check_passed := app.content_check(v_body, p_video_url);

  -- Insert metadata row (Req 4.4)
  insert into public.capsule_contributions (
    capsule_id,
    author_id,
    content_type,
    created_at,
    publish_publicly,
    ai_processing_consent,
    event_id,
    content_check_status,
    demo_scope,
    sandbox_id
  ) values (
    p_capsule_id,
    auth.uid(),
    p_type,
    v_now,
    false, -- Consents default to false (Req 4.4, 14.5, 28.1)
    false,
    p_event_id,
    case when v_check_passed then 'passed'::app.content_check else 'failed'::app.content_check end,
    v_cap.demo_scope,
    v_cap.sandbox_id
  ) returning id into v_cid;

  -- Insert payload row (Req 4.4, sealed barrier applies)
  insert into public.contribution_payloads (
    contribution_id,
    body_text,
    video_url,
    payload_sha256,
    updated_at,
    demo_scope,
    sandbox_id
  ) values (
    v_cid,
    v_body,
    p_video_url,
    '\x00'::bytea, -- Recomputed automatically by trigger app.payload_hash
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  );

  perform app.audit('contribution.add', 'capsule_contributions', v_cid, jsonb_build_object('type', p_type), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true, 'contribution_id', v_cid);
end $$;

-- RPC: edit_contribution (Req 4.18, 4.19)
create or replace function public.edit_contribution(
  p_contribution_id uuid,
  p_text text default null,
  p_prediction_text text default null,
  p_video_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contrib public.capsule_contributions;
  v_cap public.capsules;
  v_now timestamptz;
  v_body text;
begin
  select * into v_contrib from public.capsule_contributions where id = p_contribution_id;
  if not found then perform app.fail('TT_NOT_FOUND', jsonb_build_object('contribution_id', p_contribution_id)); end if;

  if v_contrib.author_id is distinct from auth.uid() then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('contribution_id', p_contribution_id));
  end if;

  v_cap := app.materialize_capsule(v_contrib.capsule_id);
  v_now := app.clock_for(v_cap.sandbox_id);

  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  if v_contrib.content_type = 'prediction' then
    v_body := coalesce(p_prediction_text, p_text);
  else
    v_body := p_text;
  end if;

  if v_body is not null and (char_length(v_body) < 1 or char_length(v_body) > 10000) then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'text', 'reason', 'length_between_1_and_10000'));
  end if;

  if p_video_url is not null and (char_length(p_video_url) > 2048 or p_video_url !~* '^https?://') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'video_url', 'reason', 'must_be_valid_http_or_https_url'));
  end if;

  update public.contribution_payloads
  set
    body_text = v_body,
    video_url = p_video_url,
    updated_at = v_now
  where contribution_id = p_contribution_id;

  perform app.audit('contribution.edit', 'capsule_contributions', p_contribution_id, jsonb_build_object('updated_at', v_now), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true);
end $$;

-- RPC: delete_contribution (Req 4.18, 4.19)
create or replace function public.delete_contribution(p_contribution_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contrib public.capsule_contributions;
  v_cap public.capsules;
  v_now timestamptz;
begin
  select * into v_contrib from public.capsule_contributions where id = p_contribution_id;
  if not found then perform app.fail('TT_NOT_FOUND', jsonb_build_object('contribution_id', p_contribution_id)); end if;

  if v_contrib.author_id is distinct from auth.uid() then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('contribution_id', p_contribution_id));
  end if;

  v_cap := app.materialize_capsule(v_contrib.capsule_id);
  v_now := app.clock_for(v_cap.sandbox_id);

  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  delete from public.capsule_contributions where id = p_contribution_id;
  perform app.audit('contribution.delete', 'capsule_contributions', p_contribution_id, null, null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true);
end $$;

-- RPC: set_publish_publicly (Req 14.8, 14.9, 14.10, 14.17)
create or replace function public.set_publish_publicly(
  p_contribution_id uuid,
  p_value boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contrib public.capsule_contributions;
  v_cap public.capsules;
  v_now timestamptz;
begin
  select * into v_contrib from public.capsule_contributions where id = p_contribution_id;
  if not found then perform app.fail('TT_NOT_FOUND', jsonb_build_object('contribution_id', p_contribution_id)); end if;

  if v_contrib.author_id is distinct from auth.uid() then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('contribution_id', p_contribution_id));
  end if;

  v_cap := app.materialize_capsule(v_contrib.capsule_id);
  v_now := app.clock_for(v_cap.sandbox_id);

  -- Setting to true allowed only while editable (Req 14.9, 14.17)
  if p_value = true then
    if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
      perform app.fail('TT_CONSENT_LOCKED', jsonb_build_object('message', 'cannot opt in to public publication after capsule is sealed'));
    end if;
  end if;

  update public.capsule_contributions
  set publish_publicly = p_value
  where id = p_contribution_id;

  perform app.audit('contribution.set_publish_publicly', 'capsule_contributions', p_contribution_id, jsonb_build_object('publish_publicly', p_value), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true);
end $$;

-- RPC: set_ai_processing_consent (Req 28.1 to 28.4, 28.8)
create or replace function public.set_ai_processing_consent(
  p_contribution_id uuid,
  p_value boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contrib public.capsule_contributions;
  v_cap public.capsules;
  v_now timestamptz;
begin
  select * into v_contrib from public.capsule_contributions where id = p_contribution_id;
  if not found then perform app.fail('TT_NOT_FOUND', jsonb_build_object('contribution_id', p_contribution_id)); end if;

  if v_contrib.author_id is distinct from auth.uid() then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('contribution_id', p_contribution_id));
  end if;

  v_cap := app.materialize_capsule(v_contrib.capsule_id);
  v_now := app.clock_for(v_cap.sandbox_id);

  -- AI processing consent is editable only while FILLING before deadline (Req 28.2, 28.4)
  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CONSENT_LOCKED', jsonb_build_object('message', 'cannot change AI consent after capsule is sealed'));
  end if;

  update public.capsule_contributions
  set ai_processing_consent = p_value
  where id = p_contribution_id;

  perform app.audit('contribution.set_ai_consent', 'capsule_contributions', p_contribution_id, jsonb_build_object('ai_processing_consent', p_value), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true);
end $$;

-- RPC: add_reflection (Req 13.11, 13.12, 13.13)
create or replace function public.add_reflection(
  p_contribution_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contrib public.capsule_contributions;
  v_cap public.capsules;
  v_now timestamptz;
  v_ref_id uuid;
begin
  perform app.require_full_user();

  select * into v_contrib from public.capsule_contributions where id = p_contribution_id;
  if not found then perform app.fail('TT_NOT_FOUND', jsonb_build_object('contribution_id', p_contribution_id)); end if;

  v_cap := app.materialize_capsule(v_contrib.capsule_id);
  v_now := app.clock_for(v_cap.sandbox_id);

  -- Capsule must be OPENED (Req 13.11, 13.12)
  if v_cap.status <> 'OPENED' then
    perform app.fail('TT_NOT_OPENED', jsonb_build_object('status', v_cap.status));
  end if;

  -- Caller must be owner or accepted member
  if v_cap.kind = 'personal' then
    if v_cap.owner_id is distinct from auth.uid() then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('message', 'only capsule owner can add reflections'));
    end if;
  else
    if not exists (
      select 1 from public.capsule_members
      where capsule_id = v_contrib.capsule_id and user_id = auth.uid()
    ) then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', v_contrib.capsule_id));
    end if;
  end if;

  if p_body is null or char_length(p_body) < 1 or char_length(p_body) > 5000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'body', 'reason', 'length_between_1_and_5000'));
  end if;

  insert into public.contribution_reflections (
    contribution_id,
    author_id,
    body,
    created_at,
    moderation_state,
    demo_scope,
    sandbox_id
  ) values (
    p_contribution_id,
    auth.uid(),
    p_body,
    v_now,
    'visible',
    v_cap.demo_scope,
    v_cap.sandbox_id
  ) returning id into v_ref_id;

  perform app.audit('reflection.add', 'contribution_reflections', v_ref_id, jsonb_build_object('contribution_id', p_contribution_id), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true, 'reflection_id', v_ref_id);
end $$;

revoke all on function app.content_check(text, text) from public, anon, authenticated;

revoke all on function public.add_contribution(uuid, app.contribution_type, text, text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.add_contribution(uuid, app.contribution_type, text, text, text, jsonb, uuid) to authenticated;

revoke all on function public.edit_contribution(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.edit_contribution(uuid, text, text, text) to authenticated;

revoke all on function public.delete_contribution(uuid) from public, anon, authenticated;
grant execute on function public.delete_contribution(uuid) to authenticated;

revoke all on function public.set_publish_publicly(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_publish_publicly(uuid, boolean) to authenticated;

revoke all on function public.set_ai_processing_consent(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_ai_processing_consent(uuid, boolean) to authenticated;

revoke all on function public.add_reflection(uuid, text) from public, anon, authenticated;
grant execute on function public.add_reflection(uuid, text) to authenticated;
