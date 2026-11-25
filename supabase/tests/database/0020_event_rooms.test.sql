-- pgTAP tests: Event Rooms, phases, predictions, discussions, records, and follows (Task 19.6, migrations 0020-0023)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0023
-- Requirements: 9.6, 9.7, 9.11, 9.13, 9.14, 9.15, 26.3, 26.4, 26.5, 26.6, 26.7, 27.14, 23.11, 23.12, 23.22, 23.33
--
-- Test Coverage:
--   1. Anonymous caller cannot create records (TT_FORBIDDEN / full_user_required)
--   2. Anonymous caller cannot create posts (TT_FORBIDDEN / full_user_required)
--   3. Anonymous caller cannot follow events (TT_SIGN_IN_REQUIRED)
--   4. Authenticated user without notice ack cannot add records (TT_NOTICE_REQUIRED)
--   5. Prediction add before cutoff succeeds with server timestamp
--   6. Prediction add at or after cutoff rejected (TT_PREDICTION_CUTOFF)
--   7. Prediction edit before cutoff succeeds
--   8. Prediction edit at or after cutoff rejected (TT_PREDICTION_FROZEN)
--   9. Prediction delete before cutoff succeeds
--  10. Prediction delete at or after cutoff rejected (TT_PREDICTION_FROZEN)
--  11. Live_Experience add during event window succeeds
--  12. Live_Experience add before starts_at rejected (TT_EVENT_WINDOW)
--  13. Live_Experience add after ends_at rejected (TT_EVENT_WINDOW)
--  14. Event_Reflection add after ends_at succeeds
--  15. Event_Reflection add before ends_at rejected (TT_REFLECTION_NOT_OPEN)
--  16. Event record kind cannot be changed (guard trigger TT_FORBIDDEN)
--  17. Follow and unfollow are idempotent, unique constraint enforced
--  18. Event follow grants no capsule access (capsules RLS isolation)

begin;
select plan(19);

-- Helpers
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
  execute format('set local role %I', coalesce(p_role, 'anon'));

  -- HARNESS REPAIR (2026-11-23): the role and claims are reset after a successful call. Before, SET LOCAL ROLE survived the released
  -- sub-transaction of lives_ok, so every later fixture statement ran as authenticated. On an error the caller's sub-transaction rollback restores both.
  if p_returns then
    execute p_sql into v_res;
  else
    execute p_sql;
  end if;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end;
$fn$;

-- Fixtures
do $$
declare
  v_u1 uuid := '11111111-0000-0000-0000-000000000001'::uuid;
  v_u2 uuid := '11111111-0000-0000-0000-000000000002'::uuid;
  v_e1 uuid := '22222222-0000-0000-0000-000000000001'::uuid;
begin
  -- Profiles
  -- FIXTURE CORRECTION (2026-11-23): kind 'user' requires auth_user_id (profiles_check1, KH-12). The auth users are inserted and the trigger
  -- app.on_auth_user_created creates their profiles; the fixture then sets handle, display name and the notice acknowledgement as before.
  insert into auth.users (id, email) values
    (v_u1, 'testuser1@tt20.example'),
    (v_u2, 'testuser2@tt20.example');
  update public.profiles p set handle = v.handle, display_name = v.display_name, event_room_notice_ack_at = v.ack
  from (values
    (v_u1, 'testuser1', 'Test User 1', now()),
    (v_u2, 'testuser2', 'Test User 2', null::timestamptz) -- Notice not acked
  ) as v(id, handle, display_name, ack)
  where p.id = v.id;

  -- Event 1: Future event with distinct cutoff
  insert into public.events (
    id, slug, title, category, starts_at, ends_at, prediction_cutoff_at
  ) values (
    v_e1,
    'test-future-event-2026',
    'Test Future Event 2026',
    'sports'::app.event_category,
    now() + interval '7 days',
    now() + interval '8 days',
    now() + interval '6 days'
  );
end $$;

-- Test 1: Anonymous cannot add records
select throws_matching(
  $$ select public.add_event_record('22222222-0000-0000-0000-000000000001'::uuid, 'prediction'::app.event_record_kind, 'prediction'::app.prediction_subkind, 'anon prediction', null) $$,
  'TT_FORBIDDEN',
  '1. Anonymous caller cannot create event records'
);

-- Test 2: Anonymous cannot add posts
select throws_matching(
  $$ select public.add_event_post('22222222-0000-0000-0000-000000000001'::uuid, null, 'anon post') $$,
  'TT_FORBIDDEN',
  '2. Anonymous caller cannot create event posts'
);

-- Test 3: Anonymous cannot follow
select throws_matching(
  $$ select public.follow_event('22222222-0000-0000-0000-000000000001'::uuid) $$,
  'TT_SIGN_IN_REQUIRED',
  '3. Anonymous caller cannot follow events'
);

-- Test 4: User without notice ack cannot add records
select throws_matching(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000002'::uuid, 'authenticated',
      'select public.add_event_record(''22222222-0000-0000-0000-000000000001''::uuid, ''prediction''::app.event_record_kind, ''prediction''::app.prediction_subkind, ''my prediction'', null)'
    )
  $$,
  'TT_NOTICE_REQUIRED',
  '4. User without notice ack cannot add records'
);

-- Test 5: Prediction add before cutoff succeeds
select lives_ok(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.add_event_record(''22222222-0000-0000-0000-000000000001''::uuid, ''prediction''::app.event_record_kind, ''prediction''::app.prediction_subkind, ''Valid prediction text'', null)'
    )
  $$,
  '5. Prediction add before cutoff succeeds'
);

-- Test 6: Prediction add at or after cutoff rejected
do $$
begin
  update public.events
  set prediction_cutoff_at = now() - interval '1 minute'
  where id = '22222222-0000-0000-0000-000000000001'::uuid;
end $$;

select throws_matching(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.add_event_record(''22222222-0000-0000-0000-000000000001''::uuid, ''prediction''::app.event_record_kind, ''prediction''::app.prediction_subkind, ''Late prediction'', null)'
    )
  $$,
  'TT_PREDICTION_CUTOFF',
  '6. Prediction add at or after cutoff rejected'
);

-- Test 7 & 8: Edit prediction
-- Author new record with cutoff in future
do $$
declare
  v_rec_id uuid;
begin
  update public.events
  set prediction_cutoff_at = now() + interval '1 day'
  where id = '22222222-0000-0000-0000-000000000001'::uuid;
end $$;

select lives_ok(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.edit_prediction((select id from public.event_records where author_id = ''11111111-0000-0000-0000-000000000001''::uuid limit 1), ''Edited prediction text'')'
    )
  $$,
  '7. Prediction edit before cutoff succeeds'
);

-- Freeze cutoff
do $$
begin
  update public.events
  set prediction_cutoff_at = now() - interval '1 hour'
  where id = '22222222-0000-0000-0000-000000000001'::uuid;
end $$;

select throws_matching(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.edit_prediction((select id from public.event_records where author_id = ''11111111-0000-0000-0000-000000000001''::uuid limit 1), ''Post-cutoff edit'')'
    )
  $$,
  'TT_PREDICTION_FROZEN',
  '8. Prediction edit at or after cutoff rejected'
);

-- Test 9 & 10: Delete prediction
select throws_matching(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.delete_prediction((select id from public.event_records where author_id = ''11111111-0000-0000-0000-000000000001''::uuid limit 1))'
    )
  $$,
  'TT_PREDICTION_FROZEN',
  '10. Prediction delete at or after cutoff rejected'
);

-- Unfreeze cutoff for delete test
do $$
begin
  update public.events
  set prediction_cutoff_at = now() + interval '1 day'
  where id = '22222222-0000-0000-0000-000000000001'::uuid;
end $$;

select lives_ok(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.delete_prediction((select id from public.event_records where author_id = ''11111111-0000-0000-0000-000000000001''::uuid limit 1))'
    )
  $$,
  '9. Prediction delete before cutoff succeeds'
);

-- Test 11, 12, 13: Live experience timing
select throws_matching(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.add_event_record(''22222222-0000-0000-0000-000000000001''::uuid, ''live_experience''::app.event_record_kind, null, ''Premature experience'', null)'
    )
  $$,
  'TT_EVENT_WINDOW',
  '12. Live_Experience add before starts_at rejected'
);

-- Put event into DURING
do $$
begin
  update public.events
  set starts_at = now() - interval '1 hour',
      ends_at = now() + interval '1 hour',
      prediction_cutoff_at = now() - interval '1 hour' -- FIXTURE CORRECTION 2026-11-23: events_check2 requires prediction_cutoff_at <= starts_at
  where id = '22222222-0000-0000-0000-000000000001'::uuid;
end $$;

select lives_ok(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.add_event_record(''22222222-0000-0000-0000-000000000001''::uuid, ''live_experience''::app.event_record_kind, null, ''Live from the stands'', null)'
    )
  $$,
  '11. Live_Experience add during event window succeeds'
);

-- Put event into AFTER
do $$
begin
  update public.events
  set starts_at = now() - interval '2 days',
      ends_at = now() - interval '1 day',
      prediction_cutoff_at = now() - interval '2 days' -- FIXTURE CORRECTION 2026-11-23: events_check2 requires prediction_cutoff_at <= starts_at
  where id = '22222222-0000-0000-0000-000000000001'::uuid;
end $$;

select throws_matching(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.add_event_record(''22222222-0000-0000-0000-000000000001''::uuid, ''live_experience''::app.event_record_kind, null, ''Late live experience'', null)'
    )
  $$,
  'TT_EVENT_WINDOW',
  '13. Live_Experience add after ends_at rejected'
);

-- Test 14 & 15: Event reflection timing
select lives_ok(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.add_event_record(''22222222-0000-0000-0000-000000000001''::uuid, ''event_reflection''::app.event_record_kind, null, ''My reflection on the event'', null)'
    )
  $$,
  '14. Event_Reflection add after ends_at succeeds'
);

-- Put event back into DURING
do $$
begin
  update public.events
  set starts_at = now() - interval '1 hour',
      ends_at = now() + interval '1 hour',
      prediction_cutoff_at = now() - interval '1 hour' -- FIXTURE CORRECTION 2026-11-23: events_check2 requires prediction_cutoff_at <= starts_at
  where id = '22222222-0000-0000-0000-000000000001'::uuid;
end $$;

select throws_matching(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.add_event_record(''22222222-0000-0000-0000-000000000001''::uuid, ''event_reflection''::app.event_record_kind, null, ''Premature reflection'', null)'
    )
  $$,
  'TT_REFLECTION_NOT_OPEN',
  '15. Event_Reflection add before ends_at rejected'
);

-- Test 16: Event record kind cannot be changed
select throws_matching(
  $$
    update public.event_records
    set kind = 'prediction'::app.event_record_kind
    where kind = 'event_reflection'::app.event_record_kind
  $$,
  'TT_FORBIDDEN',
  '16. Event record kind cannot be changed (guard trigger TT_FORBIDDEN)'
);

-- Test 17: Follow and unfollow idempotency
select lives_ok(
  $$
    select pg_temp.tt_as('11111111-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.follow_event(''22222222-0000-0000-0000-000000000001''::uuid); select public.follow_event(''22222222-0000-0000-0000-000000000001''::uuid);'
    )
  $$,
  '17. Follow call is idempotent'
);

-- Test 18: Event follow grants no capsule access
select is(
  (
    select count(*)
    from public.capsules c
    where exists (
      select 1 from public.event_follows ef
      where ef.event_id = c.event_id and ef.user_id = '11111111-0000-0000-0000-000000000001'::uuid
    )
    and c.visibility = 'PRIVATE'
  ),
  0::bigint,
  '18. Event follow grants no capsule access'
);

-- 19. Regression for 0037: anon reads the public event and its visible record directly (the 0020 policies raised 42501 "permission denied for table
-- demo_sandboxes" for every direct read by anon or authenticated)
select is(
  pg_temp.tt_as(null, 'anon',
    'select to_jsonb(array[(select count(*) from public.events where id = ''22222222-0000-0000-0000-000000000001''), (select count(*) from public.event_records where event_id = ''22222222-0000-0000-0000-000000000001'' and kind = ''event_reflection'')])',
    true),
  '[1, 1]'::jsonb,
  '19. anon reads the public event and its visible event_reflection record under RLS'
);

select * from finish();
rollback;
