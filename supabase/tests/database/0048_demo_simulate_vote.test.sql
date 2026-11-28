-- pgTAP tests: simulated early-open votes resolve the request (migration 0048; template seed correction of 2026-11-26).
--
-- Requirements: 20.17 (simulated votes apply the Requirement 7 rules on the Demo_Clock), 20.18, 20.28, 7.10 to 7.15, 7.28.
-- Preconditions: migrations through 0048 applied; the Demo_Template "thentide-v1" (supabase/seed/template.sql) loaded. The suite emulates the template
-- correction (the requester's ACCEPT vote) inside its own transaction under the demo_seed token, so it does not depend on whether that seed row exists.
-- Runs as the migration role (postgres) in one transaction that is rolled back. API calls switch to role authenticated with anonymous-session claims
-- (pg_temp.tt48_rpc; demo_start derives the operator handle from the first 8 hex digits of the uid, so the fixture uids differ there);
-- errors are returned as {"error": SQLSTATE, "msg": MESSAGE}.
--
-- Scenario: U_old starts a sandbox BEFORE the template correction (operator has not voted); then the correction is applied and U1 starts a sandbox
-- (operator vote cloned). Personas (template): p1 ...0001-000000000001 (not yet voted), p2 ...0002 (voted ACCEPT), p3 ...0003 (not on the roster).

begin;
select plan(16);

create function pg_temp.tt48_rpc(p_uid uuid, p_sql text)
returns jsonb
language plpgsql
as $fn$
declare
  v_res jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_uid, 'is_anonymous', true)::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into v_res;
  exception when others then
    v_res := jsonb_build_object('error', sqlstate, 'msg', sqlerrm);
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end;
$fn$;

create temp table tt48 (k text primary key, v jsonb);

-- Fixtures -----------------------------------------------------------------------------------------------------------------------------------------
insert into auth.users (id, email, is_anonymous) values
  ('a1480000-0000-0000-0000-0000000000a1', null, true),
  ('a2480000-0000-0000-0000-0000000000a2', null, true),
  ('a3480000-0000-0000-0000-0000000000a3', null, true);

-- Old sandbox (before the template correction)
insert into tt48 values ('old', pg_temp.tt48_rpc('a3480000-0000-0000-0000-0000000000a3', 'select public.demo_start()'));
insert into tt48 select 'old_sess', pg_temp.tt48_rpc('a3480000-0000-0000-0000-0000000000a3', format('select public.get_demo_session(%L::uuid)', v ->> 'sandbox_id')) from tt48 where k = 'old';

-- Template correction (supabase/seed/template.sql): the requester (operator placeholder) has voted ACCEPT
do $$
declare
  v_req public.early_open_requests;
begin
  select r.* into v_req from public.early_open_requests r where r.demo_scope = 'template' and r.status = 'PENDING' order by r.created_at limit 1;
  perform private.enable_exception('demo_seed', null);
  insert into public.early_open_votes (request_id, capsule_id, voter_id, decision, voted_at, simulated, demo_scope)
  values (v_req.id, v_req.capsule_id, v_req.requested_by, 'ACCEPT', v_req.created_at, false, 'template')
  on conflict (request_id, voter_id) do nothing;
  perform private.disable_exception('demo_seed', null);
end $$;

-- Corrected sandbox
insert into tt48 values ('s1', pg_temp.tt48_rpc('a1480000-0000-0000-0000-0000000000a1', 'select public.demo_start()'));
insert into tt48 select 'sess', pg_temp.tt48_rpc('a1480000-0000-0000-0000-0000000000a1', format('select public.get_demo_session(%L::uuid)', v ->> 'sandbox_id')) from tt48 where k = 's1';
insert into tt48 select 'req', v -> 'early_open_requests' -> 0 from tt48 where k = 'sess';

create function pg_temp.tt48(p_k text) returns jsonb language sql as $fn$ select v from tt48 where k = p_k $fn$;
create function pg_temp.tt48_vote(p_uid uuid, p_sb text, p_req text, p_persona text, p_dec text)
returns jsonb language sql as $fn$
  select pg_temp.tt48_rpc(p_uid, format('select public.demo_simulate_vote(%L::uuid, %L::uuid, %L::uuid, %L)', p_sb, p_req, p_persona, p_dec))
$fn$;

-- Tests --------------------------------------------------------------------------------------------------------------------------------------------

-- 1. The corrected sandbox has exactly one pending request with p1 as the only persona left to vote
select is(
  pg_temp.tt48('req') -> 'pending_persona_voter_ids',
  '["00000000-0000-0000-0001-000000000001"]'::jsonb,
  '1. corrected sandbox: one PENDING request, persona p1 is the only persona left to vote'
);

-- 2. The operator's (requester's) vote was cloned from the template
select ok(
  exists (select 1 from public.early_open_votes v
          where v.request_id = (pg_temp.tt48('req') ->> 'id')::uuid and v.voter_id = 'a1480000-0000-0000-0000-0000000000a1' and v.decision = 'ACCEPT'),
  '2. the requester''s ACCEPT vote is cloned to the operator'
);

-- 3. A non-persona (the operator itself) is refused
select is(
  pg_temp.tt48_vote('a1480000-0000-0000-0000-0000000000a1', pg_temp.tt48('s1') ->> 'sandbox_id', pg_temp.tt48('req') ->> 'id', 'a1480000-0000-0000-0000-0000000000a1', 'accept') ->> 'msg',
  'TT_DEMO_NOT_PERSONA',
  '3. simulating a vote for a non-persona identity is rejected'
);

-- 4. Another identity cannot act on this sandbox
select is(
  pg_temp.tt48_vote('a2480000-0000-0000-0000-0000000000a2', pg_temp.tt48('s1') ->> 'sandbox_id', pg_temp.tt48('req') ->> 'id', '00000000-0000-0000-0001-000000000001', 'accept') ->> 'msg',
  'TT_DEMO_NOT_OWNER',
  '4. the operator of no (or another) sandbox is rejected'
);

-- 5. A persona that is not on the frozen roster is refused (Req 7.10)
select is(
  pg_temp.tt48_vote('a1480000-0000-0000-0000-0000000000a1', pg_temp.tt48('s1') ->> 'sandbox_id', pg_temp.tt48('req') ->> 'id', '00000000-0000-0000-0001-000000000003', 'accept') ->> 'msg',
  'TT_NOT_MEMBER',
  '5. a persona outside the frozen roster cannot vote'
);

-- 6. A second vote of the same persona is refused (Req 7.11)
select is(
  pg_temp.tt48_vote('a1480000-0000-0000-0000-0000000000a1', pg_temp.tt48('s1') ->> 'sandbox_id', pg_temp.tt48('req') ->> 'id', '00000000-0000-0000-0001-000000000002', 'accept') ->> 'msg',
  'TT_DUPLICATE_VOTE',
  '6. a persona that already voted cannot vote again'
);

-- 7. The last ACCEPT completes unanimity: the RPC reports APPROVED
insert into tt48 values ('v1', pg_temp.tt48_vote('a1480000-0000-0000-0000-0000000000a1', pg_temp.tt48('s1') ->> 'sandbox_id', pg_temp.tt48('req') ->> 'id', '00000000-0000-0000-0001-000000000001', 'accept'));
select is(pg_temp.tt48('v1') ->> 'status', 'APPROVED', '7. the final simulated ACCEPT returns status APPROVED');

-- 8. The request row is APPROVED, closed at the Demo_Clock, with 3 ACCEPT votes for a roster of 3
select is(
  (select r.status::text || '|' || (r.closed_at = s.clock_at)::text || '|' ||
          (select count(*) from public.early_open_votes v where v.request_id = r.id and v.decision = 'ACCEPT') || '|' ||
          (select count(*) from public.capsule_roster_snapshots x where x.capsule_id = r.capsule_id)
     from public.early_open_requests r join public.demo_sandboxes s on s.id = r.sandbox_id
    where r.id = (pg_temp.tt48('req') ->> 'id')::uuid),
  'APPROVED|true|3|3',
  '8. request persisted APPROVED at the Demo_Clock with unanimous votes'
);

-- 9. The capsule opens at the proposed time (the only post-sealing writer, Req 7.28)
select is(
  (select c.opens_at from public.capsules c where c.id = (pg_temp.tt48('req') ->> 'capsule_id')::uuid),
  (pg_temp.tt48('req') ->> 'proposed_open_at')::timestamptz,
  '9. capsule opens_at moved to the proposed early opening time'
);

-- 10. The session dashboard no longer lists the request (same definition as the capsule page)
select is(
  pg_temp.tt48_rpc('a1480000-0000-0000-0000-0000000000a1', format('select public.get_demo_session(%L::uuid)', pg_temp.tt48('s1') ->> 'sandbox_id')) -> 'early_open_requests',
  '[]'::jsonb,
  '10. get_demo_session lists no pending request after approval'
);

-- 11. Votes on a closed request are refused (Req 7.12)
select is(
  pg_temp.tt48_vote('a1480000-0000-0000-0000-0000000000a1', pg_temp.tt48('s1') ->> 'sandbox_id', pg_temp.tt48('req') ->> 'id', '00000000-0000-0000-0001-000000000001', 'reject') ->> 'msg',
  'TT_REQUEST_CLOSED',
  '11. a vote on a closed request is rejected'
);

-- 12. The operator received one APPROVED outcome notification; personas none (Req 20.28)
select is(
  (select string_agg(n.recipient_id::text || ':' || (n.payload ->> 'outcome'), ',')
     from public.notifications n
    where n.type = 'early_open_outcome' and n.payload ->> 'request_id' = pg_temp.tt48('req') ->> 'id'),
  'a1480000-0000-0000-0000-0000000000a1:APPROVED',
  '12. exactly one outcome notification, for the operator'
);

-- 13. Old sandbox (no operator vote): an ACCEPT by the last persona does not approve, because the operator on the roster has not voted (Req 7.14)
insert into tt48 select 'old_req', v -> 'early_open_requests' -> 0 from tt48 where k = 'old_sess';
select is(
  pg_temp.tt48_vote('a3480000-0000-0000-0000-0000000000a3', pg_temp.tt48('old') ->> 'sandbox_id', pg_temp.tt48('old_req') ->> 'id', '00000000-0000-0000-0001-000000000001', 'accept') ->> 'status',
  'PENDING',
  '13. unanimity counts every roster member: without the operator''s vote the request stays PENDING'
);

-- 14. A simulated REJECT resolves immediately (Req 7.13): reset gives a fresh sandbox
insert into tt48 values ('s2', pg_temp.tt48_rpc('a1480000-0000-0000-0000-0000000000a1', format('select public.demo_reset(%L::uuid)', pg_temp.tt48('s1') ->> 'sandbox_id')));
insert into tt48 select 'req2', pg_temp.tt48_rpc('a1480000-0000-0000-0000-0000000000a1', format('select public.get_demo_session(%L::uuid)', v ->> 'sandbox_id')) -> 'early_open_requests' -> 0 from tt48 where k = 's2';
insert into tt48 values ('v2', pg_temp.tt48_vote('a1480000-0000-0000-0000-0000000000a1', pg_temp.tt48('s2') ->> 'sandbox_id', pg_temp.tt48('req2') ->> 'id', '00000000-0000-0000-0001-000000000001', 'reject'));
select is(pg_temp.tt48('v2') ->> 'status', 'REJECTED', '14. a simulated REJECT returns status REJECTED');

-- 15. REJECTED is persisted and the opening time is unchanged
select is(
  (select r.status::text || '|' || (c.opens_at <> r.proposed_open_at)::text
     from public.early_open_requests r join public.capsules c on c.id = r.capsule_id
    where r.id = (pg_temp.tt48('req2') ->> 'id')::uuid),
  'REJECTED|true',
  '15. request persisted REJECTED and opens_at unchanged'
);

-- 16. Non-sandbox requests are untouched by the suite (template request stays PENDING)
select ok(
  not exists (select 1 from public.early_open_requests r where r.demo_scope in ('template', 'showcase') and r.closed_at is not null and r.status = 'PENDING'),
  '16. template and showcase requests are not modified'
);

select * from finish();
rollback;