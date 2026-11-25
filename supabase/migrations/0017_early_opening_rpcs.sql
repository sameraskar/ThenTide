-- Purpose: Early-opening RPCs (create_early_open_request, vote_early_open_request, get_early_open_status) and public feed read RPCs (list_recent_public_capsules, get_public_capsule)
-- Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.9, 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 7.20, 7.21, 7.23, 7.24, 7.25, 7.26, 7.27, 7.28, 7.29, 15.5, 27.21, 27.38, 27.39
-- Rollback: drop function if exists public.create_early_open_request; drop function if exists public.vote_early_open_request; drop function if exists public.get_early_open_status; drop function if exists public.list_recent_public_capsules; drop function if exists public.get_public_capsule;

-- RPC: create_early_open_request (Req 7.1 - 7.7, 7.24, 27.39)
create or replace function public.create_early_open_request(
  p_capsule_id uuid,
  p_proposed_open_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_expires_at timestamptz;
  v_request_id uuid;
  v_member record;
begin
  perform app.require_full_user();

  -- Materialize capsule state first
  v_cap := app.materialize_capsule(p_capsule_id);

  select * into v_cap
  from public.capsules
  where id = p_capsule_id
  for update;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id));
  end if;

  if v_cap.kind <> 'group' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('message', 'Early opening is only available for group capsules'));
  end if;

  -- Must be SEALED (Req 7.1)
  if v_cap.status <> 'SEALED' then
    perform app.fail('TT_STATE', jsonb_build_object('status', v_cap.status, 'message', 'Capsule must be sealed to request early opening'));
  end if;

  -- Caller must be on frozen Member_Roster (Req 7.1, 7.2)
  if not exists (
    select 1 from public.capsule_roster_snapshots
    where capsule_id = p_capsule_id and user_id = auth.uid()
  ) then
    perform app.fail('TT_NOT_MEMBER', jsonb_build_object('message', 'Only accepted members on the frozen roster can request early opening'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Proposed date must be in the future (Req 7.3)
  if p_proposed_open_at <= v_now then
    perform app.fail('TT_DATE_PAST', jsonb_build_object('proposed_open_at', p_proposed_open_at, 'now', v_now));
  end if;

  -- Proposed date must be earlier than currently scheduled opening (Req 7.4)
  if p_proposed_open_at >= v_cap.opens_at then
    perform app.fail('TT_DATE_NOT_EARLIER', jsonb_build_object('proposed_open_at', p_proposed_open_at, 'current_opens_at', v_cap.opens_at));
  end if;

  -- Only one pending request per capsule (Req 7.5)
  if exists (
    select 1 from public.early_open_requests
    where capsule_id = p_capsule_id and status = 'PENDING' and v_now < expires_at
  ) then
    perform app.fail('TT_REQUEST_PENDING', jsonb_build_object('capsule_id', p_capsule_id));
  end if;

  -- Expiry is earlier of 7 days (168 h) and proposed opening date (Req 7.6)
  v_expires_at := least(v_now + interval '168 hours', p_proposed_open_at);

  insert into public.early_open_requests (
    capsule_id,
    requested_by,
    proposed_open_at,
    status,
    created_at,
    expires_at,
    demo_scope,
    sandbox_id
  ) values (
    v_cap.id,
    auth.uid(),
    p_proposed_open_at,
    'PENDING',
    v_now,
    v_expires_at,
    v_cap.demo_scope,
    v_cap.sandbox_id
  )
  returning id into v_request_id;

  perform app.audit(
    'early_open.create_request',
    'early_open_requests',
    v_request_id,
    jsonb_build_object(
      'proposed_open_at', p_proposed_open_at,
      'expires_at', v_expires_at
    ),
    null,
    v_cap.sandbox_id
  );

  -- Notify all members on frozen roster, including requester (Req 7.7)
  for v_member in
    select user_id from public.capsule_roster_snapshots where capsule_id = v_cap.id
  loop
    perform app.notify(
      v_member.user_id,
      'early_open_request'::app.notification_type,
      jsonb_build_object(
        'capsule_id', v_cap.id,
        'capsule_title', v_cap.title,
        'request_id', v_request_id,
        'proposed_open_at', p_proposed_open_at,
        'requested_by', auth.uid()
      ),
      'early_open_request:' || v_request_id || ':' || v_member.user_id,
      null,
      null, -- Requester explicitly receives notification (Req 7.7)
      v_cap.sandbox_id
    );
  end loop;

  return jsonb_build_object('ok', true, 'request_id', v_request_id, 'expires_at', v_expires_at);
end $$;

-- RPC: vote_early_open_request (Req 7.9 - 7.17, 7.23, 7.25 - 7.28)
create or replace function public.vote_early_open_request(
  p_request_id uuid,
  p_decision app.vote_decision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.early_open_requests;
  v_cap public.capsules;
  v_now timestamptz;
  v_accept_count int;
  v_roster_count int;
  v_member record;
begin
  perform app.require_full_user();

  if p_decision not in ('accept', 'reject') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'decision', 'message', 'Decision must be accept or reject'));
  end if;

  -- Lock capsule first, then request row (deterministic lock ordering, Req 7.25, 7.26)
  select * into v_req from public.early_open_requests where id = p_request_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('request_id', p_request_id));
  end if;

  select * into v_cap
  from public.capsules
  where id = v_req.capsule_id
  for update;

  select * into v_req
  from public.early_open_requests
  where id = p_request_id
  for update;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Caller must be on frozen Member_Roster (Req 7.10)
  if not exists (
    select 1 from public.capsule_roster_snapshots
    where capsule_id = v_cap.id and user_id = auth.uid()
  ) then
    perform app.fail('TT_NOT_MEMBER', jsonb_build_object('message', 'Only accepted members on the frozen roster can vote'));
  end if;

  -- Request must be PENDING and before expiry (Req 7.12, 7.27)
  if v_req.status <> 'PENDING' or v_now >= v_req.expires_at then
    perform app.fail('TT_REQUEST_CLOSED', jsonb_build_object('status', v_req.status, 'expires_at', v_req.expires_at));
  end if;

  -- Check duplicate vote (Req 7.11)
  if exists (
    select 1 from public.early_open_votes
    where request_id = p_request_id and voter_id = auth.uid()
  ) then
    perform app.fail('TT_DUPLICATE_VOTE', jsonb_build_object('request_id', p_request_id));
  end if;

  -- Record vote
  insert into public.early_open_votes (
    request_id,
    capsule_id,
    voter_id,
    decision,
    voted_at,
    demo_scope,
    sandbox_id
  ) values (
    v_req.id,
    v_cap.id,
    auth.uid(),
    p_decision,
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  );

  perform app.audit(
    'early_open.vote',
    'early_open_votes',
    v_req.id,
    jsonb_build_object('decision', p_decision),
    null,
    v_cap.sandbox_id
  );

  -- Resolution in same database transaction (Req 7.13, 7.14, 7.25)
  if p_decision = 'reject' then
    -- Any reject immediately sets REJECTED and leaves opens_at unchanged (Req 7.13)
    update public.early_open_requests
    set
      status = 'REJECTED',
      closed_at = v_now
    where id = v_req.id
    returning * into v_req;

    perform app.audit('early_open.reject', 'early_open_requests', v_req.id, '{}'::jsonb, null, v_cap.sandbox_id);

    -- Notify roster of rejection outcome (Req 7.15)
    for v_member in
      select user_id from public.capsule_roster_snapshots where capsule_id = v_cap.id
    loop
      perform app.notify(
        v_member.user_id,
        'early_open_outcome'::app.notification_type,
        jsonb_build_object(
          'capsule_id', v_cap.id,
          'capsule_title', v_cap.title,
          'request_id', v_req.id,
          'outcome', 'REJECTED',
          'opens_at', v_cap.opens_at
        ),
        'eor_outcome:' || v_req.id || ':' || v_member.user_id,
        null,
        null,
        v_cap.sandbox_id
      );
    end loop;

  elsif p_decision = 'accept' then
    -- Count accept votes and total roster members
    select count(*) into v_accept_count
    from public.early_open_votes
    where request_id = v_req.id and decision = 'accept';

    select count(*) into v_roster_count
    from public.capsule_roster_snapshots
    where capsule_id = v_cap.id;

    -- Unanimous accept (Req 7.14)
    if v_accept_count = v_roster_count then
      update public.early_open_requests
      set
        status = 'APPROVED',
        closed_at = v_now
      where id = v_req.id
      returning * into v_req;

      -- Enable transaction-scoped exception token for eor_approval (Req 7.28; 0006_integrity_triggers.sql)
      perform private.enable_exception('eor_approval', v_req.id);

      -- Update capsule opens_at to proposed date (the only post-sealing writer, Req 7.28)
      update public.capsules
      set opens_at = v_req.proposed_open_at
      where id = v_cap.id;

      -- Disable transaction-scoped exception token immediately after authorized write
      perform private.disable_exception('eor_approval', v_req.id);

      perform app.audit(
        'early_open.approve',
        'early_open_requests',
        v_req.id,
        jsonb_build_object('new_opens_at', v_req.proposed_open_at),
        null,
        v_cap.sandbox_id
      );

      -- Notify roster of approval outcome (Req 7.15)
      for v_member in
        select user_id from public.capsule_roster_snapshots where capsule_id = v_cap.id
      loop
        perform app.notify(
          v_member.user_id,
          'early_open_outcome'::app.notification_type,
          jsonb_build_object(
            'capsule_id', v_cap.id,
            'capsule_title', v_cap.title,
            'request_id', v_req.id,
            'outcome', 'APPROVED',
            'opens_at', v_req.proposed_open_at
          ),
          'eor_outcome:' || v_req.id || ':' || v_member.user_id,
          null,
          null,
          v_cap.sandbox_id
        );
      end loop;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'status', v_req.status, 'decision', p_decision);
end $$;

-- RPC: get_early_open_status (Req 7.21, 7.22)
create or replace function public.get_early_open_status(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_req public.early_open_requests;
  v_effective_req_status app.eor_status;
  v_now timestamptz;
  v_requester public.profiles;
  v_user_vote app.vote_decision;
  v_accept_count int := 0;
  v_roster_count int := 0;
  v_unvoted jsonb := '[]'::jsonb;
  v_votes_summary jsonb;
begin
  perform app.require_full_user();

  select * into v_cap from public.capsules where id = p_capsule_id;
  if not found then
    return null;
  end if;

  -- Caller must be member of capsule
  if not exists (
    select 1 from public.capsule_members where capsule_id = p_capsule_id and user_id = auth.uid()
  ) then
    return null;
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Latest request for capsule
  select * into v_req
  from public.early_open_requests
  where capsule_id = p_capsule_id
  order by created_at desc
  limit 1;

  if not found then
    return jsonb_build_object('has_request', false);
  end if;

  v_effective_req_status := app.eor_state(v_req);

  select * into v_requester from public.profiles where id = v_req.requested_by;

  -- Check caller's vote
  select decision into v_user_vote
  from public.early_open_votes
  where request_id = v_req.id and voter_id = auth.uid();

  -- Total frozen roster count
  select count(*) into v_roster_count
  from public.capsule_roster_snapshots
  where capsule_id = p_capsule_id;

  -- Unvoted members list (Req 7.21)
  select coalesce(jsonb_agg(row_to_json(u)), '[]'::jsonb) into v_unvoted
  from (
    select crs.user_id, p.handle, p.display_name, p.avatar_path
    from public.capsule_roster_snapshots crs
    join public.profiles p on p.id = crs.user_id
    where crs.capsule_id = p_capsule_id
      and not exists (
        select 1 from public.early_open_votes eov
        where eov.request_id = v_req.id and eov.voter_id = crs.user_id
      )
    order by p.handle asc
  ) u;

  -- Critical Investigation B: Vote tally privacy prior to conclusion (Req 7.21, 7.22)
  -- While PENDING, hide accept_count to prevent disclosing vote choices.
  -- Only reveal accept_count once the request is closed/concluded (APPROVED, REJECTED, EXPIRED).
  if v_effective_req_status = 'PENDING' then
    v_votes_summary := jsonb_build_object(
      'total_roster', v_roster_count,
      'unvoted_count', jsonb_array_length(v_unvoted)
    );
  else
    select count(*) into v_accept_count
    from public.early_open_votes
    where request_id = v_req.id and decision = 'accept';

    v_votes_summary := jsonb_build_object(
      'total_roster', v_roster_count,
      'accept_count', v_accept_count,
      'unvoted_count', jsonb_array_length(v_unvoted)
    );
  end if;

  return jsonb_build_object(
    'has_request', true,
    'request', jsonb_build_object(
      'id', v_req.id,
      'status', v_effective_req_status,
      'raw_status', v_req.status,
      'proposed_open_at', v_req.proposed_open_at,
      'created_at', v_req.created_at,
      'expires_at', v_req.expires_at,
      'closed_at', v_req.closed_at,
      'requested_by_id', v_req.requested_by,
      'requested_by_handle', v_requester.handle,
      'requested_by_name', v_requester.display_name
    ),
    'user_vote', v_user_vote,
    'votes_summary', v_votes_summary,
    'unvoted_members', v_unvoted
  );
end $$;

-- Helper: app.capsule_in_public_output(c): the ONE definition of "this capsule may appear in the public feed and public detail" (Req 14.4 to 14.7, 15.5, 19.12, 27.21).
-- PUBLIC_ON_OPENING, release check done, scope none or showcase, Effective_Status OPENED from app.capsule_state (no scheduler), and at least one contribution that is
-- in Public_Output (app.contribution_in_public_output). The last rule matches app.can_read_capsule_meta (0005), which also needs one Public_Output contribution.
-- Used by list_recent_public_capsules and get_public_capsule below so a listed capsule never 404s on its detail page. Internal: no API role has EXECUTE.
create or replace function app.capsule_in_public_output(c public.capsules)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if c.id is null then
    return false;
  end if;
  return coalesce(
    c.visibility = 'PUBLIC_ON_OPENING'::app.visibility
    and c.public_release_checked_at is not null
    and c.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
    and (app.capsule_state(c)).status = 'OPENED'::app.capsule_status
    and exists (
      select 1 from public.capsule_contributions cc
      where cc.capsule_id = c.id
        and app.contribution_in_public_output(cc)
    ),
    false);
end $$;

revoke all on function app.capsule_in_public_output(public.capsules) from public, anon, authenticated;
-- RPC: list_recent_public_capsules (Req 15.5, 27.21; design lines 617, 2815)
-- Returns narrow public opened capsules. Safe for anonymous callers.
create or replace function public.list_recent_public_capsules(
  p_cursor text default null,
  p_days int default null,
  p_limit int default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_cursor_time timestamptz;
  v_cursor_id uuid;
  v_cursor_json jsonb;
  v_results jsonb;
begin
  -- Validate lookback days if provided
  if p_days is not null and p_days <= 0 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'days', 'message', 'Days must be a positive integer'));
  end if;

  -- Validate and decode keyset cursor if provided
  if p_cursor is not null and btrim(p_cursor) <> '' then
    begin
      v_cursor_json := convert_from(extensions.decode(p_cursor, 'base64'), 'UTF-8')::jsonb;
      v_cursor_time := (v_cursor_json ->> 'opens_at')::timestamptz;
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
      c.id,
      c.title,
      c.description,
      c.kind,
      c.opens_at,
      c.sealed_at,
      (select count(*) from public.capsule_contributions cc
       where cc.capsule_id = c.id
         and app.contribution_in_public_output(cc)
      ) as contribution_count
    from public.capsules c
    where app.capsule_in_public_output(c)
      and c.opens_at is not null
      and (p_days is null or c.opens_at >= clock_timestamp() - (p_days || ' days')::interval)
      and (
        v_cursor_time is null
        or (c.opens_at < v_cursor_time)
        or (c.opens_at = v_cursor_time and c.id < v_cursor_id)
      )
    order by c.opens_at desc, c.id desc
    limit v_limit
  ) r;

  return v_results;
end $$;

-- RPC: get_public_capsule (Req 14.4 to 14.7, 15.5, 27.21; KH-15)
-- Detail of ONE opened capsule that is Public_Output, with its Public_Output contributions. Safe for anonymous callers: it returns no owner id, no consent,
-- moderation or check fields, no sandbox or template data. Authors are public profile fields only (public_profiles semantics: handle, display_name, avatar_path).
-- A capsule that is not visible as Public_Output (private, not yet opened, release check missing, template, sandbox, unknown id) raises the same TT_NOT_FOUND.
-- Effective_Status and the effective sealed_at/opens_at come from app.capsule_state (no scheduler). Contributions are filtered by app.contribution_in_public_output.
create or replace function public.get_public_capsule(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_state app.capsule_state_t;
  v_contributions jsonb;
begin
  select * into v_cap from public.capsules where id = p_capsule_id;
  if found then
    v_state := app.capsule_state(v_cap);
  end if;

  if not found or not app.capsule_in_public_output(v_cap) then

    perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id));
  end if;

  select coalesce(jsonb_agg(x.item order by x.created_at, x.id), '[]'::jsonb) into v_contributions
  from (
    select
      cc.id,
      cc.created_at,
      jsonb_build_object(
        'id', cc.id,
        'content_type', cc.content_type,
        'created_at', cc.created_at,
        'body_text', cp.body_text,
        'image_description', cp.image_description,
        'video_url', cp.video_url,
        'author', jsonb_build_object(
          'handle', pp.handle,
          'display_name', pp.display_name,
          'avatar_path', pp.avatar_path
        )
      ) as item
    from public.capsule_contributions cc
    left join public.contribution_payloads cp on cp.contribution_id = cc.id
    left join public.public_profiles pp on pp.id = cc.author_id
    where cc.capsule_id = v_cap.id
      and app.contribution_in_public_output(cc)
  ) x;

  return jsonb_build_object(
    'capsule', jsonb_build_object(
      'id', v_cap.id,
      'title', v_cap.title,
      'description', v_cap.description,
      'kind', v_cap.kind,
      'created_at', v_cap.created_at,
      'sealed_at', v_state.sealed_at,
      'opens_at', v_state.opens_at
    ),
    'contributions', v_contributions
  );
end $$;

-- Permissions (Req 27.2, 27.38)
revoke all on function public.create_early_open_request(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.create_early_open_request(uuid, timestamptz) to authenticated;

revoke all on function public.vote_early_open_request(uuid, app.vote_decision) from public, anon, authenticated;
grant execute on function public.vote_early_open_request(uuid, app.vote_decision) to authenticated;

revoke all on function public.get_early_open_status(uuid) from public, anon, authenticated;
grant execute on function public.get_early_open_status(uuid) to authenticated;

-- list_recent_public_capsules granted to both anon and authenticated (design line 2815)
revoke all on function public.list_recent_public_capsules(text, int, int) from public, anon, authenticated;
grant execute on function public.list_recent_public_capsules(text, int, int) to anon, authenticated;

-- get_public_capsule granted to both anon and authenticated (public output detail, KH-15)
revoke all on function public.get_public_capsule(uuid) from public, anon, authenticated;
grant execute on function public.get_public_capsule(uuid) to anon, authenticated;
comment on function public.get_public_capsule(uuid) is 'Opened capsule that is Public_Output with its Public_Output contributions and public author fields only. TT_NOT_FOUND otherwise. EXECUTE for anon and authenticated.';
