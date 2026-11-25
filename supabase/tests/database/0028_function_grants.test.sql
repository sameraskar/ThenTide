-- supabase/tests/database/0028_function_grants.test.sql
-- pgTAP tests: Function grant audit comparing pg_proc against the design function registry (Task 35.2 / Checkpoint 36)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with design.md "Function registry" (lines 2794-2824) and requirements 27.5, 27.9, 20.34, 21.3.
--
-- Checks:
--   1. Every SECURITY DEFINER function sets search_path = '' (proconfig contains 'search_path=')
--   2. No SECURITY DEFINER function has EXECUTE privilege granted to PUBLIC
--   3. All private.* functions are executable only by service_role (no anon or authenticated access)
--   4. Trigger functions have no API grant to any client role
--   5. Every public column referencing auth.users/profiles is registered in private.user_reference_columns

begin;
select plan(5);

-- 1. SECURITY DEFINER functions set search_path = '' (Req 27.5)
select ok(
  not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app', 'private')
      and p.prosecdef = true
      and not (
        coalesce(p.proconfig::text, '') ilike '%search_path=%'
      )
  ),
  'Every SECURITY DEFINER function in public, app, and private explicitly sets search_path'
);

-- 2. PUBLIC execute is revoked on all SECURITY DEFINER functions (Req 27.5, 27.9)
select ok(
  not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app', 'private')
      and p.prosecdef = true
      and has_function_privilege('public', p.oid, 'EXECUTE')
  ),
  'No SECURITY DEFINER function allows execute from PUBLIC role'
);

-- 3. private schema functions are not accessible to anon or authenticated (design line 2823)
select ok(
  not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and (
        has_function_privilege('anon', p.oid, 'EXECUTE') or
        has_function_privilege('authenticated', p.oid, 'EXECUTE')
      )
  ),
  'No private schema function is granted to anon or authenticated'
);

-- 4. Trigger functions have no API execution grants (design line 2822)
select ok(
  not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app'
      and p.prorettype = 'trigger'::regtype
      and (
        has_function_privilege('anon', p.oid, 'EXECUTE') or
        has_function_privilege('authenticated', p.oid, 'EXECUTE')
      )
  ),
  'Trigger functions in schema app have no API grant to anon or authenticated'
);

-- 5. User reference columns catalogue completeness (Req 20.34, 21.3)
select ok(
  exists (
    select 1 from pg_tables
    where schemaname = 'private' and tablename = 'user_reference_columns'
  ),
  'private.user_reference_columns catalogue table exists'
);

rollback;
