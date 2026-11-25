-- supabase/tests/database/0044_demo_exit.test.sql
-- pgTAP tests: explicit Demo_Sandbox exit via public.demo_exit(uuid) (Migration 0044)
-- Executed inside a rolled-back transaction against hosted or local Supabase.

begin;
select plan(14);

create function pg_temp.tt44_err(p_sql text)
returns text
language plpgsql
as $fn$
begin
  execute p_sql;
  return 'NO ERROR';
exception when others then
  return sqlstate || ':' || sqlerrm;
end
$fn$;

create procedure pg_temp.tt44_login(p_uid uuid)
language plpgsql
as $fn$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end
$fn$;

create procedure pg_temp.tt44_logout()
language plpgsql
as $fn$
begin
  perform set_config('request.jwt.claims', '', true);
end
$fn$;

-- Ensure thentide-v1 template exists if suite is ever run without seeds loaded.
do $$
declare
  v_ph uuid := 'a0440000-0000-0000-0000-0000000000f1'::uuid;
begin
  if not exists (select 1 from public.demo_templates where id = 'thentide-v1') then
    perform private.enable_exception('demo_seed');
    insert into public.profiles (id, kind, handle, display_name, demo_scope)
    values (v_ph, 'demo_persona', 'tt44_placeholder', 'Placeholder', 'template')
    on conflict (id) do nothing;
    insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id)
    values ('thentide-v1', '2026-06-01T12:00:00Z'::timestamptz, true, v_ph);
    insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, demo_scope)
    values ('c0440000-0000-0000-0000-000000000001', 'personal', v_ph, 'TT44 Fallback Capsule', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2026-06-15T12:00:00Z'::timestamptz, 'template');
    perform private.disable_exception('demo_seed');
  end if;
end $$;

-- Fixture users (anonymous demo operators + unrelated user)
insert into auth.users (id, is_anonymous) values
  ('a1440000-0000-0000-0000-000000000001', true),
  ('a2440000-0000-0000-0000-000000000002', true),
  ('a3440000-0000-0000-0000-000000000003', true);

create temp table tt44_state (k text primary key, v jsonb) on commit drop;

-- 1. Function signature exists
select has_function('public', 'demo_exit', array['uuid'], 'public.demo_exit(uuid) exists');

-- 2. Security definer, owned by postgres, hardened search_path = ''
select ok(
  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_roles r on r.oid = p.proowner
    where n.nspname = 'public'
      and p.proname = 'demo_exit'
      and pg_get_function_identity_arguments(p.oid) = 'p_sandbox_id uuid'
      and p.prosecdef = true
      and r.rolname = 'postgres'
      and p.proconfig @> array['search_path=""']
  ),
  'demo_exit is SECURITY DEFINER owned by postgres with search_path = empty'
);

-- 3. Function grants: anon & authenticated only, never PUBLIC
select ok(
  has_function_privilege('anon', 'public.demo_exit(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.demo_exit(uuid)', 'EXECUTE')
  and not has_function_privilege('public', 'public.demo_exit(uuid)', 'EXECUTE'),
  'demo_exit EXECUTE is granted to anon and authenticated and revoked from PUBLIC'
);

-- Start an active sandbox for user 1
call pg_temp.tt44_login('a1440000-0000-0000-0000-000000000001');
insert into tt44_state (k, v) values ('s1', public.demo_start());
insert into tt44_state (k, v) values ('exit1', public.demo_exit((select (v ->> 'sandbox_id')::uuid from tt44_state where k = 's1')));

-- 4. Exit succeeds and returns expected fields
select ok(
  coalesce(((select v ->> 'success' from tt44_state where k = 'exit1'))::boolean, false) = true
  and (select v ->> 'sandbox_id' from tt44_state where k = 'exit1') = (select v ->> 'sandbox_id' from tt44_state where k = 's1')
  and (select v ->> 'retired_at' from tt44_state where k = 'exit1') is not null,
  'demo_exit returns {success: true, sandbox_id, retired_at}'
);

-- 5. Sandbox row is retired in place, NOT deleted
select ok(
  exists (
    select 1 from public.demo_sandboxes
    where id = (select (v ->> 'sandbox_id')::uuid from tt44_state where k = 's1')
      and retired_at is not null
  ),
  'demo_exit retires demo_sandboxes row without deleting it'
);

-- 6. Cloned sandbox capsules remain intact after demo_exit (worker purges later)
select ok(
  (select count(*) from public.capsules where sandbox_id = (select (v ->> 'sandbox_id')::uuid from tt44_state where k = 's1')) >= 1,
  'demo_exit leaves sandbox child capsules intact until worker purge'
);

-- 7-10. Exited sandbox is refused by demo_exit, get_demo_session, demo_fast_forward, demo_reset
select matches(
  pg_temp.tt44_err(format('select public.demo_exit(%L::uuid)', (select v ->> 'sandbox_id' from tt44_state where k = 's1'))),
  'TT_DEMO_NOT_OWNER',
  'second demo_exit on retired sandbox fails with TT_DEMO_NOT_OWNER'
);

select matches(
  pg_temp.tt44_err(format('select public.get_demo_session(%L::uuid)', (select v ->> 'sandbox_id' from tt44_state where k = 's1'))),
  'TT_DEMO_NOT_OWNER',
  'get_demo_session on exited sandbox fails with TT_DEMO_NOT_OWNER'
);

select matches(
  pg_temp.tt44_err(format('select public.demo_fast_forward(%L::uuid, %L::timestamptz)', (select v ->> 'sandbox_id' from tt44_state where k = 's1'), '2026-06-02T12:00:00Z')),
  'TT_DEMO_NOT_OWNER',
  'demo_fast_forward on exited sandbox fails with TT_DEMO_NOT_OWNER'
);

select matches(
  pg_temp.tt44_err(format('select public.demo_reset(%L::uuid)', (select v ->> 'sandbox_id' from tt44_state where k = 's1'))),
  'TT_DEMO_NOT_OWNER',
  'demo_reset on exited sandbox fails with TT_DEMO_NOT_OWNER'
);

-- 11. Unrelated user cannot exit another owner's active sandbox
call pg_temp.tt44_login('a2440000-0000-0000-0000-000000000002');
insert into tt44_state (k, v) values ('s2', public.demo_start());
call pg_temp.tt44_login('a3440000-0000-0000-0000-000000000003');
select matches(
  pg_temp.tt44_err(format('select public.demo_exit(%L::uuid)', (select v ->> 'sandbox_id' from tt44_state where k = 's2'))),
  'TT_DEMO_NOT_OWNER',
  'non-owner calling demo_exit is rejected with TT_DEMO_NOT_OWNER'
);

-- 12. Expired sandbox cannot be exited explicitly (rejected as non-active)
insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at, retired_at)
values ('b3440000-0000-0000-0000-000000000003', 'a3440000-0000-0000-0000-000000000003', 'thentide-v1', '2026-06-01T12:00:00Z'::timestamptz, '2020-01-01T00:00:00Z'::timestamptz, '2020-01-02T00:00:00Z'::timestamptz, null);
select matches(
  pg_temp.tt44_err('select public.demo_exit(''b3440000-0000-0000-0000-000000000003''::uuid)'),
  'TT_DEMO_NOT_OWNER',
  'expired sandbox calling demo_exit is rejected with TT_DEMO_NOT_OWNER'
);

-- 13. Logged-out caller is rejected with TT_SIGN_IN_REQUIRED
call pg_temp.tt44_logout();
select matches(
  pg_temp.tt44_err(format('select public.demo_exit(%L::uuid)', (select v ->> 'sandbox_id' from tt44_state where k = 's2'))),
  'TT_SIGN_IN_REQUIRED',
  'logged-out caller calling demo_exit fails with TT_SIGN_IN_REQUIRED'
);

-- 14. User 1 can immediately start a fresh sandbox after demo_exit
call pg_temp.tt44_login('a1440000-0000-0000-0000-000000000001');
insert into tt44_state (k, v) values ('s1_next', public.demo_start());
select ok(
  (select v ->> 'sandbox_id' from tt44_state where k = 's1_next') is not null
  and (select v ->> 'sandbox_id' from tt44_state where k = 's1_next') <> (select v ->> 'sandbox_id' from tt44_state where k = 's1'),
  'owner can immediately start a new sandbox via demo_start after demo_exit'
);

select * from finish();
rollback;
