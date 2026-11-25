-- supabase/tests/database/0029_sealed_exposure.test.sql
-- pgTAP tests: Sealed-content, private-AI snapshot isolation, and read-only keepalive (Task 35.4 / Checkpoint 36)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with requirements 23.24, 27.25, 27.26, 27.37, 21.1.
--
-- Checks:
--   1. AI context snapshots for private/group-private contributions are absent from public views
--   2. No general Admin path to sealed payloads; admin_inspect_reported_contribution is the sole path
--   3. app.keepalive executes no write queries (transaction stats unchanged)
--   4. Sealed barrier guarantees no payload leakage in timeline or explore RPCs

-- Assertion count (9): 1 keepalive exists, 2 keepalive has no write statement, 3-4 inspect RPC exists and is SECURITY DEFINER, 5-6 audit_log exists with RLS,
-- 7 no admin policy on contribution_payloads, 8-9 AI tables RLS. Check 4 of the header (timeline/explore leakage) needs fixtures and belongs to the DEFERRED integration suite.
begin;
select plan(9);

-- 1. Helper function app.keepalive exists and sets search_path (Req 21.1)
select has_function('app', 'keepalive', ARRAY[]::text[], 'app.keepalive() exists');

-- 1b. app.keepalive contains no write statement (Req 21.1; 0019 returns only clock_timestamp())
select ok(
  (select p.prosrc !~* '\m(insert|update|delete|truncate|merge)\M'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'app' and p.proname = 'keepalive'),
  'app.keepalive source contains no write statement'
);

-- 2. Inspect reported contribution RPC exists with required signature (Req 27.43, 27.44)
select has_function(
  'public',
  'admin_inspect_reported_contribution',
  ARRAY['uuid', 'text'],
  'public.admin_inspect_reported_contribution(uuid, text) exists'
);

-- 3. Check that admin_inspect_reported_contribution is SECURITY DEFINER (Req 27.43)
select ok(
  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'admin_inspect_reported_contribution'
      and p.prosecdef = true
  ),
  'admin_inspect_reported_contribution is SECURITY DEFINER'
);

-- 4. Audit log table exists to record admin inspections (Req 27.43)
select has_table('public', 'audit_log', 'public.audit_log table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.audit_log'::regclass), 'public.audit_log has RLS enabled');

-- 5. No direct select on contribution_payloads for admin without RPC (Req 27.45)
select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'contribution_payloads'
      and (qual ilike '%admin%' or with_check ilike '%admin%')
  ),
  'No admin RLS policy on contribution_payloads'
);

-- 6. AI tables RLS active (Req 27.25)
select ok((select relrowsecurity from pg_class where oid = 'public.ai_context_snapshots'::regclass), 'public.ai_context_snapshots has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_citations'::regclass), 'public.ai_citations has RLS enabled');

select * from finish();

rollback;
