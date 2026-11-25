-- Purpose: Corrective migration: early-opening votes compared the enum app.vote_decision with lower-case literals (found 2026-11-23, remote pgTAP remediation).
-- Requirements: 7.9, 7.10, 7.11, 7.12, 7.13, 7.22 (vote on an Early_Open_Request; status with accept_count once closed).
-- Rollback: re-run the 0017 definitions of public.vote_early_open_request and public.get_early_open_status (restores the defect).
--
-- Defect (0017): app.vote_decision is the enum ('ACCEPT', 'REJECT') (0001). public.vote_early_open_request(uuid, app.vote_decision) checks
-- "p_decision not in ('accept', 'reject')", "p_decision = 'reject'", "p_decision = 'accept'" and counts "decision = 'accept'"; public.get_early_open_status
-- counts "decision = 'accept'" for a closed request. Each lower-case literal is cast to app.vote_decision at run time and raises 22P02 (invalid input
-- value for enum app.vote_decision: "accept"), so EVERY vote failed, whatever the caller sent, and the status of a closed request failed too.
-- Confirmed remotely in a rolled-back transaction as role authenticated (0017_early_opening.test.sql, assertions 9 to 13).
--
-- Change: the five literals become 'ACCEPT' and 'REJECT'. Everything else is the 0017 body verbatim (no later migration redefines either function): roster check,
-- duplicate-vote check, single-REJECT resolution, unanimous-ACCEPT resolution with the exception token, notifications, audit, the hidden accept_count while
-- PENDING. CREATE OR REPLACE keeps owner and ACL; the revoke/grant pairs restate 0017 exactly (EXECUTE for authenticated only).
--
-- NOT fixed here (client, outside this database remediation): src/features/earlyOpen/earlyOpenApi.ts sends p_decision 'accept' | 'reject'; PostgREST
-- casts it to app.vote_decision and the call fails with 22P02 before the function runs. The client must send 'ACCEPT' | 'REJECT' (and read user_vote /
-- decision as upper case).

-- 1. public.vote_early_open_request (body of 0017) --------------------------------------------------------------------------------------------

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

  if p_decision not in ('ACCEPT', 'REJECT') then -- 0034: enum labels are upper case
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
  if p_decision = 'REJECT' then -- 0034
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

  elsif p_decision = 'ACCEPT' then -- 0034
    -- Count accept votes and total roster members
    select count(*) into v_accept_count
    from public.early_open_votes
    where request_id = v_req.id and decision = 'ACCEPT'; -- 0034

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

-- 2. public.get_early_open_status (body of 0017) ----------------------------------------------------------------------------------------------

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
    where request_id = v_req.id and decision = 'ACCEPT'; -- 0034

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

-- Grants restated exactly as in 0017
revoke all on function public.vote_early_open_request(uuid, app.vote_decision) from public, anon, authenticated;
grant execute on function public.vote_early_open_request(uuid, app.vote_decision) to authenticated;
revoke all on function public.get_early_open_status(uuid) from public, anon, authenticated;
grant execute on function public.get_early_open_status(uuid) to authenticated;
