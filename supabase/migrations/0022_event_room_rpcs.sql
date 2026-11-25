-- Purpose: Event Room RPCs: record/post authoring, predictions, follows, capsule saving, and admin upsert (Task 19.3)
-- Requirements: 9.4, 9.6, 9.7, 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 9.16, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 26.1, 26.2, 26.4, 26.5, 26.6, 27.11, 27.14, 27.15, 8.8, 8.14
-- Rollback: drop function if exists public.admin_upsert_event; drop function if exists public.unfollow_event(uuid); drop function if exists public.follow_event(uuid); drop function if exists public.add_item_to_capsule(text, uuid, uuid); drop function if exists public.save_post_to_event_record(uuid); drop function if exists public.delete_event_post(uuid); drop function if exists public.edit_event_post(uuid, text); drop function if exists public.add_event_post(uuid, uuid, text); drop function if exists public.delete_prediction(uuid); drop function if exists public.edit_prediction(uuid, text); drop function if exists public.add_event_record(uuid, app.event_record_kind, app.prediction_subkind, text, jsonb);

-- 1. add_event_record (Req 9.4, 9.6, 9.9, 9.11-9.14, 19.16, 26.12-26.14)
create or replace function public.add_event_record(
  p_event_id uuid,
  p_kind app.event_record_kind,
  p_subkind app.prediction_subkind default null,
  p_text text default '',
  p_source jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ack timestamptz;
  v_event public.events;
  v_now timestamptz;
  v_allowed_kind app.event_record_kind;
  v_subkind app.prediction_subkind := p_subkind;
  v_record_id uuid;
  v_follower record;
begin
  if v_uid is null or not app.is_full_user() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'full_user_required'));
  end if;

  select event_room_notice_ack_at into v_ack
  from public.profiles
  where id = v_uid;

  if v_ack is null then
    perform app.fail('TT_NOTICE_REQUIRED', jsonb_build_object('reason', 'event_room_notice_required'));
  end if;

  select * into v_event
  from public.events
  where id = p_event_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'event_id'));
  end if;

  if v_event.demo_scope = 'showcase' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'showcase_read_only'));
  end if;

  if v_event.demo_scope = 'sandbox' and not app.owns_active_sandbox(v_event.sandbox_id) then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'not_sandbox_owner'));
  end if;

  v_now := app.clock_for(v_event.sandbox_id);
  v_allowed_kind := app.allowed_record_kind(v_event, v_now);

  if v_allowed_kind is null or v_allowed_kind <> p_kind then
    if p_kind = 'prediction' and v_now >= v_event.prediction_cutoff_at then
      perform app.fail('TT_PREDICTION_CUTOFF', jsonb_build_object('cutoff_at', v_event.prediction_cutoff_at));
    elsif p_kind = 'live_experience' and not (v_now >= v_event.starts_at and v_now <= v_event.ends_at) then
      perform app.fail('TT_EVENT_WINDOW', jsonb_build_object('starts_at', v_event.starts_at, 'ends_at', v_event.ends_at));
    elsif p_kind = 'event_reflection' and v_now <= v_event.ends_at then
      perform app.fail('TT_REFLECTION_NOT_OPEN', jsonb_build_object('ends_at', v_event.ends_at));
    else
      perform app.fail('TT_PHASE_DISALLOWS', jsonb_build_object('allowed_kind', v_allowed_kind, 'requested_kind', p_kind));
    end if;
  end if;

  if p_kind = 'prediction' then
    v_subkind := coalesce(p_subkind, 'prediction'::app.prediction_subkind);
  else
    v_subkind := null;
  end if;

  if char_length(p_text) < 1 or char_length(p_text) > 2000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'text', 'reason', 'length_between_1_and_2000'));
  end if;

  if not app.content_check(p_text) then
    perform app.fail('TT_CONTENT_CHECK', jsonb_build_object('reason', 'content_check_failed'));
  end if;

  insert into public.event_records (
    event_id,
    author_id,
    kind,
    prediction_subkind,
    body,
    created_at,
    demo_scope,
    sandbox_id,
    ai_status
  ) values (
    v_event.id,
    v_uid,
    p_kind,
    v_subkind,
    p_text,
    v_now,
    v_event.demo_scope,
    v_event.sandbox_id,
    'not_requested'::app.ai_status
  ) returning id into v_record_id;

  -- Event-activity notification to followers except author (Req 26.12-26.14)
  for v_follower in
    select user_id
    from public.event_follows
    where event_id = v_event.id and user_id <> v_uid
  loop
    perform app.notify(
      p_recipient_id => v_follower.user_id,
      p_type => 'event_activity'::app.notification_type,
      p_payload => jsonb_build_object(
        'event_id', v_event.id,
        'event_title', v_event.title,
        'event_slug', v_event.slug,
        'record_id', v_record_id
      ),
      p_idempotency_key => 'event_activity:' || v_event.id || ':' || v_record_id || ':' || v_follower.user_id,
      p_dedupe_scope => v_event.id,
      p_actor_id => v_uid,
      p_sandbox_id => v_event.sandbox_id
    );
  end loop;

  return v_record_id;
end $$;

-- 2. edit_prediction (Req 9.7, 27.40)
create or replace function public.edit_prediction(
  p_record_id uuid,
  p_text text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_record public.event_records;
  v_event public.events;
  v_now timestamptz;
begin
  select * into v_record
  from public.event_records
  where id = p_record_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'record_id'));
  end if;

  if v_record.author_id <> v_uid then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('record_id', p_record_id));
  end if;

  if v_record.kind <> 'prediction'::app.event_record_kind then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'only_predictions_editable'));
  end if;

  select * into v_event
  from public.events
  where id = v_record.event_id;

  v_now := app.clock_for(v_record.sandbox_id);
  if v_now >= v_event.prediction_cutoff_at then
    perform app.fail('TT_PREDICTION_FROZEN', jsonb_build_object('cutoff_at', v_event.prediction_cutoff_at));
  end if;

  if char_length(p_text) < 1 or char_length(p_text) > 2000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'text', 'reason', 'length_between_1_and_2000'));
  end if;

  if not app.content_check(p_text) then
    perform app.fail('TT_CONTENT_CHECK', jsonb_build_object('reason', 'content_check_failed'));
  end if;

  update public.event_records
  set body = p_text,
      edited_at = v_now
  where id = p_record_id;
end $$;

-- 3. delete_prediction (Req 9.7, 27.40)
create or replace function public.delete_prediction(
  p_record_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_record public.event_records;
  v_event public.events;
  v_now timestamptz;
begin
  select * into v_record
  from public.event_records
  where id = p_record_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'record_id'));
  end if;

  if v_record.author_id <> v_uid then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('record_id', p_record_id));
  end if;

  if v_record.kind <> 'prediction'::app.event_record_kind then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'only_predictions_deletable'));
  end if;

  select * into v_event
  from public.events
  where id = v_record.event_id;

  v_now := app.clock_for(v_record.sandbox_id);
  if v_now >= v_event.prediction_cutoff_at then
    perform app.fail('TT_PREDICTION_FROZEN', jsonb_build_object('cutoff_at', v_event.prediction_cutoff_at));
  end if;

  delete from public.event_records
  where id = p_record_id;
end $$;

-- 4. add_event_post (Req 9.16, 10.1, 26.15)
create or replace function public.add_event_post(
  p_event_id uuid,
  p_parent_post_id uuid default null,
  p_text text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ack timestamptz;
  v_event public.events;
  v_parent public.event_posts;
  v_post_id uuid;
begin
  if v_uid is null or not app.is_full_user() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'full_user_required'));
  end if;

  select event_room_notice_ack_at into v_ack
  from public.profiles
  where id = v_uid;

  if v_ack is null then
    perform app.fail('TT_NOTICE_REQUIRED', jsonb_build_object('reason', 'event_room_notice_required'));
  end if;

  select * into v_event
  from public.events
  where id = p_event_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'event_id'));
  end if;

  if v_event.demo_scope = 'showcase' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'showcase_read_only'));
  end if;

  if v_event.demo_scope = 'sandbox' and not app.owns_active_sandbox(v_event.sandbox_id) then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'not_sandbox_owner'));
  end if;

  if p_parent_post_id is not null then
    select * into v_parent
    from public.event_posts
    where id = p_parent_post_id and event_id = p_event_id;

    if not found then
      perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'parent_post_id'));
    end if;
  end if;

  if char_length(p_text) < 1 or char_length(p_text) > 2000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'text', 'reason', 'length_between_1_and_2000'));
  end if;

  if not app.content_check(p_text) then
    perform app.fail('TT_CONTENT_CHECK', jsonb_build_object('reason', 'content_check_failed'));
  end if;

  insert into public.event_posts (
    event_id,
    author_id,
    parent_post_id,
    body,
    created_at,
    demo_scope,
    sandbox_id
  ) values (
    v_event.id,
    v_uid,
    p_parent_post_id,
    p_text,
    app.clock_for(v_event.sandbox_id),
    v_event.demo_scope,
    v_event.sandbox_id
  ) returning id into v_post_id;

  return v_post_id;
end $$;

-- 5. edit_event_post (Req 10.2)
create or replace function public.edit_event_post(
  p_post_id uuid,
  p_text text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.event_posts;
begin
  select * into v_post
  from public.event_posts
  where id = p_post_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'post_id'));
  end if;

  if v_post.author_id <> v_uid then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('post_id', p_post_id));
  end if;

  if char_length(p_text) < 1 or char_length(p_text) > 2000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'text', 'reason', 'length_between_1_and_2000'));
  end if;

  if not app.content_check(p_text) then
    perform app.fail('TT_CONTENT_CHECK', jsonb_build_object('reason', 'content_check_failed'));
  end if;

  update public.event_posts
  set body = p_text,
      edited_at = now()
  where id = p_post_id;
end $$;

-- 6. delete_event_post (Req 10.2)
create or replace function public.delete_event_post(
  p_post_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.event_posts;
begin
  select * into v_post
  from public.event_posts
  where id = p_post_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'post_id'));
  end if;

  if v_post.author_id <> v_uid then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('post_id', p_post_id));
  end if;

  delete from public.event_posts
  where id = p_post_id;
end $$;

-- 7. save_post_to_event_record (Req 10.3, 10.4, 10.5, 10.6, 10.7)
create or replace function public.save_post_to_event_record(
  p_post_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.event_posts;
  v_event public.events;
  v_now timestamptz;
  v_allowed_kind app.event_record_kind;
  v_subkind app.prediction_subkind;
  v_record_id uuid;
  v_follower record;
begin
  select * into v_post
  from public.event_posts
  where id = p_post_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'post_id'));
  end if;

  if v_post.author_id <> v_uid then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('post_id', p_post_id));
  end if;

  select * into v_event
  from public.events
  where id = v_post.event_id;

  v_now := app.clock_for(v_event.sandbox_id);
  v_allowed_kind := app.allowed_record_kind(v_event, v_now);

  if v_allowed_kind is null then
    perform app.fail('TT_PHASE_DISALLOWS', jsonb_build_object('reason', 'record_disallowed_in_phase'));
  end if;

  if v_allowed_kind = 'prediction'::app.event_record_kind then
    v_subkind := 'prediction'::app.prediction_subkind;
  else
    v_subkind := null;
  end if;

  insert into public.event_records (
    event_id,
    author_id,
    kind,
    prediction_subkind,
    body,
    saved_from_post_id,
    created_at,
    demo_scope,
    sandbox_id,
    ai_status
  ) values (
    v_event.id,
    v_uid,
    v_allowed_kind,
    v_subkind,
    v_post.body,
    v_post.id,
    v_now,
    v_event.demo_scope,
    v_event.sandbox_id,
    'not_requested'::app.ai_status
  ) returning id into v_record_id;

  -- Event-activity notification to followers (Req 26.12-26.14)
  for v_follower in
    select user_id
    from public.event_follows
    where event_id = v_event.id and user_id <> v_uid
  loop
    perform app.notify(
      p_recipient_id => v_follower.user_id,
      p_type => 'event_activity'::app.notification_type,
      p_payload => jsonb_build_object(
        'event_id', v_event.id,
        'event_title', v_event.title,
        'event_slug', v_event.slug,
        'record_id', v_record_id
      ),
      p_idempotency_key => 'event_activity:' || v_event.id || ':' || v_record_id || ':' || v_follower.user_id,
      p_dedupe_scope => v_event.id,
      p_actor_id => v_uid,
      p_sandbox_id => v_event.sandbox_id
    );
  end loop;

  return v_record_id;
end $$;

-- 8. add_item_to_capsule (Req 10.8, 10.9)
create or replace function public.add_item_to_capsule(
  p_source_type text,
  p_source_id uuid,
  p_capsule_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_text text;
  v_event_id uuid;
  v_capsule public.capsules;
  v_contract public.capsule_contract_versions;
  v_contribution_id uuid;
begin
  if v_uid is null or not app.is_full_user() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'full_user_required'));
  end if;

  if p_source_type = 'event_post' then
    select body, event_id into v_text, v_event_id
    from public.event_posts
    where id = p_source_id and author_id = v_uid;
  elsif p_source_type = 'event_record' then
    select body, event_id into v_text, v_event_id
    from public.event_records
    where id = p_source_id and author_id = v_uid;
  else
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'source_type', 'reason', 'invalid_source_type'));
  end if;

  if v_text is null then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'source_id', 'reason', 'source_item_not_found_or_not_author'));
  end if;

  select * into v_capsule
  from public.capsules
  where id = p_capsule_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'capsule_id'));
  end if;

  if (app.capsule_state(v_capsule)).status <> 'FILLING'::app.capsule_status then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('capsule_id', p_capsule_id, 'reason', 'capsule_not_filling'));
  end if;

  if v_capsule.kind = 'personal'::app.capsule_kind then
    if v_capsule.owner_id <> v_uid then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', p_capsule_id));
    end if;
  elsif v_capsule.kind = 'group'::app.capsule_kind then
    if not exists (
      select 1 from public.capsule_members
      where capsule_id = v_capsule.id
        and user_id = v_uid          -- a capsule_members row IS accepted membership (the creator has is_creator = true and a row too)
    ) then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', p_capsule_id));
    end if;
  else
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'unsupported_capsule_kind'));
  end if;

  -- Check allowed types in contract
  select * into v_contract
  from public.capsule_contract_versions
  where capsule_id = v_capsule.id
  order by version_no desc
  limit 1;

  if v_contract.allowed_types is not null and not ('text'::app.contribution_type = any(v_contract.allowed_types)) then
    perform app.fail('TT_TYPE_NOT_ALLOWED', jsonb_build_object('type', 'text'));
  end if;

  -- metadata row (capsule_contributions has content_type and no payload column; the text goes to contribution_payloads, 0003)
  insert into public.capsule_contributions (
    capsule_id,
    author_id,
    content_type,
    source_item_type,
    source_item_id,
    publish_publicly,
    ai_processing_consent,
    content_check_status,
    moderation_state,
    event_id,
    created_at,
    demo_scope,
    sandbox_id
  ) values (
    v_capsule.id,
    v_uid,
    'text'::app.contribution_type,
    p_source_type::app.target_type,         -- 'event_post' or 'event_record' (validated above)
    p_source_id,
    false,
    false,
    'passed'::app.content_check,
    'visible'::app.moderation_state,
    v_event_id,
    app.clock_for(v_capsule.sandbox_id),
    v_capsule.demo_scope,
    v_capsule.sandbox_id
  ) returning id into v_contribution_id;

  insert into public.contribution_payloads (
    contribution_id,
    body_text,
    payload_sha256,
    updated_at,
    demo_scope,
    sandbox_id
  ) values (
    v_contribution_id,
    v_text,
    '\x00'::bytea,                           -- recomputed by the payload_hash trigger (0006)
    app.clock_for(v_capsule.sandbox_id),
    v_capsule.demo_scope,
    v_capsule.sandbox_id
  );

  return v_contribution_id;
end $$;

-- 9. follow_event (Req 26.1, 26.4, 26.6)
create or replace function public.follow_event(
  p_event_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_event public.events;
begin
  if v_uid is null or not app.is_full_user() then
    perform app.fail('TT_SIGN_IN_REQUIRED', jsonb_build_object('reason', 'sign_in_required_to_follow'));
  end if;

  select * into v_event
  from public.events
  where id = p_event_id;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'event_id'));
  end if;

  if v_event.demo_scope = 'sandbox' and not app.owns_active_sandbox(v_event.sandbox_id) then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'not_sandbox_owner'));
  end if;

  insert into public.event_follows (
    user_id,
    event_id,
    demo_scope,
    sandbox_id
  ) values (
    v_uid,
    p_event_id,
    v_event.demo_scope,
    v_event.sandbox_id
  )
  on conflict (user_id, event_id) do nothing;

  return true;
end $$;

-- 10. unfollow_event (Req 26.2, 26.5, 26.16)
create or replace function public.unfollow_event(
  p_event_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return true;
  end if;

  delete from public.event_follows
  where user_id = v_uid and event_id = p_event_id;

  return true;
end $$;

-- 11. admin_upsert_event (Req 8.1-8.5, 8.9-8.11; design line 608)
create or replace function public.admin_upsert_event(
  p_id uuid default null,
  p_slug text default null,
  p_title text default null,
  p_category app.event_category default null,
  p_starts_at timestamptz default null,
  p_ends_at timestamptz default null,
  p_prediction_cutoff_at timestamptz default null,
  p_parent_event_id uuid default null,
  p_outcome_summary text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_event_id uuid;
  v_cutoff timestamptz;
begin
  if not app.is_admin() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'admin_required'));
  end if;

  if p_slug is null or not (p_slug ~ '^[a-z0-9-]{1,100}$') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'slug', 'reason', 'invalid_slug_format'));
  end if;

  if p_title is null or char_length(p_title) < 1 or char_length(p_title) > 200 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'title', 'reason', 'length_between_1_and_200'));
  end if;

  if p_category is null then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'category', 'reason', 'category_required'));
  end if;

  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'ends_at', 'reason', 'ends_at_must_be_after_starts_at'));
  end if;

  v_cutoff := coalesce(p_prediction_cutoff_at, p_starts_at);
  if v_cutoff > p_starts_at then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'prediction_cutoff_at', 'reason', 'cutoff_cannot_be_after_starts_at'));
  end if;

  if p_id is not null then
    update public.events
    set slug = p_slug,
        title = p_title,
        category = p_category,
        starts_at = p_starts_at,
        ends_at = p_ends_at,
        prediction_cutoff_at = v_cutoff,
        parent_event_id = p_parent_event_id,
        outcome_summary = p_outcome_summary
    where id = p_id
    returning id into v_event_id;

    if not found then
      perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'id'));
    end if;
  else
    insert into public.events (
      slug,
      title,
      category,
      starts_at,
      ends_at,
      prediction_cutoff_at,
      parent_event_id,
      outcome_summary
    ) values (
      p_slug,
      p_title,
      p_category,
      p_starts_at,
      p_ends_at,
      v_cutoff,
      p_parent_event_id,
      p_outcome_summary
    ) returning id into v_event_id;
  end if;

  return v_event_id;
end $$;

-- 12. Permissions & Grants (design lines 2809, 2816)
revoke all on function public.add_event_record(uuid, app.event_record_kind, app.prediction_subkind, text, jsonb) from public, anon, authenticated;
grant execute on function public.add_event_record(uuid, app.event_record_kind, app.prediction_subkind, text, jsonb) to authenticated;

revoke all on function public.edit_prediction(uuid, text) from public, anon, authenticated;
grant execute on function public.edit_prediction(uuid, text) to authenticated;

revoke all on function public.delete_prediction(uuid) from public, anon, authenticated;
grant execute on function public.delete_prediction(uuid) to authenticated;

revoke all on function public.add_event_post(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.add_event_post(uuid, uuid, text) to authenticated;

revoke all on function public.edit_event_post(uuid, text) from public, anon, authenticated;
grant execute on function public.edit_event_post(uuid, text) to authenticated;

revoke all on function public.delete_event_post(uuid) from public, anon, authenticated;
grant execute on function public.delete_event_post(uuid) to authenticated;

revoke all on function public.save_post_to_event_record(uuid) from public, anon, authenticated;
grant execute on function public.save_post_to_event_record(uuid) to authenticated;

revoke all on function public.add_item_to_capsule(text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.add_item_to_capsule(text, uuid, uuid) to authenticated;

revoke all on function public.follow_event(uuid) from public, anon, authenticated;
grant execute on function public.follow_event(uuid) to authenticated;

revoke all on function public.unfollow_event(uuid) from public, anon, authenticated;
grant execute on function public.unfollow_event(uuid) to authenticated;

revoke all on function public.admin_upsert_event(uuid, text, text, app.event_category, timestamptz, timestamptz, timestamptz, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_upsert_event(uuid, text, text, app.event_category, timestamptz, timestamptz, timestamptz, uuid, text) to authenticated;
