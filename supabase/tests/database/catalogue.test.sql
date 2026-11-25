-- pgTAP tests: catalogue and privilege baseline of the ThenTide database (migrations 0001 to 0006; 0007 is covered by the catalogue-wide scans only).
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no database test environment, task 5.3 DEFERRED). Never run against the dev or production project.
--
-- Aligned with migrations: 0005 24312d589869adfc0b8bfc4db4a272d382c90ec0820da1959cc03c038f138548 / 0006 c338b69233ea3e018e83d1555b361656f8fb1b909ad8542c577bb4f25bfb440b / 0007 c804794f84a48c6feccd2abf7c930ca110693e637e08e378b52ed7a5626281a5
--
-- Purpose: structural checks read from the PostgreSQL catalogue only. No rows are written and no role is switched.
--   1. Row level security is enabled on every table in schema public (Req 27.1, 27.2).
--   2. No INSERT, UPDATE, DELETE or TRUNCATE privilege for anon, authenticated or PUBLIC on any table, view or foreign table in public, app or private
--      (table level, and column level for INSERT and UPDATE) (Req 27.5, 27.9, 3.11 as the basis of the sealed barrier).
--   3. Every SECURITY DEFINER function in app, private and public has search_path="" in proconfig (Req 27.1, 27.2).
--   4. No PUBLIC EXECUTE on any function in app and private (checked with has_function_privilege and with aclexplode).
--   5. The 31 app.* enum types exist (migration 0001).
-- Requirements: 3.9, 3.10, 3.11, 5.15, 6.15, 7.20, 27.1, 27.2, 27.5, 27.9, 23.16 (tasks.md 5.12).
--
-- Design of the suite:
--   * Self-contained: no _helpers.sql, no tests.as(...) (task 5.3 is DEFERRED). API roles are checked with the catalogue privilege functions
--     (has_table_privilege, has_any_column_privilege, has_function_privilege) and never through SET ROLE.
--   * Each "none allowed" assertion compares a string of offenders with the empty string, so a failure prints the offending object names.
--   * Objects owned by an extension (pg_depend deptype 'e') are ignored, so a pgTAP installation in schema public cannot add noise.
--
-- DOCUMENTED EXCLUSION (assertion 8): public.rls_auto_enable is the Supabase-managed event-trigger function that enables RLS on new tables. It is not
--   created by this project, must not be modified (0001 review notes) and is the ONLY function excluded from the search_path check. It is excluded by
--   exact schema and name in the query of assertion 8. Any other SECURITY DEFINER function without search_path="" makes the assertion fail.
--
-- Assertions that depend on objects from later tasks are NOT written (listed as gaps, do not add them before the tables exist):
--   * Tables created after 0006 (events, event_records, event_posts, source_cards, notifications, reports, moderation_actions, ai_* tables, annual
--     tables): assertion 1, 3 to 7 cover them automatically once they exist (they scan the catalogue), but assertion 2 lists only the 19 tables of 0002
--     and 0003 and must be extended by each migration that adds a table. Assertion 9 (>= 33) and assertion 13 (exactly 31 enums) must be revisited if a
--     later migration adds SECURITY DEFINER functions on purpose (9 is a lower bound, so more functions are fine) or a new enum type (13 is exact).
--     Assertion 15 and 18 list function signatures exactly; a later migration that renames or re-signs one of them must update the list.
--   * The Storage staging-upload exception (Storage INSERT policies on storage.objects) is outside schema public/app/private and is a task 11.x check.
--   * The private.* worker functions (task 17.x) do not exist yet; the private schema currently contains the three exception functions of 0006 (assertions
--     14 and 15) and the table private.exception_tokens (16 and 17). Later private functions are covered by assertions 8, 10, 11 and 14 automatically.
--   * The public_profiles view (task 7.1) will be scanned by assertions 3 to 7 once it exists (SELECT only is expected).
--   * RLS policies (the RLS matrix, tasks 5.10 and 35.1) and the full allowlist of API-executable helpers are NOT asserted here: they belong to the
--     permission tests (5.13, 35.x). The column-level SELECT surface of 0005 and the signatures of the 0005 helpers ARE asserted (14 to 25, see below).
--
-- Count of SECURITY DEFINER functions behind assertion 9 (lower bound 33; recounted from the migrations with a script in Pass 2, create-function headers
--   containing "security definer"): 0001: app.audit (1). 0004: clock_for, is_full_user, is_admin, require_full_user, require_demo_operator, capsule_state,
--   invitation_state, eor_state, frozen_roster (9; add_horizon is SECURITY INVOKER by design, asserted in assertion 19). 0005: owns_active_sandbox,
--   is_audience, is_audience_of, contribution_in_public_output, can_read_capsule_meta, can_read_payload, can_read_media, can_read_reflection_parent (8).
--   0006: twelve app trigger functions (block_frozen_demo_writes, assert_same_scope, guard_sealed_capsule, guard_contract_version_immutable,
--   guard_append_only, guard_eor_row, guard_capsule_lifecycle, payload_hash, media_limit, guard_roster_insert, guard_reflection_state,
--   assert_roster_complete) and three private functions (enable_exception, disable_exception, exception_active) = 15.
--   Total through 0006: 1 + 9 + 8 + 15 = 33. 0007 (unapplied at authoring time) adds app.on_auth_user_created, public.update_profile and
--   public.acknowledge_event_room_notice (3, total 36); assertions 8, 10, 11 and 14 scan them automatically once applied, so the lower bound stays 33
--   (valid with or without 0007). app.fail is SECURITY INVOKER by design.
--   Triggers: 0006 creates 46 (43 BEFORE row triggers tt10 to tt40 and the 3 tt50 constraint triggers); 0007 adds on_auth_user_created on auth.users (outside
--   schema public, not counted by assertion 28).
--
-- Added by the A6 re-alignment (assertions 14 to 25; catalogue reads only, no rows written, no role switched):
--   14 the private functions have no EXECUTE for PUBLIC, anon, authenticated or service_role; 15 the 15 functions of 0006 exist and are SECURITY DEFINER;
--   16 and 17 private.exception_tokens has RLS on and no privilege of any kind for PUBLIC, anon, authenticated, service_role; 18 the 8 helpers of 0005 exist,
--   are SECURITY DEFINER and executable by anon and authenticated but not by PUBLIC; 19 app.add_horizon is IMMUTABLE SECURITY INVOKER with search_path="";
--   20 to 25 the column-level SELECT surface of 0005 (grant matrix in the header of 0005): no table-level SELECT for anon or authenticated, anon and
--   authenticated deny lists, no readable sandbox_id column, no grant on admin_users, demo_templates and worker_errors, and positive controls so the deny
--   assertions are not vacuous. Only has_column_privilege / has_any_column_privilege / has_table_privilege are used (no SET ROLE).
--   Added by Pass 2 (assertions 26 to 29, alignment with the final 0006): 26 signatures, argument names, defaults and return types of the three private
--   exception functions; 27 the three tt50 roster constraint triggers (constraint triggers, deferrable, initially deferred, AFTER ROW, enabled, on the right
--   table, calling app.assert_roster_complete); 28 exactly 46 tt* triggers in schema public, all enabled; 29 app.assert_roster_complete has no EXECUTE for
--   PUBLIC, anon, authenticated or service_role. The 12 trigger functions are also listed in assertions 12 and 15.
--   NOT asserted here: that a policy expression works with column grants only (PostgreSQL behaviour described in the 0005 header; it needs a real role
--   switch and rows, so it belongs to the DEFERRED permission tests 5.13 and 35.x).

begin;
select plan(29);

-- A. Row level security --------------------------------------------------------------------------------------------------------------------------

-- 1. RLS enabled on every ordinary and partitioned table in schema public.
select is(
  (select coalesce(string_agg(n.nspname || '.' || c.relname, ', ' order by c.relname), '')
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
      and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')),
  '',
  'rls: row level security is enabled on every table in schema public'
);

-- 2. The 19 tables created by 0002 and 0003 exist (guards assertion 1 against passing on an empty schema). Extend this list with every new table.
select is(
  (select coalesce(string_agg(t.n, ', ' order by t.n), '')
     from unnest(array[
       'demo_templates', 'demo_sandboxes', 'profiles', 'admin_users', 'capsules', 'capsule_contract_versions', 'contract_acceptances',
       'invitations', 'capsule_members', 'capsule_roster_snapshots', 'capsule_contributions', 'contribution_payloads', 'media_assets',
       'contribution_reflections', 'early_open_requests', 'early_open_votes', 'audit_log', 'worker_errors', 'content_blocklist'
     ]) as t(n)
    where to_regclass('public.' || t.n) is null),
  '',
  'catalogue: all 19 tables of migrations 0002 and 0003 exist in schema public'
);

-- B. No client write privileges -------------------------------------------------------------------------------------------------------------------

-- 3. anon: no table-level INSERT, UPDATE, DELETE or TRUNCATE on any relation in public, app, private.
select is(
  (select coalesce(string_agg(n.nspname || '.' || c.relname || ':' || p.priv, ', ' order by n.nspname, c.relname, p.priv), '')
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) as p(priv)
    where n.nspname in ('public', 'app', 'private')
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_table_privilege('anon', c.oid, p.priv)),
  '',
  'grants: anon has no INSERT, UPDATE, DELETE or TRUNCATE on any relation in public, app or private'
);

-- 4. authenticated: same.
select is(
  (select coalesce(string_agg(n.nspname || '.' || c.relname || ':' || p.priv, ', ' order by n.nspname, c.relname, p.priv), '')
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) as p(priv)
    where n.nspname in ('public', 'app', 'private')
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_table_privilege('authenticated', c.oid, p.priv)),
  '',
  'grants: authenticated has no INSERT, UPDATE, DELETE or TRUNCATE on any relation in public, app or private'
);

-- 5. anon: no column-level INSERT or UPDATE either (has_table_privilege does not see column grants).
select is(
  (select coalesce(string_agg(n.nspname || '.' || c.relname, ', ' order by n.nspname, c.relname), '')
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app', 'private')
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_any_column_privilege('anon', c.oid, 'INSERT, UPDATE')),
  '',
  'grants: anon has no column-level INSERT or UPDATE privilege on any relation in public, app or private'
);

-- 6. authenticated: same.
select is(
  (select coalesce(string_agg(n.nspname || '.' || c.relname, ', ' order by n.nspname, c.relname), '')
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app', 'private')
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE')),
  '',
  'grants: authenticated has no column-level INSERT or UPDATE privilege on any relation in public, app or private'
);

-- 7. PUBLIC (grantee 0 in the ACL) holds no write privilege on any relation in public, app or private.
select is(
  (select coalesce(string_agg(n.nspname || '.' || c.relname || ':' || a.privilege_type, ', ' order by n.nspname, c.relname, a.privilege_type), '')
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) as a
    where n.nspname in ('public', 'app', 'private')
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and a.grantee = 0
      and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
  '',
  'grants: PUBLIC holds no INSERT, UPDATE, DELETE or TRUNCATE on any relation in public, app or private'
);

-- C. Functions -------------------------------------------------------------------------------------------------------------------------------------

-- 8. Every SECURITY DEFINER function in app, private and public has search_path="" in proconfig.
--    Explicit documented exclusion: public.rls_auto_enable (Supabase-managed, see the header).
select is(
  (select coalesce(string_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ' order by n.nspname, p.proname), '')
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app', 'private', 'public')
      and p.prosecdef
      and not (n.nspname = 'public' and p.proname = 'rls_auto_enable')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) as cfg where cfg = 'search_path=""')),
  '',
  'functions: every SECURITY DEFINER function in app, private and public sets search_path="" (excluding public.rls_auto_enable)'
);

-- 9. Non-vacuity of assertion 8: the scan sees at least the 33 SECURITY DEFINER functions of 0001, 0004, 0005 and 0006 (lower bound, see the header).
select cmp_ok(
  (select count(*)::int
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app', 'private', 'public')
      and p.prosecdef
      and not (n.nspname = 'public' and p.proname = 'rls_auto_enable')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')),
  '>=',
  33,
  'functions: at least 33 SECURITY DEFINER functions are in scope of the search_path check (assertion 8 is not vacuous)'
);

-- 10. No PUBLIC EXECUTE on any function in app and private (privilege function; 'public' denotes the PUBLIC pseudo-role).
select is(
  (select coalesce(string_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ' order by n.nspname, p.proname), '')
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app', 'private')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
      and has_function_privilege('public', p.oid, 'EXECUTE')),
  '',
  'functions: PUBLIC has no EXECUTE on any function in app or private (has_function_privilege)'
);

-- 11. Same through the ACL: a null proacl means the default (PUBLIC EXECUTE), an explicit grantee 0 entry means PUBLIC EXECUTE.
select is(
  (select coalesce(string_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ' order by n.nspname, p.proname), '')
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app', 'private')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
      and (p.proacl is null
           or exists (select 1 from aclexplode(p.proacl) as a where a.grantee = 0 and a.privilege_type = 'EXECUTE'))),
  '',
  'functions: no function in app or private has a null ACL or a PUBLIC EXECUTE entry (aclexplode)'
);

-- 12. The internal functions (error and audit helpers, identity guards, add_horizon, the twelve trigger functions of 0006 and the 0007 auth trigger function)
--     are not executable by anon or authenticated.
--     This is a deny list, so it stays valid when later migrations add RLS helpers that anon and authenticated may execute.
select is(
  (select coalesce(string_agg(r.role_name || ' -> ' || n.nspname || '.' || p.proname, ', ' order by r.role_name, p.proname), '')
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    cross join (values ('anon'), ('authenticated')) as r(role_name)
    where n.nspname = 'app'
      and p.proname in (
        'fail', 'audit', 'add_horizon', 'require_full_user', 'require_demo_operator',
        'block_frozen_demo_writes', 'assert_same_scope', 'guard_sealed_capsule', 'guard_contract_version_immutable',
        'guard_append_only', 'guard_eor_row', 'guard_capsule_lifecycle', 'payload_hash', 'media_limit',
        'guard_roster_insert', 'guard_reflection_state', 'assert_roster_complete', 'on_auth_user_created')
      and has_function_privilege(r.role_name, p.oid, 'EXECUTE')),
  '',
  'functions: anon and authenticated have no EXECUTE on the internal helpers, guards and trigger functions'
);

-- D. Enumerated types ---------------------------------------------------------------------------------------------------------------------------------

-- 13. Exactly the 31 enum types of migration 0001 exist in schema app (enums_are fails on a missing and on an extra enum).
select enums_are(
  'app',
  array[
    'capsule_kind', 'capsule_status', 'visibility', 'filling_window', 'opening_horizon', 'contribution_type', 'invitation_status', 'eor_status',
    'vote_decision', 'event_category', 'event_status', 'event_phase', 'event_record_kind', 'prediction_subkind', 'metadata_status', 'ai_status',
    'ai_job_type', 'ai_job_status', 'ai_classification', 'evidence_label', 'outcome_label', 'notification_type', 'report_category',
    'report_status', 'moderation_state', 'moderation_action', 'content_check', 'demo_scope', 'profile_kind', 'theme_preference', 'target_type'
  ],
  'types: the 31 app.* enum types of migration 0001 exist (and no other enum type in schema app)'
);

-- E. Private schema and the exception capability of 0006 (A6 re-alignment) ----------------------------------------------------------------------

-- 14. No function in schema private is executable by PUBLIC, anon or authenticated; service_role holds EXECUTE only on the documented worker functions and
--     has no USAGE on schema private.
-- OUTDATED EXPECTATION corrected 2026-11-23 (remote run): this baseline was written when private held only the three 0006 exception functions. Later
-- migrations deliberately grant service_role EXECUTE on 11 worker functions (0012 finalize_precheck, finalize_media_asset; 0018 process_due_transitions;
-- 0019 the due-worker cleanup functions; 0026 ai_reserve, claim_ai_jobs). Since 0030 the Edge Functions reach them only through the public.worker_*
-- wrappers, and service_role has no USAGE on schema private, so none of them is callable directly by any API role. The assertion now fails on any grant
-- to PUBLIC, anon or authenticated, on any service_role grant outside this list, and on any USAGE on schema private for the four roles.
select is(
  (select coalesce(string_agg(x, ', ' order by x), '')
     from (
       select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') -> ' || r.role_name as x
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        cross join (values ('public'), ('anon'), ('authenticated'), ('service_role')) as r(role_name)
        where n.nspname = 'private'
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
          and has_function_privilege(r.role_name, p.oid, 'EXECUTE')
          and not (r.role_name = 'service_role' and p.oid::regprocedure::text = any (array[
            'private.finalize_precheck(uuid,uuid,text)',
            'private.finalize_media_asset(uuid,uuid,text,text,text,integer,integer,integer,text)',
            'private.process_due_transitions(integer)',
            'private.process_due_sandboxes(integer)',
            'private.list_expired_anonymous_users(integer)',
            'private.anonymous_user_has_foreign_data(uuid)',
            'private.record_anonymous_user_deleted(uuid)',
            'private.list_stale_staging_objects(interval)',
            'private.list_orphan_media_objects(interval)',
            'private.ai_reserve(uuid,integer,integer)',
            'private.claim_ai_jobs(integer)']))
       union all
       select 'USAGE on schema private -> ' || r.role_name
         from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as r(role_name)
        where has_schema_privilege(r.role_name, 'private', 'USAGE')
     ) offenders),
  '',
  'private: no private function is executable by PUBLIC, anon or authenticated, service_role only on the 11 documented worker functions, and no API role has USAGE on private'
);

-- 15. The 15 SECURITY DEFINER functions of 0006 exist with exactly these signatures (12 trigger functions in app, 3 exception functions in private).
select is(
  (select coalesce(string_agg(f.sig, ', ' order by f.sig), '')
     from unnest(array[
       'app.block_frozen_demo_writes()', 'app.assert_same_scope()', 'app.guard_sealed_capsule()', 'app.guard_contract_version_immutable()',
       'app.guard_append_only()', 'app.guard_eor_row()', 'app.guard_capsule_lifecycle()', 'app.payload_hash()', 'app.media_limit()',
       'app.guard_roster_insert()', 'app.guard_reflection_state()', 'app.assert_roster_complete()',
       'private.enable_exception(text, uuid)', 'private.disable_exception(text, uuid)', 'private.exception_active(text, uuid)'
     ]) as f(sig)
    where to_regprocedure(f.sig) is null
       or not (select p.prosecdef from pg_proc p where p.oid = to_regprocedure(f.sig))),
  '',
  'functions: the 15 functions of migration 0006 exist with these signatures and are SECURITY DEFINER'
);

-- 16. private.exception_tokens has row level security enabled (null when the table is missing, which fails the assertion).
select ok(
  (select c.relrowsecurity from pg_class c where c.oid = to_regclass('private.exception_tokens')),
  'private: private.exception_tokens exists and has row level security enabled'
);

-- 17. private.exception_tokens carries no privilege for anon, authenticated, service_role (table level and column level) and no PUBLIC ACL entry.
select is(
  (select coalesce(string_agg(o.what, ', ' order by o.what), '')
     from (
       select r.role_name || ':' || p.priv as what
         from (values ('anon'), ('authenticated'), ('service_role')) as r(role_name)
        cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as p(priv)
        where has_table_privilege(r.role_name, 'private.exception_tokens'::regclass, p.priv)
       union all
       select r.role_name || ':any column privilege'
         from (values ('anon'), ('authenticated'), ('service_role')) as r(role_name)
        where has_any_column_privilege(r.role_name, 'private.exception_tokens'::regclass, 'SELECT, INSERT, UPDATE, REFERENCES')
       union all
       select 'PUBLIC:' || a.privilege_type
         from pg_class c
        cross join lateral aclexplode(c.relacl) as a
        where c.oid = 'private.exception_tokens'::regclass
          and a.grantee = 0
     ) as o),
  '',
  'private: private.exception_tokens has no privilege for PUBLIC, anon, authenticated or service_role'
);

-- F. Helpers of 0005 and the column-level SELECT surface (grant matrix in the header of 0005) -------------------------------------------------------

-- 18. The 8 read helpers of 0005: exist, SECURITY DEFINER, executable by anon and authenticated, not by PUBLIC.
select is(
  (select coalesce(string_agg(f.sig, ', ' order by f.sig), '')
     from unnest(array[
       'app.owns_active_sandbox(uuid)', 'app.is_audience(public.capsules)', 'app.is_audience_of(uuid)',
       'app.contribution_in_public_output(public.capsule_contributions)', 'app.can_read_capsule_meta(public.capsules)',
       'app.can_read_payload(uuid)', 'app.can_read_media(public.media_assets)', 'app.can_read_reflection_parent(uuid)'
     ]) as f(sig)
    where to_regprocedure(f.sig) is null
       or not (select p.prosecdef from pg_proc p where p.oid = to_regprocedure(f.sig))
       or not has_function_privilege('anon', to_regprocedure(f.sig), 'EXECUTE')
       or not has_function_privilege('authenticated', to_regprocedure(f.sig), 'EXECUTE')
       or has_function_privilege('public', to_regprocedure(f.sig), 'EXECUTE')),
  '',
  'functions: the 8 read helpers of migration 0005 exist, are SECURITY DEFINER, executable by anon and authenticated and not by PUBLIC'
);

-- 19. app.add_horizon is the one deliberate exception to "all SECURITY DEFINER" (task 5.7, design: pure IMMUTABLE SECURITY INVOKER) and still sets search_path="".
select ok(
  (select not p.prosecdef and p.provolatile = 'i' and 'search_path=""' = any (p.proconfig)
     from pg_proc p
    where p.oid = to_regprocedure('app.add_horizon(timestamptz, app.opening_horizon)')),
  'functions: app.add_horizon is IMMUTABLE, SECURITY INVOKER and sets search_path=""'
);

-- 20. No API role holds a table-level SELECT on any table in public except the documented post-0006 set below (every 0002/0003 grant is column-level,
--     see 0005). Views are excluded (public_profiles, task 7.1).
-- PRIVACY REVIEW 2026-11-23 (remote run; details in docs/test-runs/2026-11-23/database-tests.md): later migrations grant table-level SELECT on 12 tables
-- (0013 notifications; 0020 events, event_sources, event_posts, event_records, event_follows; 0025 source_cards, source_domain_policies; 0027 reports,
-- moderation_actions; 0029 annual_records, annual_record_items). Each has RLS with a scope predicate: sandbox rows only through app.owns_active_sandbox
-- (0037 for the event tables) or the caller's own row; notifications, follows and reports only for the caller; moderation_actions only for admins. No
-- cross-user row exposure was found. These grants depart from the 0005 column-only convention (internal ai_status / moderation_state columns and the
-- caller's own sandbox_id are readable); narrowing them is an OPEN owner decision. The list is pinned exactly, so any new table-level grant fails here.
select is(
  (select coalesce(string_agg(r.role_name || ' -> ' || c.relname, ', ' order by r.role_name, c.relname), '')
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) as r(role_name)
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and has_table_privilege(r.role_name, c.oid, 'SELECT')
      and (r.role_name || ' -> ' || c.relname) <> all (array[
        'anon -> annual_record_items', 'anon -> annual_records', 'anon -> event_posts', 'anon -> event_records', 'anon -> event_sources', 'anon -> events',
        'anon -> source_cards', 'anon -> source_domain_policies',
        'authenticated -> annual_record_items', 'authenticated -> annual_records', 'authenticated -> event_follows', 'authenticated -> event_posts',
        'authenticated -> event_records', 'authenticated -> event_sources', 'authenticated -> events', 'authenticated -> moderation_actions',
        'authenticated -> notifications', 'authenticated -> reports', 'authenticated -> source_cards', 'authenticated -> source_domain_policies'])),
  '',
  'columns: neither anon nor authenticated holds a table-level SELECT on any table in public outside the 20 documented post-0006 grants'
);

-- 21. anon cannot read identity, consent, moderation, internal or sandbox columns (deny list from the 0005 matrix; has_column_privilege also sees table-level grants).
select is(
  (select coalesce(string_agg(d.t || '.' || d.c, ', ' order by d.t, d.c), '')
     from (values
       ('capsules', 'owner_id'), ('capsules', 'initial_opens_at'), ('capsules', 'public_release_checked_at'), ('capsules', 'showcase_group_key'), ('capsules', 'sandbox_id'),
       ('capsule_contract_versions', 'proposed_by'), ('capsule_contract_versions', 'sandbox_id'),
       ('contract_acceptances', 'user_id'), ('contract_acceptances', 'sandbox_id'),
       ('invitations', 'invitee_id'), ('invitations', 'inviter_id'), ('invitations', 'sandbox_id'),
       ('capsule_members', 'user_id'), ('capsule_members', 'invitation_id'), ('capsule_members', 'sandbox_id'),
       ('capsule_roster_snapshots', 'user_id'), ('capsule_roster_snapshots', 'sandbox_id'),
       ('capsule_contributions', 'author_id'), ('capsule_contributions', 'publish_publicly'), ('capsule_contributions', 'ai_processing_consent'),
       ('capsule_contributions', 'event_id'), ('capsule_contributions', 'source_item_type'), ('capsule_contributions', 'source_item_id'),
       ('capsule_contributions', 'content_check_status'), ('capsule_contributions', 'ai_status'), ('capsule_contributions', 'moderation_state'),
       ('capsule_contributions', 'sandbox_id'),
       ('contribution_payloads', 'payload_sha256'), ('contribution_payloads', 'sandbox_id'),
       ('media_assets', 'bucket'), ('media_assets', 'storage_path'), ('media_assets', 'checksum_sha256'), ('media_assets', 'sandbox_id'),
       ('contribution_reflections', 'author_id'), ('contribution_reflections', 'moderation_state'), ('contribution_reflections', 'sandbox_id'),
       ('early_open_requests', 'requested_by'), ('early_open_requests', 'sandbox_id'),
       ('early_open_votes', 'voter_id'), ('early_open_votes', 'sandbox_id')
     ) as d(t, c)
    where has_column_privilege('anon', ('public.' || d.t)::regclass, d.c, 'SELECT')),
  '',
  'columns: anon has no SELECT on identity, consent, moderation, internal or sandbox columns (owner_id, initial_opens_at, ai_processing_consent, voter_id and the rest of the deny list)'
);

-- 22. authenticated cannot read consent, moderation, storage, owner and release columns either (identity columns of audience-only tables ARE granted to it).
select is(
  (select coalesce(string_agg(d.t || '.' || d.c, ', ' order by d.t, d.c), '')
     from (values
       ('capsules', 'owner_id'), ('capsules', 'initial_opens_at'), ('capsules', 'public_release_checked_at'), ('capsules', 'showcase_group_key'),
       ('capsule_contributions', 'publish_publicly'), ('capsule_contributions', 'ai_processing_consent'), ('capsule_contributions', 'event_id'),
       ('capsule_contributions', 'source_item_type'), ('capsule_contributions', 'source_item_id'), ('capsule_contributions', 'content_check_status'),
       ('capsule_contributions', 'ai_status'), ('capsule_contributions', 'moderation_state'),
       ('contribution_payloads', 'payload_sha256'),
       ('media_assets', 'bucket'), ('media_assets', 'storage_path'), ('media_assets', 'checksum_sha256'),
       ('contribution_reflections', 'moderation_state'),
       ('demo_sandboxes', 'owner_id'), ('demo_sandboxes', 'template_id')
     ) as d(t, c)
    where has_column_privilege('authenticated', ('public.' || d.t)::regclass, d.c, 'SELECT')),
  '',
  'columns: authenticated has no SELECT on owner_id, initial_opens_at, ai_processing_consent, moderation_state, storage_path and the rest of its deny list'
);

-- 23. No sandbox_id column of any table in public is readable by anon or authenticated (the string also reports fewer than 14 sandbox_id columns, so the scan is not vacuous).
select is(
  (select coalesce(string_agg(r.role_name || ' -> ' || c.relname, ', ' order by r.role_name, c.relname), '')
          || case when (select count(*)
                          from pg_attribute a2
                          join pg_class c2 on c2.oid = a2.attrelid
                          join pg_namespace n2 on n2.oid = c2.relnamespace
                         where n2.nspname = 'public' and c2.relkind in ('r', 'p') and a2.attname = 'sandbox_id' and a2.attnum > 0 and not a2.attisdropped) < 14
                  then ' [fewer than 14 sandbox_id columns found]' else '' end
     from pg_attribute a
     join pg_class c on c.oid = a.attrelid
     join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) as r(role_name)
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and a.attname = 'sandbox_id'
      and a.attnum > 0
      and not a.attisdropped
      and has_column_privilege(r.role_name, c.oid, a.attnum, 'SELECT')
      -- PRIVACY REVIEW 2026-11-23: the post-0006 tables of assertion 20 expose sandbox_id through their table-level grant. Their policies admit a row
      -- with a non-null sandbox_id only for the owner of that active sandbox (or the caller's own follow / notification), so the value a caller can read is
      -- the id of the caller's own sandbox; no other user's sandbox id is reachable. Pinned exactly; any other readable sandbox_id column fails.
      and (r.role_name || ' -> ' || c.relname) <> all (array[
        'anon -> annual_record_items', 'anon -> annual_records', 'anon -> event_posts', 'anon -> event_records', 'anon -> event_sources', 'anon -> events',
        'anon -> source_cards',
        'authenticated -> annual_record_items', 'authenticated -> annual_records', 'authenticated -> event_follows', 'authenticated -> event_posts',
        'authenticated -> event_records', 'authenticated -> event_sources', 'authenticated -> events', 'authenticated -> notifications',
        'authenticated -> source_cards'])),
  '',
  'columns: neither anon nor authenticated can SELECT any sandbox_id column outside the 16 documented post-0006 tables (own-sandbox rows only)'
);

-- 24. No privilege of any kind (table or column level) on the tables without a read rule, and none for anon on the authenticated-only tables.
select is(
  (select coalesce(string_agg(d.role_name || ' -> ' || d.t, ', ' order by d.role_name, d.t), '')
     from (values
       ('anon', 'admin_users'), ('anon', 'demo_templates'), ('anon', 'worker_errors'),
       ('authenticated', 'admin_users'), ('authenticated', 'demo_templates'), ('authenticated', 'worker_errors'),
       ('anon', 'profiles'), ('anon', 'demo_sandboxes'), ('anon', 'audit_log'), ('anon', 'content_blocklist')
     ) as d(role_name, t)
    where has_any_column_privilege(d.role_name, ('public.' || d.t)::regclass, 'SELECT, INSERT, UPDATE, REFERENCES')),
  '',
  'columns: admin_users, demo_templates and worker_errors have no API grant; anon has none on profiles, demo_sandboxes, audit_log or content_blocklist'
);

-- 25. Positive controls: documented granted columns are selectable, so assertions 20 to 24 do not pass on a table that was emptied of grants.
select is(
  (select coalesce(string_agg(d.role_name || ' ' || d.t || '.' || d.c, ', ' order by d.role_name, d.t, d.c), '')
     from (values
       ('anon', 'capsules', 'id'), ('anon', 'capsules', 'title'), ('anon', 'capsules', 'status'), ('anon', 'capsule_contributions', 'content_type'),
       ('anon', 'contribution_payloads', 'body_text'), ('anon', 'early_open_votes', 'decision'),
       ('authenticated', 'capsules', 'sealing_deadline'), ('authenticated', 'capsule_contributions', 'author_id'), ('authenticated', 'capsule_members', 'user_id'),
       ('authenticated', 'early_open_votes', 'voter_id'), ('authenticated', 'profiles', 'handle'), ('authenticated', 'demo_sandboxes', 'clock_at'),
       ('anon', 'capsule_roster_snapshots', 'frozen_at'), ('authenticated', 'capsule_roster_snapshots', 'user_id')
     ) as d(role_name, t, c)
    where not has_column_privilege(d.role_name, ('public.' || d.t)::regclass, d.c, 'SELECT')),
  '',
  'columns: the documented granted columns (capsules.title, capsule_contributions.author_id, early_open_votes.voter_id and others) are selectable'
);

-- G. Alignment with the final 0006 (Pass 2) ----------------------------------------------------------------------------------------------------------

-- 26. The three private exception functions keep their documented argument names, one defaulted argument (the scope) and return types.
select is(
  (select coalesce(string_agg(f.sig, ', ' order by f.sig), '')
     from (values
       ('private.enable_exception(text, uuid)', array['p_kind', 'p_scope'], 'void'),
       ('private.disable_exception(text, uuid)', array['p_kind', 'p_scope'], 'void'),
       ('private.exception_active(text, uuid)', array['p_kind', 'p_scope'], 'boolean')
     ) as f(sig, argnames, rettype)
    where not exists (
      select 1
        from pg_proc p
       where p.oid = to_regprocedure(f.sig)
         and p.proargnames = f.argnames
         and p.pronargdefaults = 1
         and p.prorettype = f.rettype::regtype)),
  '',
  'private: enable_exception, disable_exception and exception_active keep (p_kind text, p_scope uuid default null) and their return types'
);

-- 27. The three tt50 roster triggers are AFTER ROW constraint triggers, DEFERRABLE INITIALLY DEFERRED, enabled, on the right table and event set
--     (tgtype bits: 1 row, 2 before, 4 insert, 8 delete, 16 update, 64 instead of), and call app.assert_roster_complete().
select is(
  (select coalesce(string_agg(e.tg, ', ' order by e.tg), '')
     from (values
       ('tt50_capsules_roster_complete', 'public.capsules', 20),
       ('tt50_capsule_roster_snapshots_complete', 'public.capsule_roster_snapshots', 12),
       ('tt50_capsule_members_roster_complete', 'public.capsule_members', 28)
     ) as e(tg, tbl, events)
    where not exists (
      select 1
        from pg_trigger t
       where t.tgname = e.tg
         and t.tgrelid = to_regclass(e.tbl)
         and not t.tgisinternal
         and t.tgconstraint <> 0
         and t.tgdeferrable
         and t.tginitdeferred
         and t.tgenabled = 'O'
         and (t.tgtype & 1) = 1
         and (t.tgtype & 2) = 0
         and (t.tgtype & 64) = 0
         and (t.tgtype & 28) = e.events
         and t.tgfoid = to_regprocedure('app.assert_roster_complete()'))),
  '',
  'triggers: tt50_capsules, tt50_capsule_roster_snapshots and tt50_capsule_members are AFTER ROW constraint triggers, deferrable and initially deferred'
);

-- 28. Trigger inventory of 0006 in schema public: 46 tt* triggers (14 + 11 + 16 + 2 + 3), none disabled. The deferrable ones are only the three tt50 triggers.
select is(
  (select coalesce(string_agg(g.p || ':' || g.cnt, ', ' order by g.p), '')
     from (select substr(t.tgname, 1, 4) as p, count(*) as cnt
             from pg_trigger t
             join pg_class c on c.oid = t.tgrelid
             join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and not t.tgisinternal and t.tgname ~ '^tt[1-5]0_'
            group by substr(t.tgname, 1, 4)) as g)
  || '; not enabled: '
  || (select count(*)::text
        from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal and t.tgname ~ '^tt[1-5]0_' and t.tgenabled <> 'O')
  || '; deferrable: '
  || (select count(*)::text
        from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal and t.tgname ~ '^tt[1-5]0_' and t.tgdeferrable),
  -- OUTDATED EXPECTATION corrected 2026-11-23 (verified against the final trigger definitions on the remote project): 0006 creates 46; later migrations add
  -- 8: 0008 tt10_contract_canonical_guard; 0020 tt10_events_defaults, tt20_events_tree_guard, tt30_event_records_guard; 0024 tt40_notify_group_contribution,
  -- tt40_notify_group_reflection; 0029 tt10_annual_records_frozen_demo, tt10_annual_record_items_frozen_demo. Total 54, all enabled, only the 3 tt50 deferrable.
  'tt10:18, tt20:12, tt30:17, tt40:4, tt50:3; not enabled: 0; deferrable: 3',
  'triggers: schema public holds exactly the 54 tt* triggers of 0006 (46) plus 0008, 0020, 0024 and 0029 (8), all enabled, only tt50 deferrable'
);

-- 29. app.assert_roster_complete() (the commit-time roster check) is not executable by PUBLIC, anon, authenticated or service_role.
select is(
  (select coalesce(string_agg(r.role_name, ', ' order by r.role_name), '')
     from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as r(role_name)
    where has_function_privilege(r.role_name, to_regprocedure('app.assert_roster_complete()'), 'EXECUTE')),
  '',
  'functions: app.assert_roster_complete has no EXECUTE for PUBLIC, anon, authenticated or service_role'
);

select * from finish();
rollback;
