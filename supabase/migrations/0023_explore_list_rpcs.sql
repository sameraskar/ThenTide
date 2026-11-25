-- Purpose: Explore and Archive Pulse list RPCs with keyset pagination (Task 19.4)
-- Requirements: 8.15, 8.16, 8.17, 8.18, 15.1, 15.4, 15.5, 15.6, 15.9, 15.11
-- Rollback: drop function if exists public.get_archive_pulse_section(text, text, int); drop function if exists public.list_explore_events(text, text, int);

-- 1. list_explore_events (Req 8.15, 8.17, 8.18, 9.1; design lines 616, 2815)
create or replace function public.list_explore_events(
  p_category text default null,
  p_cursor text default null,
  p_limit int default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_cursor_time timestamptz;
  v_cursor_id uuid;
  v_cursor_json jsonb;
  v_results jsonb;
  v_category app.event_category;
begin
  -- Validate category if passed
  if p_category is not null and btrim(p_category) <> '' then
    begin
      v_category := p_category::app.event_category;
    exception when others then
      -- If category name is unknown, return empty list (Req 8.19)
      return '[]'::jsonb;
    end;
  end if;

  -- Decode keyset cursor if provided
  if p_cursor is not null and btrim(p_cursor) <> '' then
    begin
      v_cursor_json := convert_from(extensions.decode(p_cursor, 'base64'), 'UTF-8')::jsonb;
      v_cursor_time := (v_cursor_json ->> 'starts_at')::timestamptz;
      v_cursor_id := (v_cursor_json ->> 'id')::uuid;

      if v_cursor_time is null or v_cursor_id is null then
        perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'cursor', 'message', 'Invalid cursor payload'));
      end if;
    exception when others then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'cursor', 'message', 'Invalid cursor encoding'));
    end;
  end if;

  select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into v_results
  from (
    select
      e.id,
      e.slug,
      e.title,
      e.category::text as category,
      e.starts_at,
      e.ends_at,
      e.prediction_cutoff_at,
      app.event_phase(e)::text as phase,
      app.predictions_frozen(e) as predictions_frozen,
      -- no follower count is returned (Req 26.9); only the caller's own follow state
      (v_uid is not null and exists (
        select 1 from public.event_follows ef2 where ef2.event_id = e.id and ef2.user_id = v_uid
      )) as is_following,
      e.parent_event_id,
      e.outcome_summary,
      e.demo_scope::text as demo_scope
    from public.events e
    where (
      e.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (e.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(e.sandbox_id))
    )
    and (v_category is null or e.category = v_category)
    and (
      v_cursor_time is null
      or (e.starts_at > v_cursor_time)
      or (e.starts_at = v_cursor_time and e.id > v_cursor_id)
    )
    order by e.starts_at asc, e.id asc
    limit v_limit
  ) r;

  return v_results;
end $$;

-- 2. get_archive_pulse_section (Req 15.1, 15.4, 15.5, 15.6, 15.9, 15.11; design line 618)
create or replace function public.get_archive_pulse_section(
  p_section text,
  p_cursor text default null,
  p_limit int default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_cursor_time timestamptz;
  v_cursor_id uuid;
  v_cursor_json jsonb;
  v_results jsonb;
begin
  if v_uid is null then
    perform app.fail('TT_SIGN_IN_REQUIRED', jsonb_build_object('reason', 'archive_pulse_requires_sign_in'));
  end if;

  if p_section not in ('filling_capsules', 'upcoming_openings', 'group_activity', 'followed_events', 'recent_public_capsules') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'section', 'message', 'Invalid archive pulse section'));
  end if;

  -- Decode keyset cursor if provided
  if p_cursor is not null and btrim(p_cursor) <> '' then
    begin
      v_cursor_json := convert_from(extensions.decode(p_cursor, 'base64'), 'UTF-8')::jsonb;
      v_cursor_time := (v_cursor_json ->> 'time')::timestamptz;
      v_cursor_id := (v_cursor_json ->> 'id')::uuid;
    exception when others then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'cursor', 'message', 'Invalid cursor encoding'));
    end;
  end if;

  case p_section
    when 'filling_capsules' then
      select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into v_results
      from (
        select
          c.id,
          c.title,
          c.description,
          c.kind::text as kind,
          c.created_at,
          c.sealing_deadline as sealing_deadline_at,   -- the column is sealing_deadline; the JSON key stays for the client type
          c.opens_at
        from public.capsules c
        where (
          c.owner_id = v_uid
          or exists (
            select 1 from public.capsule_members cm
            where cm.capsule_id = c.id and cm.user_id = v_uid
          )
        )
        and c.status = 'FILLING'::app.capsule_status
        and (app.capsule_state(c)).status = 'FILLING'::app.capsule_status
        and (
          v_cursor_time is null
          or (c.created_at < v_cursor_time)
          or (c.created_at = v_cursor_time and c.id < v_cursor_id)
        )
        order by c.created_at desc, c.id desc
        limit v_limit
      ) r;

    when 'upcoming_openings' then
      select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into v_results
      from (
        select
          c.id,
          c.title,
          c.description,
          c.kind::text as kind,
          c.opens_at,
          c.sealed_at
        from public.capsules c
        where app.can_read_capsule_meta(c)
        and c.status = 'SEALED'::app.capsule_status
        and (
          v_cursor_time is null
          or (c.opens_at > v_cursor_time)
          or (c.opens_at = v_cursor_time and c.id > v_cursor_id)
        )
        order by c.opens_at asc, c.id asc
        limit v_limit
      ) r;

    when 'group_activity' then
      select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into v_results
      from (
        select
          c.id,
          c.title,
          c.kind::text as kind,
          c.status::text as status,
          c.created_at
        from public.capsules c
        where c.kind = 'group'::app.capsule_kind
        and (
          c.owner_id = v_uid
          or exists (select 1 from public.capsule_members cm where cm.capsule_id = c.id and cm.user_id = v_uid)
        )
        and (
          v_cursor_time is null
          or (c.created_at < v_cursor_time)
          or (c.created_at = v_cursor_time and c.id < v_cursor_id)
        )
        order by c.created_at desc, c.id desc
        limit v_limit
      ) r;

    when 'followed_events' then
      select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into v_results
      from (
        select
          e.id,
          e.slug,
          e.title,
          e.category::text as category,
          e.starts_at,
          e.ends_at,
          e.prediction_cutoff_at,
          app.event_phase(e)::text as phase,
          app.predictions_frozen(e) as predictions_frozen,
          ef.created_at as followed_at
        from public.event_follows ef
        join public.events e on e.id = ef.event_id
        where ef.user_id = v_uid
        and (
          v_cursor_time is null
          or (e.starts_at > v_cursor_time)
          or (e.starts_at = v_cursor_time and e.id > v_cursor_id)
        )
        order by e.starts_at asc, e.id asc
        limit v_limit
      ) r;

    when 'recent_public_capsules' then
      select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into v_results
      from (
        select
          c.id,
          c.title,
          c.description,
          c.kind::text as kind,
          c.opens_at,
          c.sealed_at,
          (select count(*) from public.capsule_contributions cc
           where cc.capsule_id = c.id
             and (c.kind <> 'group'::app.capsule_kind or cc.publish_publicly)
             and cc.content_check_status = 'passed'::app.content_check
             and cc.moderation_state = 'visible'::app.moderation_state
          ) as contribution_count
        from public.capsules c
        where c.visibility = 'PUBLIC_ON_OPENING'::app.visibility
          and c.status = 'OPENED'::app.capsule_status
          and c.opens_at <= clock_timestamp()
          and c.opens_at >= clock_timestamp() - interval '30 days'
          and c.demo_scope = 'none'::app.demo_scope
          and (
            v_cursor_time is null
            or (c.opens_at < v_cursor_time)
            or (c.opens_at = v_cursor_time and c.id < v_cursor_id)
          )
        order by c.opens_at desc, c.id desc
        limit v_limit
      ) r;
  end case;

  return v_results;
end $$;

-- 3. Permissions & Grants (design lines 2815, 2816)
revoke all on function public.list_explore_events(text, text, int) from public, anon, authenticated;
grant execute on function public.list_explore_events(text, text, int) to anon, authenticated;

revoke all on function public.get_archive_pulse_section(text, text, int) from public, anon, authenticated;
grant execute on function public.get_archive_pulse_section(text, text, int) to authenticated;
