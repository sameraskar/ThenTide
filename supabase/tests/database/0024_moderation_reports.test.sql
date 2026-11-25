-- supabase/tests/database/0024_moderation_reports.test.sql
-- pgTAP tests: Reports, moderation actions, content checks, and admin review RPCs (Task 27.1-27.4 / Checkpoint 28)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0027
-- Requirements: 3.20, 19.1-19.16, 27.18, 27.30-27.37, 27.43-27.45
--
-- Test Coverage (15 assertions):
--   1. public.reports exists, RLS active (Req 19.1, 27.30)                                     [2]
--   2. public.moderation_actions exists, RLS active (Req 19.7, 27.32)                          [2]
--   3. reports_select policy exists (Req 27.30, 27.31)                                         [1]
--   4. moderation_actions_select_admin policy exists (Req 27.32)                               [1]
--   5. Partial unique index reports_one_open (Req 19.4)                                        [1]
--   6. report_content exists; anon cannot execute it (42501, Req 27.14)                        [2]
--   7. admin_list_reports exists; non-admin gets TT_FORBIDDEN (Req 19.6, 27.36)                [2]
--   8. admin_inspect_reported_contribution exists; non-admin gets TT_FORBIDDEN (Req 27.43)     [2]
--   9. admin_authorize_media_view exists (Req 27.43)                                           [1]
--  10. authenticated has no table-level privilege on contribution_payloads (Req 27.45)         [1]
-- NOT covered here (needs fixtures; see the DEFERRED integration suite): reporting own content (Req 19.1), OPEN-report and reason 1..500 checks (Req 27.44).
-- Behaviour of admin_moderate on reflections: 0033_final_static.test.sql.
begin;
select plan(15);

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
begin
  if p_uid is not null then
    v_claims := jsonb_build_object('sub', p_uid::text, 'role', p_role);
  else
    v_claims := jsonb_build_object('role', p_role);
  end if;
  perform set_config('request.jwt.claims', v_claims::text, true);
  perform set_config('role', p_role, true);
  if p_returns then
    execute 'select (' || p_sql || ')::jsonb' into v_claims;
    return v_claims;
  else
    execute p_sql;
    return null;
  end if;
end;
$fn$;

-- Test 1: Table public.reports exists with RLS enabled
select has_table('public', 'reports', 'public.reports table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.reports'::regclass), 'public.reports has RLS enabled');

-- Test 2: Table public.moderation_actions exists with RLS enabled
select has_table('public', 'moderation_actions', 'public.moderation_actions table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.moderation_actions'::regclass), 'public.moderation_actions has RLS enabled');

-- Test 3: Reports RLS policies
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'reports' and policyname = 'reports_select'), 'reports_select policy exists for authenticated');

-- Test 4: Moderation actions RLS policies
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'moderation_actions' and policyname = 'moderation_actions_select_admin'), 'moderation_actions_select_admin policy exists for admin');

-- Test 5: Unique partial index reports_one_open
select has_index('public', 'reports', 'reports_one_open', 'reports_one_open partial unique index exists');

-- Test 6: report_content function exists and is executable by authenticated
select has_function('public', 'report_content', array['text', 'uuid', 'text', 'text'], 'public.report_content exists');

-- Test 6b: anon has no EXECUTE on report_content (revoked from public, anon in 0027)
select throws_ok(
  $$select pg_temp.tt_as(null, 'anon', 'select public.report_content(''reflection'', ''00000000-0000-0000-0000-0000000000a1''::uuid, ''spam'', '''')')$$,
  '42501',
  null,
  'anon cannot execute public.report_content'
);
reset role;

-- Test 7: admin_list_reports function exists
select has_function('public', 'admin_list_reports', array['timestamptz', 'integer'], 'public.admin_list_reports exists');

-- Test 7b: a signed-in non-admin gets TT_FORBIDDEN from admin_list_reports (app.is_admin() is false for an unknown user id)
select throws_ok(
  $$select pg_temp.tt_as('c2400000-0000-0000-0000-000000000001', 'authenticated', 'select public.admin_list_reports(null, 20)', true)$$,
  'P0001',
  'TT_FORBIDDEN',
  'non-admin is refused by admin_list_reports'
);
reset role;

-- Test 8: admin_inspect_reported_contribution exists
select has_function('public', 'admin_inspect_reported_contribution', array['uuid', 'text'], 'public.admin_inspect_reported_contribution exists');

-- Test 8b: a signed-in non-admin gets TT_FORBIDDEN from admin_inspect_reported_contribution before any report or content is read
select throws_ok(
  $$select pg_temp.tt_as('c2400000-0000-0000-0000-000000000001', 'authenticated', 'select public.admin_inspect_reported_contribution(''00000000-0000-0000-0000-0000000000a2''::uuid, ''reason'')', true)$$,
  'P0001',
  'TT_FORBIDDEN',
  'non-admin is refused by admin_inspect_reported_contribution'
);
reset role;

-- Test 9: admin_authorize_media_view exists
select has_function('public', 'admin_authorize_media_view', array['uuid', 'uuid', 'text'], 'public.admin_authorize_media_view exists');

-- Test 10: Admin has no table-level SELECT on contribution_payloads (Req 27.45)
select table_privs_are(
  'public',
  'contribution_payloads',
  'authenticated',
  array[]::text[],
  'authenticated role has no table-level SELECT on contribution_payloads'
);

select * from finish();
rollback;
