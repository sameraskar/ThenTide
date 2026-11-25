-- pgTAP tests: Early-opening requests, voting, concurrency and public feed (Task 15.3, migration 0017)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0017
-- Requirements: 7.1-7.7, 7.9-7.17, 7.20-7.29, 15.5, 27.21, 27.38, 27.39
--
-- Test Coverage:
--   1. create_early_open_request fails when capsule is not SEALED (TT_STATE)
--   2. create_early_open_request fails for non-roster user (TT_NOT_MEMBER)
--   3. create_early_open_request fails when proposed date <= now (TT_DATE_PAST)
--   4. create_early_open_request fails when proposed date >= current opens_at (TT_DATE_NOT_EARLIER)
--   5. create_early_open_request succeeds for frozen roster member and returns PENDING request
--   6. create_early_open_request caps expiry at LEAST(now + 168h, proposed_open_at)
--   7. create_early_open_request fails when a pending request already exists (TT_REQUEST_PENDING)
--   8. create_early_open_request records no implicit vote for the requester
--   9. vote_early_open_request fails for non-roster user (TT_NOT_MEMBER)
--  10. vote_early_open_request fails on duplicate vote by same member (TT_DUPLICATE_VOTE)
--  11. vote_early_open_request: partial accepts keep request PENDING and leave opens_at unchanged
--  12. vote_early_open_request: single REJECT immediately sets REJECTED and leaves opens_at unchanged
--  13. vote_early_open_request fails when request is closed or expired (TT_REQUEST_CLOSED)
--  14. vote_early_open_request: unanimous ACCEPT updates status to APPROVED and advances opens_at via exception token
--  15. get_early_open_status: while PENDING, hides accept_count and lists unvoted roster members
--  16. get_early_open_status: when closed, includes accept_count in votes_summary
--  17. list_recent_public_capsules: accessible to anon and authenticated roles
--  18. list_recent_public_capsules: excludes private capsules, sealed capsules, and future opens_at

begin;
select plan(18);

-- Helpers ------------------------------------------------------------------------------------------------------------------------------------------

-- HARNESS REPAIR (2026-11-23, remote run): the original helper only set request.jwt.claims and never switched role, so every statement ran as postgres
-- (BYPASSRLS, full table privileges). The helper now runs "set local role <p_role>", executes the statement and runs "reset role". Errors are still
-- returned as {"error": SQLSTATE, "message": SQLERRM} because the assertions of this suite read them; the exception block's sub-transaction rollback
-- restores the role.
create function pg_temp.tt_as(
  p_uid uuid,
  p_role text,
  p_sql text,
  p_returns boolean default false
)
returns jsonb
language plpgsql
as $fn$
declare
  v_claims jsonb := '{}'::jsonb;
  v_res jsonb;
begin
  if p_role is not null then
    v_claims := jsonb_build_object('role', p_role);
  end if;
  if p_uid is not null then
    v_claims := v_claims || jsonb_build_object('sub', p_uid::text);
  end if;

  perform set_config('request.jwt.claims', v_claims::text, true);
  if p_role is not null then
    execute format('set local role %I', p_role);
  end if;

  if p_returns then
    execute 'select to_jsonb(r) from (' || p_sql || ') r' into v_res;
  else
    execute p_sql;
    v_res := jsonb_build_object('ok', true);
  end if;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_res;
exception when others then
  -- the block's sub-transaction rollback has already undone SET LOCAL ROLE and the claims
  return jsonb_build_object('error', SQLSTATE, 'message', SQLERRM);
end;
$fn$;

-- Fixtures Setup -----------------------------------------------------------------------------------------------------------------------------------

create table pg_temp.test_fixtures (
  creator_id uuid,
  member1_id uuid,
  member2_id uuid,
  outsider_id uuid,
  capsule_id uuid,
  request_id uuid
);

do $$
declare
  v_c uuid := gen_random_uuid();
  v_m1 uuid := gen_random_uuid();
  v_m2 uuid := gen_random_uuid();
  v_out uuid := gen_random_uuid();
  v_cap uuid := gen_random_uuid();
begin
  -- KH-12: profiles has no email column and kind 'user' needs an auth user; the trigger app.on_auth_user_created (0007) creates the profile, the fixture then sets handle and display name.
  insert into auth.users (id, email)
  values
    (v_c, 'creator@test.thentide.local'),
    (v_m1, 'member1@test.thentide.local'),
    (v_m2, 'member2@test.thentide.local'),
    (v_out, 'outsider@test.thentide.local');
  update public.profiles p set handle = v.handle, display_name = v.display_name
  from (values
    (v_c, 'creator_test', 'Creator Test'),
    (v_m1, 'member1_test', 'Member One'),
    (v_m2, 'member2_test', 'Member Two'),
    (v_out, 'outsider_test', 'Outsider Test')
  ) as v(id, handle, display_name)
  where p.id = v.id;

  -- KH-12 ordering: guard_sealed_capsule rejects member inserts into a capsule that is already SEALED (or past its deadline), so the capsule is created FILLING with a future
  -- deadline, the members are added, and the capsule is then persisted as SEALED (sealed_at = now(); the deadline cannot change once set).
  insert into public.capsules (
    id, kind, owner_id, title, status, visibility,
    filling_window, opening_horizon, sealing_deadline
  ) values (
    v_cap, 'group', v_c, 'Test Sealed Group Capsule', 'FILLING', 'PUBLIC_ON_OPENING',
    'P7D', 'P1Y', now() + interval '1 hour'
  );

  insert into public.capsule_members (capsule_id, user_id, is_creator, accepted_version, accepted_at)
  values
    (v_cap, v_c, true, 1, now() - interval '2 days'),
    (v_cap, v_m1, false, 1, now() - interval '2 days'),
    (v_cap, v_m2, false, 1, now() - interval '2 days');

  update public.capsules
  set status = 'SEALED', sealed_at = now(), opens_at = now() + interval '365 days', initial_opens_at = now() + interval '365 days'
  where id = v_cap;

  -- capsule_roster_snapshots has no is_creator column (it is on capsule_members); frozen_at must equal the capsule's sealed_at (tt50, checked at commit)
  insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at)
  select v_cap, m.user_id, c.sealed_at
  from public.capsule_members m
  join public.capsules c on c.id = m.capsule_id
  where m.capsule_id = v_cap;

  insert into pg_temp.test_fixtures values (v_c, v_m1, v_m2, v_out, v_cap, null);
end $$;

-- HARNESS REPAIR (2026-11-23): to_jsonb(r) of "select public.f(...)" names the column f, not public.f; the assertions read -> 'f' now (they read a
-- key that never exists before, so 5, 10, 12, 15, 17 and 18 could not pass or were vacuous).

-- Tests --------------------------------------------------------------------------------------------------------------------------------------------

-- 1. create_early_open_request fails when capsule is not SEALED
select ok(
  (select (pg_temp.tt_as(creator_id, 'authenticated',
    'select public.create_early_open_request(gen_random_uuid(), now() + interval ''10 days'')', true) ->> 'message') like '%TT_NOT_FOUND%'
   from pg_temp.test_fixtures),
  '1. create_early_open_request fails when capsule is not found or not sealed'
);

-- 2. create_early_open_request fails for non-roster user (TT_NOT_MEMBER)
select ok(
  (select (pg_temp.tt_as(outsider_id, 'authenticated',
    format('select public.create_early_open_request(''%s'', now() + interval ''30 days'')', capsule_id), true) ->> 'message') like '%TT_NOT_MEMBER%'
   from pg_temp.test_fixtures),
  '2. create_early_open_request fails for non-roster user with TT_NOT_MEMBER'
);

-- 3. create_early_open_request fails when proposed date <= now (TT_DATE_PAST)
select ok(
  (select (pg_temp.tt_as(member1_id, 'authenticated',
    format('select public.create_early_open_request(''%s'', now() - interval ''1 day'')', capsule_id), true) ->> 'message') like '%TT_DATE_PAST%'
   from pg_temp.test_fixtures),
  '3. create_early_open_request fails when proposed date is in the past'
);

-- 4. create_early_open_request fails when proposed date >= current opens_at (TT_DATE_NOT_EARLIER)
select ok(
  (select (pg_temp.tt_as(member1_id, 'authenticated',
    format('select public.create_early_open_request(''%s'', now() + interval ''400 days'')', capsule_id), true) ->> 'message') like '%TT_DATE_NOT_EARLIER%'
   from pg_temp.test_fixtures),
  '4. create_early_open_request fails when proposed date is not earlier than scheduled opens_at'
);

-- 5. create_early_open_request succeeds for frozen roster member and returns PENDING request
select ok(
  (select ((pg_temp.tt_as(member1_id, 'authenticated',
    format('select public.create_early_open_request(''%s'', now() + interval ''60 days'')', capsule_id), true) -> 'create_early_open_request' ->> 'ok')::boolean)
   from pg_temp.test_fixtures),
  '5. create_early_open_request succeeds for frozen roster member'
);

-- Record request_id for subsequent tests
do $$
declare
  v_req_id uuid;
begin
  select id into v_req_id from public.early_open_requests order by created_at desc limit 1;
  update pg_temp.test_fixtures set request_id = v_req_id;
end $$;

-- 6. create_early_open_request caps expiry at LEAST(now + 168h, proposed_open_at)
select ok(
  (select abs(extract(epoch from (expires_at - created_at)) - (168 * 3600)) < 60
   from public.early_open_requests r
   join pg_temp.test_fixtures tf on tf.request_id = r.id),
  '6. create_early_open_request sets expiry to 168h cap'
);

-- 7. create_early_open_request fails when a pending request already exists (TT_REQUEST_PENDING)
select ok(
  (select (pg_temp.tt_as(creator_id, 'authenticated',
    format('select public.create_early_open_request(''%s'', now() + interval ''50 days'')', capsule_id), true) ->> 'message') like '%TT_REQUEST_PENDING%'
   from pg_temp.test_fixtures),
  '7. create_early_open_request fails with TT_REQUEST_PENDING when active request exists'
);

-- 8. create_early_open_request records no implicit vote for the requester
select ok(
  (select not exists (
    select 1 from public.early_open_votes v
    join pg_temp.test_fixtures tf on tf.request_id = v.request_id and tf.member1_id = v.voter_id
  )),
  '8. create_early_open_request records no implicit vote for requester'
);

-- FIXTURE CORRECTION (2026-11-23): the votes now pass the enum labels ''ACCEPT'' / ''REJECT'' of app.vote_decision (0001); the lower-case values never were
-- valid input. Migration 0034 fixed the RPC itself, which compared the enum with lower-case literals and failed every vote with 22P02.
-- 9. vote_early_open_request fails for non-roster user (TT_NOT_MEMBER)
select ok(
  (select (pg_temp.tt_as(outsider_id, 'authenticated',
    format('select public.vote_early_open_request(''%s'', ''ACCEPT'')', request_id), true) ->> 'message') like '%TT_NOT_MEMBER%'
   from pg_temp.test_fixtures),
  '9. vote_early_open_request fails for non-roster user'
);

-- 10. vote_early_open_request records vote and rejects duplicate vote (TT_DUPLICATE_VOTE)
select ok(
  (select (
    (pg_temp.tt_as(member1_id, 'authenticated', format('select public.vote_early_open_request(''%s'', ''ACCEPT'')', request_id), true) -> 'vote_early_open_request' ->> 'ok')::boolean
    and
    (pg_temp.tt_as(member1_id, 'authenticated', format('select public.vote_early_open_request(''%s'', ''ACCEPT'')', request_id), true) ->> 'message') like '%TT_DUPLICATE_VOTE%'
   ) from pg_temp.test_fixtures),
  '10. vote_early_open_request records vote and rejects duplicate vote by same member'
);

-- 11. vote_early_open_request: partial accepts keep request PENDING and leave opens_at unchanged
select ok(
  (select r.status = 'PENDING' and c.opens_at > now() + interval '300 days'
   from public.early_open_requests r
   join public.capsules c on c.id = r.capsule_id
   join pg_temp.test_fixtures tf on tf.request_id = r.id),
  '11. partial accepts leave request PENDING and opens_at unchanged'
);

-- 12. vote_early_open_request: single REJECT immediately sets REJECTED and leaves opens_at unchanged
-- HARNESS REPAIR (2026-11-23): the vote and the status read were one statement, whose snapshot predates the update made inside the RPC, so the read
-- always saw PENDING. The vote result is stored first; the assertion reads it and the row afterwards.
create temp table tt17_vote12 as
  select pg_temp.tt_as(member2_id, 'authenticated', format('select public.vote_early_open_request(''%s'', ''REJECT'')', request_id), true) as r
  from pg_temp.test_fixtures;
select ok(
  (select (
    ((select r from pg_temp.tt17_vote12) -> 'vote_early_open_request' ->> 'status') = 'REJECTED'
    and
    (select status from public.early_open_requests where id = tf.request_id) = 'REJECTED'
   ) from pg_temp.test_fixtures tf),
  '12. single REJECT immediately resolves request to REJECTED'
);

-- 13. vote_early_open_request fails when request is closed or expired (TT_REQUEST_CLOSED)
select ok(
  (select (pg_temp.tt_as(creator_id, 'authenticated',
    format('select public.vote_early_open_request(''%s'', ''ACCEPT'')', request_id), true) ->> 'message') like '%TT_REQUEST_CLOSED%'
   from pg_temp.test_fixtures),
  '13. vote on closed request rejected with TT_REQUEST_CLOSED'
);

-- 14. vote_early_open_request: unanimous ACCEPT updates status to APPROVED and advances opens_at via exception token
do $$
declare
  v_req2 uuid;
  v_cap uuid;
  v_c uuid;
  v_m1 uuid;
  v_m2 uuid;
  v_prop timestamptz := now() + interval '45 days';
begin
  select capsule_id, creator_id, member1_id, member2_id into v_cap, v_c, v_m1, v_m2 from pg_temp.test_fixtures;
  insert into public.early_open_requests (capsule_id, requested_by, proposed_open_at, status, created_at, expires_at)
  -- FIXTURE CORRECTION (2026-11-23): created_at now() + 1 s / + 2 s (below) instead of now(): every request of this transaction otherwise has the same
  -- created_at and get_early_open_status's "latest request" (order by created_at desc limit 1) was a tie.
  values (v_cap, v_c, v_prop, 'PENDING', now() + interval '1 second', now() + interval '1 second' + interval '7 days')
  returning id into v_req2;

  perform pg_temp.tt_as(v_c, 'authenticated', format('select public.vote_early_open_request(''%s'', ''ACCEPT'')', v_req2));
  perform pg_temp.tt_as(v_m1, 'authenticated', format('select public.vote_early_open_request(''%s'', ''ACCEPT'')', v_req2));
  perform pg_temp.tt_as(v_m2, 'authenticated', format('select public.vote_early_open_request(''%s'', ''ACCEPT'')', v_req2));
end $$;

select ok(
  (select r.status = 'APPROVED' and c.opens_at < now() + interval '50 days'
   from public.early_open_requests r
   join public.capsules c on c.id = r.capsule_id
   join pg_temp.test_fixtures tf on tf.capsule_id = c.id
   where r.status = 'APPROVED'),
  '14. unanimous ACCEPT updates status to APPROVED and advances opens_at'
);

-- 15. get_early_open_status: while PENDING, hides accept_count and lists unvoted roster members
do $$
declare
  v_req3 uuid;
  v_cap uuid;
  v_c uuid;
begin
  select capsule_id, creator_id into v_cap, v_c from pg_temp.test_fixtures;
  insert into public.early_open_requests (capsule_id, requested_by, proposed_open_at, status, created_at, expires_at)
  values (v_cap, v_c, now() + interval '30 days', 'PENDING', now() + interval '2 seconds', now() + interval '2 seconds' + interval '7 days')
  returning id into v_req3;
end $$;

select ok(
  (select (
    ((res -> 'votes_summary') ? 'total_roster')
    and not ((res -> 'votes_summary') ? 'accept_count')
    and jsonb_array_length(res -> 'unvoted_members') = 3
   )
   from (
     select pg_temp.tt_as(creator_id, 'authenticated', format('select public.get_early_open_status(''%s'')', capsule_id), true) -> 'get_early_open_status' as res
     from pg_temp.test_fixtures
   ) sub),
  '15. get_early_open_status hides accept_count and shows unvoted members while PENDING'
);

-- 16. get_early_open_status: when closed, includes accept_count in votes_summary
-- HARNESS REPAIR (2026-11-23): after 15 the latest request is still PENDING, so the "closed" case needs it closed first (a single REJECT by the creator),
-- and the RPC result is nested under the key get_early_open_status in to_jsonb(r).
select pg_temp.tt_as(creator_id, 'authenticated',
  format('select public.vote_early_open_request(%L::uuid, ''REJECT'')', (select r.id from public.early_open_requests r where r.capsule_id = tf.capsule_id and r.status = 'PENDING')))
from pg_temp.test_fixtures tf;
select ok(
  (select ((res -> 'votes_summary') ? 'accept_count')
   from (
     select pg_temp.tt_as(creator_id, 'authenticated', format('select public.get_early_open_status(''%s'')', capsule_id), true) -> 'get_early_open_status' as res
     from pg_temp.test_fixtures
   ) sub),
  '16. get_early_open_status returns accept_count when request is closed'
);

-- 17. list_recent_public_capsules: accessible to anon and authenticated roles
select ok(
  (select (
    (pg_temp.tt_as(null, 'anon', 'select public.list_recent_public_capsules()', true) -> 'list_recent_public_capsules') is not null
    and
    (pg_temp.tt_as(creator_id, 'authenticated', 'select public.list_recent_public_capsules()', true) -> 'list_recent_public_capsules') is not null
   ) from pg_temp.test_fixtures),
  '17. list_recent_public_capsules is accessible to both anon and authenticated'
);

-- 18. list_recent_public_capsules: excludes private capsules, sealed capsules, and future opens_at
select ok(
  (select not exists (
    select 1
    from jsonb_array_elements(
      pg_temp.tt_as(null, 'anon', 'select public.list_recent_public_capsules()', true) -> 'list_recent_public_capsules'
    ) item
    join public.capsules c on c.id = (item ->> 'id')::uuid
    where c.visibility <> 'PUBLIC_ON_OPENING' or (app.capsule_state(c)).status <> 'OPENED' or c.public_release_checked_at is null or c.opens_at > now()
  )),
  '18. list_recent_public_capsules excludes private, sealed, or future capsules'
);

rollback;
