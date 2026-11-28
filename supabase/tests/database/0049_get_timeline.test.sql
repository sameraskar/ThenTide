-- pgTAP tests: public.get_timeline scope, periods and filters (migration 0049; Req 17.1, 17.4, 17.10, 20.27).
--
-- Preconditions: migrations through 0049 applied; Showcase and Demo_Template seeds loaded (the suite asserts that none of their rows is returned).
-- Runs as the migration role in one transaction that is rolled back. API calls run as role authenticated (pg_temp.tt49_rpc).
-- Fixture uids differ in their first 8 hex digits (demo_start derives the operator handle from them).

begin;
select plan(14);

create function pg_temp.tt49_rpc(p_uid uuid, p_anonymous boolean, p_sql text)
returns jsonb
language plpgsql
as $fn$
declare
  v_res jsonb;
begin
  perform set_config('request.jwt.claims',
    (jsonb_build_object('role', 'authenticated', 'is_anonymous', p_anonymous) || case when p_uid is null then '{}'::jsonb else jsonb_build_object('sub', p_uid) end)::text, true);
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

create function pg_temp.tt49_ids(p_items jsonb) returns text language sql as $fn$
  select coalesce(string_agg(x ->> 'id', ',' order by x ->> 'id'), '') from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
$fn$;
create function pg_temp.tt49_tl(p_uid uuid, p_filter text) returns jsonb language sql as $fn$
  select pg_temp.tt49_rpc(p_uid, false, format('select public.get_timeline(%L, null, 50)', p_filter))
$fn$;

-- Fixtures -----------------------------------------------------------------------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('b1490000-0000-0000-0000-000000000001', 'tt49_u@tt49.example'),
  ('b2490000-0000-0000-0000-000000000002', 'tt49_v@tt49.example');
insert into auth.users (id, email, is_anonymous) values ('b3490000-0000-0000-0000-000000000003', null, true);

-- U: SEALED personal (opens in 60 days), FILLING personal (deadline in 5 days), FILLING personal past its deadline (effective SEALED)
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, demo_scope) values
  ('c4900000-0000-0000-0000-000000000001', 'personal', 'b1490000-0000-0000-0000-000000000001', 'TT49 sealed', 'FILLING', 'PRIVATE', 'P7D', 'P30D', now() + interval '1 hour', null, null, 'none'),
  ('c4900000-0000-0000-0000-000000000002', 'personal', 'b1490000-0000-0000-0000-000000000001', 'TT49 filling', 'FILLING', 'PRIVATE', 'P7D', 'P30D', now() + interval '5 days', null, null, 'none'),
  ('c4900000-0000-0000-0000-000000000003', 'personal', 'b1490000-0000-0000-0000-000000000001', 'TT49 overdue', 'FILLING', 'PRIVATE', 'P7D', 'P30D', now() - interval '1 day', null, null, 'none');
update public.capsules set status = 'SEALED', sealed_at = now() - interval '1 day', opens_at = now() + interval '60 days'
where id = 'c4900000-0000-0000-0000-000000000001';
-- V: group capsule with U as member; V's own OPENED public capsule (U is neither owner nor member)
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, demo_scope) values
  ('c4900000-0000-0000-0000-000000000004', 'group', 'b2490000-0000-0000-0000-000000000002', 'TT49 group', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', now() + interval '3 days', 1, 'none');
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope) values
  ('c4900000-0000-0000-0000-000000000004', 'b2490000-0000-0000-0000-000000000002', 1, now(), true, 'none'),
  ('c4900000-0000-0000-0000-000000000004', 'b1490000-0000-0000-0000-000000000001', 1, now(), false, 'none');
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, demo_scope) values
  ('c4900000-0000-0000-0000-000000000005', 'personal', 'b2490000-0000-0000-0000-000000000002', 'TT49 foreign public', 'FILLING', 'PUBLIC_ON_OPENING', 'P7D', 'P30D', now() + interval '1 hour', 'none');
update public.capsules set status = 'SEALED', sealed_at = now() - interval '40 days', opens_at = now() - interval '10 days'
where id = 'c4900000-0000-0000-0000-000000000005';
update public.capsules set status = 'OPENED', opened_at = now() - interval '10 days'
where id = 'c4900000-0000-0000-0000-000000000005';
-- U: one Event_Record on a public event
insert into public.events (id, slug, title, category, starts_at, ends_at, prediction_cutoff_at)
values ('e4900000-0000-0000-0000-000000000001', 'tt49-event', 'TT49 Event', 'world_international', now() + interval '2 days', now() + interval '3 days', now() + interval '1 day');
insert into public.event_records (id, event_id, author_id, kind, prediction_subkind, body)
values ('f4900000-0000-0000-0000-000000000001', 'e4900000-0000-0000-0000-000000000001', 'b1490000-0000-0000-0000-000000000001', 'prediction', 'prediction', 'TT49 prediction');

-- Tests --------------------------------------------------------------------------------------------------------------------------------------------

-- 1. All: exactly U's own capsules, the group U belongs to and U's event record (no foreign, Showcase or template capsule)
select is(
  pg_temp.tt49_ids(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'All')),
  'c4900000-0000-0000-0000-000000000001,c4900000-0000-0000-0000-000000000002,c4900000-0000-0000-0000-000000000003,c4900000-0000-0000-0000-000000000004,f4900000-0000-0000-0000-000000000001',
  '1. All returns only the caller''s capsules, member groups and own event records'
);

-- 2. A SEALED capsule is placed at its opening point (Future), kind capsule_sealed
select is(
  (select x ->> 'kind' || '|' || ((x ->> 'timestamp')::timestamptz = c.opens_at)::text
     from jsonb_array_elements(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'All')) x
     join public.capsules c on c.id = (x ->> 'id')::uuid
    where x ->> 'id' = 'c4900000-0000-0000-0000-000000000001'),
  'capsule_sealed|true',
  '2. SEALED capsule: kind capsule_sealed at its Opening_Timestamp'
);

-- 3. A FILLING capsule is placed at its Sealing_Deadline
select is(
  (select x ->> 'kind' || '|' || ((x ->> 'timestamp')::timestamptz = c.sealing_deadline)::text
     from jsonb_array_elements(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'All')) x
     join public.capsules c on c.id = (x ->> 'id')::uuid
    where x ->> 'id' = 'c4900000-0000-0000-0000-000000000002'),
  'capsule_created|true',
  '3. FILLING capsule: placed at its Sealing_Deadline'
);

-- 4. A FILLING capsule past its deadline uses the effective status (SEALED) and the derived opening point
select is(
  (select x ->> 'kind' || '|' || ((x ->> 'timestamp')::timestamptz = (app.capsule_state(c)).opens_at)::text
     from jsonb_array_elements(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'All')) x
     join public.capsules c on c.id = (x ->> 'id')::uuid
    where x ->> 'id' = 'c4900000-0000-0000-0000-000000000003'),
  'capsule_sealed|true',
  '4. overdue FILLING capsule: effective SEALED at its derived Opening_Timestamp'
);

-- 5. Events: the caller's event record (no capsule is linked to an event here)
select is(
  pg_temp.tt49_ids(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'Events')),
  'f4900000-0000-0000-0000-000000000001',
  '5. Events filter returns the caller''s Event_Records'
);

-- 6. Groups: the group capsule only
select is(
  pg_temp.tt49_ids(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'Groups')),
  'c4900000-0000-0000-0000-000000000004',
  '6. Groups filter returns the member group capsule'
);

-- 7. Mine: what the caller created (the group belongs to V)
select is(
  pg_temp.tt49_ids(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'Mine')),
  'c4900000-0000-0000-0000-000000000001,c4900000-0000-0000-0000-000000000002,c4900000-0000-0000-0000-000000000003,f4900000-0000-0000-0000-000000000001',
  '7. Mine filter returns the caller''s own capsules and event records'
);

-- 8. V sees its own capsules, not U's private capsules or U's event record
select is(
  pg_temp.tt49_ids(pg_temp.tt49_tl('b2490000-0000-0000-0000-000000000002', 'All')),
  'c4900000-0000-0000-0000-000000000004,c4900000-0000-0000-0000-000000000005',
  '8. another user sees only its own and member capsules'
);

-- 9. Without a subject the result is empty
select is(
  pg_temp.tt49_rpc(null, false, 'select public.get_timeline(''All'', null, 50)'),
  '[]'::jsonb,
  '9. no caller identity: empty timeline'
);

-- Sandbox operator: start, then reset (the first sandbox is retired but not purged)
create temp table tt49 (k text primary key, v jsonb);
insert into tt49 values ('s1', pg_temp.tt49_rpc('b3490000-0000-0000-0000-000000000003', true, 'select public.demo_start()'));
insert into tt49 select 's2', pg_temp.tt49_rpc('b3490000-0000-0000-0000-000000000003', true, format('select public.demo_reset(%L::uuid)', v ->> 'sandbox_id')) from tt49 where k = 's1';
insert into tt49 values ('tl', pg_temp.tt49_rpc('b3490000-0000-0000-0000-000000000003', true, 'select public.get_timeline(''All'', null, 50)'));

-- 10. The operator's Timeline holds only capsules of the ACTIVE sandbox (none of the retired sandbox)
select is(
  (select count(*) filter (where c.sandbox_id <> (select (v ->> 'sandbox_id')::uuid from tt49 where k = 's2'))
     from jsonb_array_elements((select v from tt49 where k = 'tl')) x
     join public.capsules c on c.id = (x ->> 'id')::uuid),
  0::bigint,
  '10. retired sandbox capsules are not returned to the operator'
);

-- 11. No duplicate capsule titles for the operator (the reported symptom)
select is(
  (select count(*) - count(distinct x ->> 'title')
     from jsonb_array_elements((select v from tt49 where k = 'tl')) x
    where x ->> 'kind' <> 'event_record'),
  0::bigint,
  '11. operator timeline has no duplicate capsule titles'
);

-- 12. Showcase and template rows are never returned (to a full user or to the operator)
select is(
  (select count(*)
     from (select jsonb_array_elements(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'All')) x
           union all
           select jsonb_array_elements((select v from tt49 where k = 'tl'))) a
     join public.capsules c on c.id = (a.x ->> 'id')::uuid
    where c.demo_scope in ('showcase', 'template')),
  0::bigint,
  '12. no Showcase or Demo_Template capsule appears on a personal timeline'
);

-- 13. Sandbox items carry the Demo_Clock of their sandbox (client groups them against it)
select is(
  (select count(*) filter (where (x ->> 'sandboxClockAt')::timestamptz is distinct from s.clock_at)
     from jsonb_array_elements((select v from tt49 where k = 'tl')) x
     cross join public.demo_sandboxes s
    where s.id = (select (v ->> 'sandbox_id')::uuid from tt49 where k = 's2')),
  0::bigint,
  '13. every operator item has sandboxClockAt = the active sandbox clock'
);

-- 14. Items outside a sandbox carry no clock (real time applies)
select is(
  (select count(*) from jsonb_array_elements(pg_temp.tt49_tl('b1490000-0000-0000-0000-000000000001', 'All')) x where x ->> 'sandboxClockAt' is not null),
  0::bigint,
  '14. normal items have sandboxClockAt null'
);

select * from finish();rollback;