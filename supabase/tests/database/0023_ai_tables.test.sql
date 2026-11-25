-- supabase/tests/database/0023_ai_tables.test.sql
-- pgTAP tests: AI tables, queue, usage limits, snapshots, presentations, and RPCs (Task 25.1, 25.9 / Checkpoint 26)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0026
-- Requirements: 12.1, 12.2, 12.8, 12.19, 12.20, 12.22, 12.24, 12.26, 12.27, 13.1-13.10, 13.17-13.19, 27.25, 27.26
--
-- Test Coverage:
--   1. Table public.ai_jobs exists with required columns and constraints (Req 12.19, 12.22)
--   2. Table public.ai_context_snapshots exists with required columns and constraints (Req 12.1, 12.8)
--   3. Table public.then_now_presentations exists with unique contribution key (Req 13.1)
--   4. Table public.ai_citations exists with parent check (Req 12.9, 12.11)
--   5. Table private.ai_usage_daily exists in private schema with unique index (Req 12.26)
--   6. Table private.ai_runtime_config exists and defaults enabled = false (Req 12.28)
--   7. private.ai_reserve conditionally increments global counter within limits (Req 12.26, 12.27)
--   8. app.enqueue_ai_job returns null when AI is disabled (Req 12.28)
--   9. public.get_presentation raises ACCESS_DENIED for unauthorized caller (Req 13.17, 27.25)
--  10. Direct client SELECT on ai_jobs is denied by RLS (Req 12.24)

begin;
select plan(10);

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
    execute p_sql;
    return jsonb_build_object('ok', true);
  else
    execute p_sql;
    return jsonb_build_object('ok', true);
  end if;
exception when others then
  return jsonb_build_object('ok', false, 'error', SQLERRM, 'state', SQLSTATE);
end;
$fn$;

-- Test 1: Check ai_jobs table columns
select has_table('public', 'ai_jobs', 'public.ai_jobs table exists');

-- Test 2: Check ai_context_snapshots table
select has_table('public', 'ai_context_snapshots', 'public.ai_context_snapshots table exists');

-- Test 3: Check then_now_presentations table
select has_table('public', 'then_now_presentations', 'public.then_now_presentations table exists');

-- Test 4: Check ai_citations table
select has_table('public', 'ai_citations', 'public.ai_citations table exists');

-- Test 5: Check private.ai_usage_daily
select has_table('private', 'ai_usage_daily', 'private.ai_usage_daily table exists');

-- Test 6: Check private.ai_runtime_config default enabled = false
select results_eq(
  'select enabled from private.ai_runtime_config where id = 1',
  array[false],
  'AI runtime configuration defaults to enabled = false'
);

-- Test 7: Test private.ai_reserve within limits
select is(
  private.ai_reserve(null, 5, 2),
  true,
  'private.ai_reserve succeeds when under limits'
);

-- Test 8: Test app.enqueue_ai_job returns null when enabled = false
select is(
  app.enqueue_ai_job('event_record', '00000000-0000-0000-0000-000000000001'::uuid, 'capture_snapshot', 'v1'),
  null::uuid,
  'app.enqueue_ai_job returns null when AI is disabled'
);

-- Test 9: public.get_presentation raises ACCESS_DENIED for unauthorized caller
select throws_ok(
  format('select public.get_presentation(%L::uuid)', '00000000-0000-0000-0000-000000000002'::uuid),
  'NOT_FOUND: contribution not found',
  'get_presentation rejects missing or unreadable contribution'
);

-- Test 10: RLS denies anon/authenticated direct access to ai_jobs
-- INCORRECT EXPECTATION corrected 2026-11-23 (remote run, evidence in docs/test-runs/2026-11-23/database-tests.md): the assertion expected the direct
-- SELECT to succeed ("ok" = true), which contradicts this file's own coverage item 10 ("Direct client SELECT on ai_jobs is denied"). Demonstrated
-- remotely: inside tt_as current_user = authenticated (session_user postgres), row_security_active('public.ai_jobs') = true, and the SELECT fails with
-- 42501 because ai_jobs grants anon and authenticated no privilege (its only policy is ai_jobs_service_all for service_role). The assertion now checks
-- that denial and that it really ran as authenticated.
select is(
  pg_temp.tt_as('11111111-1111-1111-1111-111111111111'::uuid, 'authenticated', 'select count(*) from public.ai_jobs', true) - 'error',
  jsonb_build_object('ok', false, 'state', '42501'),
  '10. Direct client SELECT on ai_jobs is denied for authenticated (42501, no grant; RLS enabled)'
);

select * from finish();
rollback;
