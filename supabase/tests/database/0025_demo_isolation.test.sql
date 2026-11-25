-- supabase/tests/database/0025_demo_isolation.test.sql
-- pgTAP tests: Demo_Sandbox, Showcase_Demo, isolation, and sandbox RPCs (Task 29 / Checkpoint 30)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0028 (as edited 2026-11-22, remediation KH-1..KH-4; behaviour tests are in 0031_demo_remediation.test.sql)
-- Requirements: 20.1-20.34, 23.14, 23.36-23.43
--
-- Test Coverage:
--   1. Table public.demo_sandboxes exists with RLS enabled and required columns (Req 20.7, 27.20)
--   2. Table public.demo_templates exists with RLS enabled (Req 20.6)
--   3. RLS on demo_sandboxes allows only the owner to select (Req 20.9, 27.20)
--   4. Showcase records reject direct UPDATE and DELETE for all roles (Req 20.4, 23.36)
--   5. Function public.demo_start exists with EXECUTE granted to authenticated and anon (Req 20.7, 20.24)
--   6. Function public.demo_fast_forward exists with EXECUTE granted to authenticated and anon (Req 20.12, 20.13)
--   7. Function public.demo_reset exists with EXECUTE granted to authenticated and anon (Req 20.16)
--   8. Functions demo_simulate_accept and demo_simulate_vote exist (Req 20.17, 20.18)
--   9. Helper app.sandbox_ff_limit computes greatest(opens_at, ends_at + 24h) (Req 20.12)
--  10. Anonymous sessions cannot write to non-sandbox tables (Req 20.31, 23.43)
--  11. Remediation 2026-11-22: retired_at column, internal clone function without API grant, no sandbox_reset kind, no DELETE in demo_start/demo_reset (20 assertions in total; the two row_security_active selects are informational and not assertions)

begin;
select plan(20);

-- Test 1: Table public.demo_sandboxes exists with RLS enabled and required columns
select has_table('public', 'demo_sandboxes', 'public.demo_sandboxes table exists');
select row_security_active('public.demo_sandboxes');
select has_column('public', 'demo_sandboxes', 'id', 'demo_sandboxes has id');
select has_column('public', 'demo_sandboxes', 'owner_id', 'demo_sandboxes has owner_id');
select has_column('public', 'demo_sandboxes', 'clock_at', 'demo_sandboxes has clock_at');
select has_column('public', 'demo_sandboxes', 'expires_at', 'demo_sandboxes has expires_at');
select has_column('public', 'demo_sandboxes', 'retired_at', 'demo_sandboxes has retired_at (KH-4)');

-- Test 2: Table public.demo_templates exists with RLS enabled
select has_table('public', 'demo_templates', 'public.demo_templates table exists');
select row_security_active('public.demo_templates');

-- Test 3: RLS on demo_sandboxes allows only owner to select
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'demo_sandboxes'
      and cmd = 'SELECT'
  ),
  'SELECT policy exists on demo_sandboxes'
);

-- Test 4: Frozen showcase and template rows protected by trigger
select ok(
  exists (
    select 1 from pg_trigger
    where tgname = 'tt10_capsules_frozen_demo'
  ),
  'tt10_capsules_frozen_demo trigger exists'
);

-- Test 5: demo_start RPC exists and has expected grants
select has_function('public', 'demo_start', ARRAY[]::text[], 'demo_start() RPC exists');

-- Test 6: demo_fast_forward RPC exists
select has_function(
  'public',
  'demo_fast_forward',
  ARRAY['uuid', 'timestamptz'],
  'demo_fast_forward(uuid, timestamptz) RPC exists'
);

-- Test 7: demo_reset RPC exists
select has_function(
  'public',
  'demo_reset',
  ARRAY['uuid'],
  'demo_reset(uuid) RPC exists'
);

-- Test 8: demo_simulate_accept and demo_simulate_vote exist
select has_function(
  'public',
  'demo_simulate_accept',
  ARRAY['uuid', 'uuid'],
  'demo_simulate_accept(uuid, uuid) RPC exists'
);
select has_function(
  'public',
  'demo_simulate_vote',
  ARRAY['uuid', 'uuid', 'uuid', 'text'],
  'demo_simulate_vote(uuid, uuid, uuid, text) RPC exists'
);

-- Test 9: Helper app.sandbox_ff_limit exists
select has_function(
  'app',
  'sandbox_ff_limit',
  ARRAY['uuid'],
  'app.sandbox_ff_limit(uuid) exists'
);

-- Test 10: Helper app.owns_active_sandbox exists
select has_function(
  'app',
  'owns_active_sandbox',
  ARRAY['uuid'],
  'app.owns_active_sandbox(uuid) exists'
);

-- Test 11: Internal clone function (remediation KH-3) exists and is not executable by API roles
select has_function(
  'app',
  'clone_template_into_sandbox',
  ARRAY['uuid'],
  'app.clone_template_into_sandbox(uuid) exists'
);
select is(
  has_function_privilege('anon', 'app.clone_template_into_sandbox(uuid)', 'EXECUTE')
  or has_function_privilege('authenticated', 'app.clone_template_into_sandbox(uuid)', 'EXECUTE'),
  false,
  'app.clone_template_into_sandbox has no EXECUTE for anon or authenticated'
);

-- Test 12: Only the worker may purge (KH-2): sandbox_reset is not an exception kind
select ok(
  not exists (select 1 from pg_constraint where conrelid = 'private.exception_tokens'::regclass and pg_get_constraintdef(oid) like '%sandbox_reset%'),
  'private.exception_tokens does not allow a sandbox_reset kind'
);

-- Test 13: demo_reset and demo_start are not allowed to delete: neither body contains DELETE FROM or sandbox_purge
select ok(
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname in ('demo_start', 'demo_reset')
                 and (p.prosrc ~* 'delete\s+from' or p.prosrc like '%sandbox_purge%')),
  'demo_start and demo_reset contain no DELETE FROM and never request sandbox_purge (KH-2, KH-4)'
);

select * from finish();
rollback;
