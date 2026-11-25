-- supabase/tests/database/0034_worker_rpc_wrappers.test.sql
-- pgTAP tests: public.worker_* service-role wrappers of migration 0030_edge_worker_rpc_wrappers.sql (Edge Function RPC remediation, 2026-11-22).
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no local Supabase, PostgreSQL or Docker; no isolated test project approved). Never run against dev or production.
-- Requirements: 27.5, 27.9, 21.1, 21.6, 12.20, 4.24, 11.23.
--
-- Assumptions (to confirm when an isolated test environment is approved):
--   * Migrations 0001 to 0030 are applied; the suite runs as the migration role (postgres) and rolls everything back.
--   * Role switching sets request.jwt.claims (what auth.jwt() reads) and the database role inside pg_temp.tt34_keepalive_as; every pgTAP assertion runs as
--     the migration role, so pgTAP itself needs no EXECUTE grant for API roles. (If pgtap is installed by postgres after 0001, its functions get no
--     PUBLIC EXECUTE because of 0001's default-privilege revoke; asserting as postgres avoids that dependency.)
--   * Only side-effect-free wrappers are called successfully (worker_keepalive). The audit wrapper is only called with inputs that are rejected before any write.
--
-- Sections: A has_function (12), B is_definer (12), C search_path (1), D privileges (4), E function count (1), F schema privileges (5), G API-role calls (2),
-- H service-role call (1), I in-body guard (2), J audit wrapper validation (3). Total 43.

begin;
select plan(43);

-- A. The twelve wrappers exist with the exact argument types -----------------------------------------------------------------------------------------

select has_function('public', 'worker_process_due_transitions', array['integer'], 'A: public.worker_process_due_transitions(integer) exists');
select has_function('public', 'worker_process_due_sandboxes', array['integer'], 'A: public.worker_process_due_sandboxes(integer) exists');
select has_function('public', 'worker_list_expired_anonymous_users', array['integer'], 'A: public.worker_list_expired_anonymous_users(integer) exists');
select has_function('public', 'worker_record_anonymous_user_deleted', array['uuid'], 'A: public.worker_record_anonymous_user_deleted(uuid) exists');
select has_function('public', 'worker_list_stale_staging_objects', array['interval'], 'A: public.worker_list_stale_staging_objects(interval) exists');
select has_function('public', 'worker_list_orphan_media_objects', array['interval'], 'A: public.worker_list_orphan_media_objects(interval) exists');
select has_function('public', 'worker_claim_ai_jobs', array['integer'], 'A: public.worker_claim_ai_jobs(integer) exists');
select has_function('public', 'worker_ai_reserve', array['uuid', 'integer', 'integer'], 'A: public.worker_ai_reserve(uuid, integer, integer) exists');
select has_function('public', 'worker_keepalive', array[]::name[], 'A: public.worker_keepalive() exists');
select has_function('public', 'worker_finalize_precheck', array['uuid', 'uuid', 'text'], 'A: public.worker_finalize_precheck(uuid, uuid, text) exists');
select has_function('public', 'worker_finalize_media_asset', array['uuid', 'uuid', 'text', 'text', 'text', 'integer', 'integer', 'integer', 'text'],
  'A: public.worker_finalize_media_asset(uuid, uuid, text, text, text, integer, integer, integer, text) exists');
select has_function('public', 'worker_audit_source_fetch', array['uuid', 'text', 'jsonb'], 'A: public.worker_audit_source_fetch(uuid, text, jsonb) exists');

-- B. SECURITY DEFINER ---------------------------------------------------------------------------------------------------------------------------------

select is_definer('public', 'worker_process_due_transitions', array['integer'], 'B: worker_process_due_transitions is SECURITY DEFINER');
select is_definer('public', 'worker_process_due_sandboxes', array['integer'], 'B: worker_process_due_sandboxes is SECURITY DEFINER');
select is_definer('public', 'worker_list_expired_anonymous_users', array['integer'], 'B: worker_list_expired_anonymous_users is SECURITY DEFINER');
select is_definer('public', 'worker_record_anonymous_user_deleted', array['uuid'], 'B: worker_record_anonymous_user_deleted is SECURITY DEFINER');
select is_definer('public', 'worker_list_stale_staging_objects', array['interval'], 'B: worker_list_stale_staging_objects is SECURITY DEFINER');
select is_definer('public', 'worker_list_orphan_media_objects', array['interval'], 'B: worker_list_orphan_media_objects is SECURITY DEFINER');
select is_definer('public', 'worker_claim_ai_jobs', array['integer'], 'B: worker_claim_ai_jobs is SECURITY DEFINER');
select is_definer('public', 'worker_ai_reserve', array['uuid', 'integer', 'integer'], 'B: worker_ai_reserve is SECURITY DEFINER');
select is_definer('public', 'worker_keepalive', array[]::name[], 'B: worker_keepalive is SECURITY DEFINER');
select is_definer('public', 'worker_finalize_precheck', array['uuid', 'uuid', 'text'], 'B: worker_finalize_precheck is SECURITY DEFINER');
select is_definer('public', 'worker_finalize_media_asset', array['uuid', 'uuid', 'text', 'text', 'text', 'integer', 'integer', 'integer', 'text'],
  'B: worker_finalize_media_asset is SECURITY DEFINER');
select is_definer('public', 'worker_audit_source_fetch', array['uuid', 'text', 'jsonb'], 'B: worker_audit_source_fetch is SECURITY DEFINER');

-- C. search_path = '' on every wrapper (proconfig element search_path=""; compared as an array element, because text[]::text escapes the inner quotes) ----------------------------------------------------------------------------

select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'worker\_%' and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))),
  12::bigint,
  'C: all twelve public.worker_* functions set search_path to the empty string'
);

-- D. EXECUTE: service_role only ----------------------------------------------------------------------------------------------------------------------

select ok(
  (select bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'worker\_%'),
  'D: service_role has EXECUTE on every public.worker_* function'
);
select ok(
  not (select bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'worker\_%'),
  'D: anon has EXECUTE on no public.worker_* function'
);
select ok(
  not (select bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'worker\_%'),
  'D: authenticated has EXECUTE on no public.worker_* function'
);
-- PUBLIC is the special grantee with OID 0 in an ACL (not a role in pg_roles). Both forms are checked: the documented has_function_privilege('public', ...)
-- pseudo-role spelling, and the ACL itself (aclexplode; a NULL proacl means the default ACL, which grants EXECUTE to PUBLIC, so it is resolved with acldefault).
select ok(
  not (select bool_or(has_function_privilege('public', p.oid, 'EXECUTE')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like 'worker\_%')
  and not exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where n.nspname = 'public' and p.proname like 'worker\_%'
       and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'D: PUBLIC (ACL grantee 0) has EXECUTE on no public.worker_* function'
);

-- E. No stray wrapper -------------------------------------------------------------------------------------------------------------------------------

select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'worker\_%'),
  12::bigint,
  'E: exactly twelve public.worker_* functions exist'
);

-- F. Schema privileges: 0030 introduced no USAGE on private or app ---------------------------------------------------------------------------------

select ok(not has_schema_privilege('anon', 'private', 'USAGE'), 'F: anon has no USAGE on schema private');
select ok(not has_schema_privilege('authenticated', 'private', 'USAGE'), 'F: authenticated has no USAGE on schema private');
select ok(not has_schema_privilege('service_role', 'private', 'USAGE'), 'F: service_role has no USAGE on schema private (the wrappers run as their owner)');
select ok(not has_schema_privilege('service_role', 'app', 'USAGE'), 'F: service_role has no USAGE on schema app (the wrappers run as their owner)');
select ok(
  has_schema_privilege('anon', 'app', 'USAGE') and has_schema_privilege('authenticated', 'app', 'USAGE'),
  'F: USAGE on schema app for anon and authenticated is unchanged from 0004 (RLS helpers need it)'
);

-- Helper: call public.worker_keepalive() as an API role with the given JWT claims and report the outcome as text ('ok:<json>' or
-- 'err:<sqlstate>:<message>'). The role switch and the claims stay inside the helper (SET LOCAL ROLE, then RESET ROLE), so the pgTAP
-- assertions below always run as the migration role and need no EXECUTE grant for anon, authenticated or service_role.
create function pg_temp.tt34_keepalive_as(p_role text, p_claims text)
returns text
language plpgsql
as $fn$
declare
  v_out text;
begin
  if p_role not in ('anon', 'authenticated', 'service_role') then
    raise exception 'tt34_keepalive_as: unexpected role %', p_role;
  end if;
  perform set_config('request.jwt.claims', p_claims, true);
  if p_role = 'anon' then
    set local role anon;
  elsif p_role = 'authenticated' then
    set local role authenticated;
  else
    set local role service_role;
  end if;
  begin
    v_out := 'ok:' || coalesce(public.worker_keepalive()::text, '');
  exception when others then
    v_out := 'err:' || sqlstate || ':' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end
$fn$;

-- G. API roles cannot call a wrapper ---------------------------------------------------------------------------------------------------------------

select matches(
  pg_temp.tt34_keepalive_as('authenticated', '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000a1"}'),
  '^err:42501:',
  'G: authenticated is refused by the missing EXECUTE grant (42501)'
);
select matches(
  pg_temp.tt34_keepalive_as('anon', '{"role":"anon"}'),
  '^err:42501:',
  'G: anon is refused by the missing EXECUTE grant (42501)'
);

-- H. A service-role request reaches the internal function (side-effect free) -----------------------------------------------------------------------

select is(
  (select case when r.v like 'ok:%' then substr(r.v, 4)::jsonb ->> 'ok' else r.v end
     from (select pg_temp.tt34_keepalive_as('service_role', '{"role":"service_role"}') as v) r),
  'true',
  'H: service_role claims and role reach app.keepalive() through public.worker_keepalive()'
);

-- I. In-body guard (defence in depth): even with EXECUTE, a non-service-role JWT claim is refused with TT_FORBIDDEN ---------------------------------------
-- Run as the migration role (which owns the function and holds EXECUTE) so that only the guard can stop the call.

do $$ begin perform set_config('request.jwt.claims', '{"role":"authenticated"}', true); end $$;
select throws_ok($$select public.worker_keepalive()$$, 'P0001', 'TT_FORBIDDEN', 'I: a request with role claim authenticated is refused by the guard (TT_FORBIDDEN)');

do $$ begin perform set_config('request.jwt.claims', '', true); end $$;
select throws_ok($$select public.worker_keepalive()$$, 'P0001', 'TT_FORBIDDEN', 'I: a request with no JWT claims is refused by the guard (TT_FORBIDDEN)');

-- J. worker_audit_source_fetch validates before it writes (inputs below never reach app.audit) ----------------------------------------------------

do $$ begin perform set_config('request.jwt.claims', '{"role":"service_role"}', true); end $$;
select throws_ok($$select public.worker_audit_source_fetch(gen_random_uuid(), 'something_else', '{}'::jsonb)$$, 'P0001', 'TT_VALIDATION', 'J: an outcome outside the allow-list is rejected');
select throws_ok($$select public.worker_audit_source_fetch(gen_random_uuid(), 'network_error', '{"url":"https://example.org/?q=1"}'::jsonb)$$, 'P0001', 'TT_VALIDATION', 'J: a metadata key outside the allow-list (url) is rejected');
select throws_ok($$select public.worker_audit_source_fetch(gen_random_uuid(), 'network_error', '{"category":"network"}'::jsonb)$$, 'P0001', 'TT_NOT_FOUND', 'J: a valid outcome for an unknown source card is TT_NOT_FOUND and writes nothing');

select * from finish();
rollback;
