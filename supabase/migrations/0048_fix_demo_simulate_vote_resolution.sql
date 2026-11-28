-- Purpose: Corrective migration: simulated early-open votes in a Demo_Sandbox never resolved the Early_Open_Request (found 2026-11-26, judge-experience review).
-- Requirements: 20.17 ("record the ... Early_Open_Vote of that Demo_Persona, marked as simulated, applying the validation rules of Requirements 6 and 7
-- evaluated against the Demo_Sandbox's Demo_Clock"), 7.10 to 7.15, 7.25, 7.28; design.md demo RPC table: demo_simulate_vote "delegates to the same internal
-- functions as ... vote_early_open_request with p_actor = persona, p_simulated = true" and returns "every code of the delegated RPC".
-- Rollback: re-run the 0028 definition of public.demo_simulate_vote (restores the defect).
--
-- Defect (0028, public.demo_simulate_vote): the function inserted the persona vote and returned. It applied none of the Requirement 7 rules that
-- public.vote_early_open_request (0017, corrected by 0034) applies: no frozen-roster check, no expiry check on the sandbox clock, a duplicate vote was
-- silently ignored, and, above all, no resolution: a simulated REJECT did not set REJECTED and a vote that completed unanimous acceptance did not set
-- APPROVED or advance opens_at. The request therefore stayed PENDING while the session dashboard reported that every persona had voted.
-- Reproduced on the hosted project in a rolled-back transaction as an anonymous Demo_Session_Identity: demo_start, then demo_simulate_vote for the one
-- pending persona -> request PENDING, 2 votes, roster 3, pending_persona_voter_ids [].
-- private.enable_exception('eor_approval') already anticipates this caller (0006: "demo_simulate_vote: the operator acts for the personas").
--
-- Change: after the existing operator, persona and request checks, the function applies the rules of vote_early_open_request (0034 body) to the persona:
--   * the persona must be on the frozen roster of the capsule (TT_NOT_MEMBER);
--   * the request must be PENDING and the sandbox clock before expires_at (TT_REQUEST_CLOSED);
--   * a second vote of the same persona is rejected (TT_DUPLICATE_VOTE) instead of being ignored;
--   * capsule row, then request row, are locked in the same order as vote_early_open_request;
--   * REJECT closes the request as REJECTED; an ACCEPT that makes the accept count equal the roster count closes it as APPROVED and moves opens_at to
--     proposed_open_at under the transaction-scoped eor_approval token, exactly as vote_early_open_request does;
--   * audit rows and early_open_outcome notifications as in vote_early_open_request (app.notify drops Demo_Persona recipients, Req 20.28).
-- Unchanged: the gate app.require_demo_operator, TT_DEMO_NOT_PERSONA, the YES/NO aliases, the simulated = true flag, sandbox scope, the return shape plus
-- the resulting status. public.vote_early_open_request is not changed. EXECUTE stays anon and authenticated (the operator gate is in the body).
-- Note: the Demo_Template's own operator vote is a separate seed correction (supabase/seed/template.sql); without it the operator, who is on the roster,
-- still has to vote before an ACCEPT can become unanimous.

create or replace function public.demo_simulate_vote(
  p_sandbox_id uuid,
  p_request_id uuid,
  p_persona_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.demo_sandboxes;
  r public.early_open_requests;
  c public.capsules;
  prof public.profiles;
  v_dec app.vote_decision;
  v_now timestamptz;
  v_accept_count int;
  v_roster_count int;
  v_member record;
begin
  perform app.require_demo_operator(p_sandbox_id);

  select * into s from public.demo_sandboxes where id = p_sandbox_id;
  v_now := s.clock_at;

  select * into prof from public.profiles where id = p_persona_id;
  if not found or prof.kind <> 'demo_persona' then
    perform app.fail('TT_DEMO_NOT_PERSONA', jsonb_build_object('persona_id', p_persona_id));
  end if;

  -- The enum app.vote_decision is ACCEPT/REJECT; YES and NO are accepted as aliases.
  v_dec := case upper(coalesce(p_decision, ''))
             when 'ACCEPT' then 'ACCEPT'::app.vote_decision
             when 'YES' then 'ACCEPT'::app.vote_decision
             when 'REJECT' then 'REJECT'::app.vote_decision
             when 'NO' then 'REJECT'::app.vote_decision
             else null
           end;
  if v_dec is null then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'decision'));
  end if;

  -- The request must belong to this sandbox (any status here; the state check follows under the locks).
  select * into r from public.early_open_requests
  where id = p_request_id and sandbox_id = p_sandbox_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'request_not_found'));
  end if;

  -- Lock capsule first, then request row (same order as vote_early_open_request, Req 7.25, 7.26)
  select * into c from public.capsules where id = r.capsule_id for update;
  select * into r from public.early_open_requests where id = p_request_id for update;

  -- The persona must be on the frozen Member_Roster (Req 7.10)
  if not exists (
    select 1 from public.capsule_roster_snapshots
    where capsule_id = c.id and user_id = p_persona_id
  ) then
    perform app.fail('TT_NOT_MEMBER', jsonb_build_object('message', 'Only accepted members on the frozen roster can vote'));
  end if;

  -- Request must be PENDING and before expiry on the Demo_Clock (Req 7.12, 7.27, 20.11)
  if r.status <> 'PENDING' or v_now >= r.expires_at then
    perform app.fail('TT_REQUEST_CLOSED', jsonb_build_object('status', r.status, 'expires_at', r.expires_at));
  end if;

  -- One vote per member (Req 7.11)
  if exists (
    select 1 from public.early_open_votes
    where request_id = r.id and voter_id = p_persona_id
  ) then
    perform app.fail('TT_DUPLICATE_VOTE', jsonb_build_object('request_id', r.id));
  end if;

  insert into public.early_open_votes (
    request_id, capsule_id, voter_id, decision, voted_at, simulated, demo_scope, sandbox_id
  ) values (
    r.id, r.capsule_id, p_persona_id, v_dec, v_now, true, 'sandbox', p_sandbox_id
  );

  perform app.audit('early_open.vote', 'early_open_votes', r.id, jsonb_build_object('decision', v_dec, 'simulated', true), null, p_sandbox_id);

  -- Resolution in the same transaction (Req 7.13, 7.14, 7.25), as in vote_early_open_request
  if v_dec = 'REJECT' then
    update public.early_open_requests
    set status = 'REJECTED', closed_at = v_now
    where id = r.id
    returning * into r;

    perform app.audit('early_open.reject', 'early_open_requests', r.id, '{}'::jsonb, null, p_sandbox_id);

    for v_member in
      select user_id from public.capsule_roster_snapshots where capsule_id = c.id
    loop
      perform app.notify(
        v_member.user_id,
        'early_open_outcome'::app.notification_type,
        jsonb_build_object('capsule_id', c.id, 'capsule_title', c.title, 'request_id', r.id, 'outcome', 'REJECTED', 'opens_at', c.opens_at),
        'eor_outcome:' || r.id || ':' || v_member.user_id,
        null,
        null,
        p_sandbox_id
      );
    end loop;
  else
    select count(*) into v_accept_count
    from public.early_open_votes
    where request_id = r.id and decision = 'ACCEPT';

    select count(*) into v_roster_count
    from public.capsule_roster_snapshots
    where capsule_id = c.id;

    if v_accept_count = v_roster_count then
      update public.early_open_requests
      set status = 'APPROVED', closed_at = v_now
      where id = r.id
      returning * into r;

      -- Transaction-scoped exception token (0006; the sandbox branch admits the owner of the active sandbox), then the only post-sealing write (Req 7.28)
      perform private.enable_exception('eor_approval', r.id);
      update public.capsules set opens_at = r.proposed_open_at where id = c.id;
      perform private.disable_exception('eor_approval', r.id);

      perform app.audit('early_open.approve', 'early_open_requests', r.id, jsonb_build_object('new_opens_at', r.proposed_open_at), null, p_sandbox_id);

      for v_member in
        select user_id from public.capsule_roster_snapshots where capsule_id = c.id
      loop
        perform app.notify(
          v_member.user_id,
          'early_open_outcome'::app.notification_type,
          jsonb_build_object('capsule_id', c.id, 'capsule_title', c.title, 'request_id', r.id, 'outcome', 'APPROVED', 'opens_at', r.proposed_open_at),
          'eor_outcome:' || r.id || ':' || v_member.user_id,
          null,
          null,
          p_sandbox_id
        );
      end loop;
    end if;
  end if;

  return jsonb_build_object('success', true, 'simulated', true, 'status', r.status);
end $$;

revoke all on function public.demo_simulate_vote(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.demo_simulate_vote(uuid, uuid, uuid, text) to anon, authenticated;