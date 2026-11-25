-- pgTAP tests: profiles, handle rules, update_profile, admin_users isolation, public_profiles view, acknowledge_event_room_notice and the avatars bucket
-- of migrations 0002 (tables), 0004 (guards), 0005 (grants, policies), 0006 (profiles trigger) and 0007_profiles_rpcs.sql (tasks.md 7.7).
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no database test environment, task 5.3 DEFERRED). Never run against the dev or production project.
--
-- Aligned with migrations: 0002 9dd1ac9e1fcb8f09d227e25a213d830f30014da98ea3ae2b0619aa17671fb203 / 0005 24312d589869adfc0b8bfc4db4a272d382c90ec0820da1959cc03c038f138548 / 0006 c338b69233ea3e018e83d1555b361656f8fb1b909ad8542c577bb4f25bfb440b / 0007 c804794f84a48c6feccd2abf7c930ca110693e637e08e378b52ed7a5626281a5
--
-- Requirements: 2.8, 2.9, 2.11, 27.12, 27.34, 27.35 (also 2.10, 2.15, 2.16, 27.10, 27.15 where the same objects are asserted).
-- Behaviour source: 0002 (profiles, profiles_handle_lower, admin_users), 0004 (app.is_full_user, app.require_full_user), 0005 (profiles column grants, policy
-- profiles_select_scoped, admin_users without grant or policy), 0006 (tt10_profiles_frozen_demo), 0007 (trigger, RPCs, view, bucket, storage policy).
--
-- Method (read before changing anything):
--   * Self-contained, no _helpers.sql, no tests.as(...). The suite runs as the migration role (postgres) inside one transaction that is rolled back.
--   * Acting as an API role: pg_temp.tt_as(uid, role, sql, returns_value, anonymous_session) sets request.jwt.claims (role, sub, optional is_anonymous; the
--     Supabase auth.uid() and auth.jwt() read it), runs "set local role <role>", executes the statement and returns a jsonb document:
--       {"state": "ok", "val": <first column of the one row, as text, only when returns_value is true>}  or
--       {"state": <SQLSTATE>, "msg": <MESSAGE>, "detail": <DETAIL parsed as jsonb or null>, "constraint": <constraint name or null>}.
--     The role change lives inside a sub-block: on any error the sub-transaction rollback restores the role; on success the helper runs "reset role". The
--     claims are cleared at the end. With a null role no role switch happens (the statement runs as postgres; used for constraint tests).
--     Rejections of app.fail are P0001 with MESSAGE = the TT_* code and DETAIL = the jsonb detail (for TT_VALIDATION: {"fields": {...}}).
--     Results are stored in the temp table tt77_res (key, jsonb) and read back with pg_temp.tt_r(key), so each call runs exactly once.
--   * Seed users are rows of auth.users with the minimal columns (id, email, is_anonymous). The trigger app.on_auth_user_created (0007) creates their profiles,
--     which also puts the trigger under test. ASSUMPTION (not verifiable from the repository): the hosted auth.users accepts such an insert (all other columns
--     are nullable or have defaults) and the migration role may insert into it. If not, the seed fails at its first statement.
--   * Seed profiles of other kinds are personas (kind demo_persona, no auth user): tt77_p1 (demo_scope none, invisible in public_profiles), tt77_show (showcase),
--     tt77_tmpl (template) and two sandbox personas. showcase and template rows can only be written under the demo_seed token (0006, tt10_profiles_frozen_demo):
--     the seed enables it with pg_temp.tt_enable('demo_seed') and removes it again with tt_disable. The token needs session_user in (postgres, supabase_admin)
--     (ASSUMPTION: the suite is run by the migration role, as in triggers.test.sql). Every other profile is written under demo_scope none or sandbox, which the
--     frozen-demo trigger lets through.
--   * now() is constant inside the transaction. Therefore the "changed" evidence cannot be an updated_at newer than created_at: the tests first set updated_at
--     (and event_room_notice_ack_at) to a fixed past value with a direct UPDATE as postgres (no client path, no trigger on updated_at) and compare against it.
--   * Handle case: the CHECK profiles.handle ~ '^[a-z0-9_]{3,30}$' makes a mixed-case handle unstorable, so profiles_handle_lower (unique on lower(handle)) is
--     defence in depth that no valid row can reach. pg_temp.tt_case_probe() reaches it by dropping the CHECK inside a sub-transaction that is rolled back by a
--     deliberate exception (the plpgsql sub-block rollback also undoes the ALTER TABLE and the two inserts), and returns the SQLSTATE and constraint name.
--   * Ordering of results uses collate "C" so the expected strings do not depend on the database collation.
--
-- Seed map (fixed ids so a failure names the row):
--   auth users: uA a7700000-...-0001 tt77alpha@tt77.example (handle tt77alpha), uB ...-0002 tt77beta@tt77.example (tt77beta), uD1 ...-0003 tt77dup@one.example
--   (tt77dup), uD2 ...-0004 tt77dup@two.example (collision, tt77dup_NNNN), uAnon ...-0005 (is_anonymous, no email), uMix ...-0006 Tt77.Mixed-Case+x@tt77.example
--   (tt77_mixed_case_x). Personas: tt77_p1 (none), tt77_show (showcase), tt77_tmpl (template), tt77_sbx_a (sandbox SB1, owner uA), tt77_sbx_b (sandbox SB2, owner uB).
--
-- Gaps (NOT asserted; do not add until the object or an execution environment exists):
--   * Everything here is DEFERRED: no assertion has ever run; the seed insert into auth.users and the trigger on it are the most likely first failures.
--   * The DO block that creates or validates the avatars bucket cannot be re-run from a test. MANUAL / owner-review cases (migration 0007, section 5, packet 17.4):
--     bucket absent gives the inserted row (asserted only as final state, section i); a compatible existing bucket is accepted; an existing bucket with public false,
--     another file_size_limit, another MIME set (extra or missing type) or a null MIME list raises P0001 'existing storage bucket avatars is incompatible: <property>'
--     and rolls the whole migration back; an existing policy avatars_insert_own makes the migration fail. Re-running the comparison as a SELECT on fabricated rows
--     was rejected as meaningless (it would test a copy of the logic, not the migration).
--   * Behaviour of the storage policy avatars_insert_own (insert as authenticated into storage.objects with the right and a wrong folder or file name) and of
--     update_profile avatar path checks 'missing', 'size', 'type' and a valid avatar (they need rows in storage.objects, whose Supabase-managed triggers are unknown here).
--     Only the 'path' rule is asserted. Anything about generic storage policies that could expose the bucket (a permissive SELECT or ALL policy without a bucket
--     predicate) is not decidable from the catalogue and is left to owner review.
--   * Race on the handle (unique violation at UPDATE reported as 'taken') and concurrent sign-ups racing for one handle: need two sessions (DEFERRED integration).
--   * Handle exhaustion after 60 attempts (TT_INTERNAL, handle_generation_exhausted) and the hex suffix after 30 failed digit suffixes: not reachable without
--     controlling random().
--   * An anonymous identity later converted to an email account gets no profile from the INSERT trigger (known gap of 0007); not testable here.
--   * service_role EXECUTE on update_profile, acknowledge_event_room_notice and app.on_auth_user_created is not asserted: 0007 revokes only public, anon and
--     authenticated and the Supabase default privileges for service_role in schema public are not known from the repository.
--   * display_name trimming, display name length 50 boundary, bio length 280 boundary, theme values, '' avatar removal: not asserted (only one invalid value per
--     field is used, plus the exact error set).
--   * Admin inspection (admin_inspect_reported_contribution) and the Auth-level paths that could create admin rows (SQL by the owner only) are outside this file.
--   * profiles read policy details for sandbox rows beyond the public_profiles view (own sandbox persona rows through profiles_select_scoped) are covered in the
--     RLS suite of tasks 5.13 and 35.x, not here.

begin;
select plan(79);

-- Helpers ------------------------------------------------------------------------------------------------------------------------------------------

create function pg_temp.tt_as(
  p_uid uuid,
  p_role text,
  p_sql text,
  p_returns boolean default false,
  p_anonymous boolean default false
)
returns jsonb
language plpgsql
as $fn$
declare
  v_claims jsonb := '{}'::jsonb;
  v_val text;
  v_detail text;
  v_constraint text;
  v_dj jsonb;
begin
  if p_role is not null then
    v_claims := jsonb_build_object('role', p_role);
  end if;
  if p_uid is not null then
    v_claims := v_claims || jsonb_build_object('sub', p_uid);
  end if;
  if p_anonymous then
    v_claims := v_claims || jsonb_build_object('is_anonymous', true);
  end if;
  perform set_config('request.jwt.claims', v_claims::text, true);
  begin
    if p_role is not null then
      execute format('set local role %I', p_role);
    end if;
    if p_returns then
      execute p_sql into v_val;
    else
      execute p_sql;
    end if;
    if p_role is not null then
      execute 'reset role';
    end if;
    perform set_config('request.jwt.claims', '', true);
    return jsonb_build_object('state', 'ok', 'val', v_val);
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail, v_constraint = constraint_name;
    perform set_config('request.jwt.claims', '', true);
    begin
      v_dj := v_detail::jsonb;
    exception when others then
      v_dj := null;
    end;
    return jsonb_build_object('state', sqlstate, 'msg', sqlerrm, 'detail', v_dj, 'constraint', v_constraint);
  end;
end
$fn$;

-- tt_case_probe: proves profiles_handle_lower on handles that differ only by case. The CHECK on handle is dropped inside a sub-block, two persona rows that
-- differ only by case are inserted, and the sub-block is then aborted with a deliberate exception so that the DDL and both inserts are rolled back.
-- Returns '<SQLSTATE>:<constraint name>' of the second insert, or a diagnostic text.
create function pg_temp.tt_case_probe()
returns text
language plpgsql
as $fn$
declare
  v_con text;
  v_out text := 'NO ERROR';
  v_cn text;
begin
  begin
    select c.conname into v_con
    from pg_constraint c
    where c.conrelid = 'public.profiles'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%handle ~%';
    if v_con is null then
      v_out := 'handle check constraint not found';
      raise exception 'tt_probe_done';
    end if;
    execute format('alter table public.profiles drop constraint %I', v_con);
    insert into public.profiles (kind, handle, display_name) values ('demo_persona', 'TT77_CaseProbe', 'probe 1');
    begin
      insert into public.profiles (kind, handle, display_name) values ('demo_persona', 'tt77_caseprobe', 'probe 2');
    exception when unique_violation then
      get stacked diagnostics v_cn = constraint_name;
      v_out := sqlstate || ':' || coalesce(v_cn, '');
    end;
    raise exception 'tt_probe_done';
  exception when others then
    if sqlerrm <> 'tt_probe_done' then
      v_out := 'unexpected:' || sqlstate || ':' || sqlerrm;
    end if;
  end;
  return v_out;
end
$fn$;

-- Procedures (CALL prints no row), same idiom as triggers.test.sql: enable and disable an exception token.
create procedure pg_temp.tt_enable(p_kind text, p_scope uuid default null)
language plpgsql
as $fn$
begin
  perform private.enable_exception(p_kind, p_scope);
end
$fn$;
create procedure pg_temp.tt_disable(p_kind text, p_scope uuid default null)
language plpgsql
as $fn$
begin
  perform private.disable_exception(p_kind, p_scope);
end
$fn$;

create temp table tt77_res (k text primary key, r jsonb);

create function pg_temp.tt_r(p_k text)
returns jsonb
language sql
as $fn$
  select r from tt77_res where k = p_k
$fn$;

-- tt_prof: the whole profiles row as jsonb (for full-row comparisons).
create function pg_temp.tt_prof(p_id uuid)
returns jsonb
language sql
as $fn$
  select to_jsonb(p) from public.profiles p where p.id = p_id
$fn$;

-- Seed ---------------------------------------------------------------------------------------------------------------------------------------------

-- Auth users: the trigger app.on_auth_user_created creates the profile of every non-anonymous user. uD1 is inserted before uD2 so that uD1 gets the plain handle.
insert into auth.users (id, email) values ('a7700000-0000-0000-0000-000000000001', 'tt77alpha@tt77.example');
insert into auth.users (id, email) values ('a7700000-0000-0000-0000-000000000002', 'tt77beta@tt77.example');
insert into auth.users (id, email) values ('a7700000-0000-0000-0000-000000000003', 'tt77dup@one.example');
insert into auth.users (id, email) values ('a7700000-0000-0000-0000-000000000004', 'tt77dup@two.example');
insert into auth.users (id, email, is_anonymous) values ('a7700000-0000-0000-0000-000000000005', null, true);
insert into auth.users (id, email) values ('a7700000-0000-0000-0000-000000000006', 'Tt77.Mixed-Case+x@tt77.example');

-- Persona in scope none (kind demo_persona: not a real user, not shown by public_profiles).
insert into public.profiles (kind, handle, display_name) values ('demo_persona', 'tt77_p1', 'P1');

-- Showcase and template personas need the demo_seed token (migration role only).
call pg_temp.tt_enable('demo_seed');
insert into public.profiles (kind, handle, display_name, demo_scope) values
  ('demo_persona', 'tt77_show', 'Showcase persona', 'showcase'),
  ('demo_persona', 'tt77_tmpl', 'Template persona', 'template');
call pg_temp.tt_disable('demo_seed');

-- Sandboxes SB1 (owner uA) and SB2 (owner uB), active on the real clock (expires_at = created_at + 24 h), each with one sandbox persona.
insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('tt77', '2030-01-01 00:00:00+00', true, 'a7700000-0000-0000-0000-0000000000f1');
insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at) values
  ('b7700000-0000-0000-0000-000000000001', 'a7700000-0000-0000-0000-000000000001', 'tt77', '2030-01-01 00:00:00+00', now(), now() + interval '24 hours'),
  ('b7700000-0000-0000-0000-000000000002', 'a7700000-0000-0000-0000-000000000002', 'tt77', '2030-01-01 00:00:00+00', now(), now() + interval '24 hours');
insert into public.profiles (kind, handle, display_name, demo_scope, sandbox_id) values
  ('demo_persona', 'tt77_sbx_a', 'Sandbox A persona', 'sandbox', 'b7700000-0000-0000-0000-000000000001'),
  ('demo_persona', 'tt77_sbx_b', 'Sandbox B persona', 'sandbox', 'b7700000-0000-0000-0000-000000000002');

-- g. app.on_auth_user_created (0007 section 1) -----------------------------------------------------------------------------------------------------

select has_trigger('auth', 'users', 'on_auth_user_created', 'g1 trigger on_auth_user_created exists on auth.users');

select ok(
  exists (
    select 1 from pg_trigger t
    where t.tgrelid = 'auth.users'::regclass
      and t.tgname = 'on_auth_user_created'
      and not t.tgisinternal
      and t.tgfoid = 'app.on_auth_user_created()'::regprocedure
      and t.tgtype = 5
      and t.tgenabled = 'O'),
  'g2 trigger is AFTER INSERT FOR EACH ROW only (tgtype 5 = row + insert, not before, not update, delete or truncate), enabled, and calls app.on_auth_user_created()'
);

select ok(
  (select p.prosecdef and p.prorettype = 'trigger'::regtype
     from pg_proc p where p.oid = 'app.on_auth_user_created()'::regprocedure),
  'g3 app.on_auth_user_created is SECURITY DEFINER and returns trigger'
);

select ok(
  exists (
    select 1
    from pg_proc p, unnest(p.proconfig) c
    where p.oid = 'app.on_auth_user_created()'::regprocedure
      and replace(c, '"', '') = 'search_path='),
  'g4 app.on_auth_user_created has an empty search_path in proconfig'
);

select ok(
  not has_function_privilege('anon', 'app.on_auth_user_created()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app.on_auth_user_created()', 'EXECUTE')
  and not has_function_privilege('public', 'app.on_auth_user_created()', 'EXECUTE'),
  'g5 app.on_auth_user_created has no EXECUTE for anon, authenticated or PUBLIC'
);

select is(
  (select p.kind::text || '|' || p.handle || '|' || p.display_name || '|' || p.theme_preference::text || '|' || p.demo_scope::text || '|' || (p.id = p.auth_user_id)::text
     from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000001'),
  'user|tt77alpha|tt77alpha|light|none|true',
  'g6 sign-up creates a kind user profile (id = auth id) with the email local part as handle and display name, theme light, scope none'
);

select is(
  (select p.handle from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000006'),
  'tt77_mixed_case_x',
  'g7 the generated handle is lowercased and characters outside [a-z0-9_] become underscores (Tt77.Mixed-Case+x gives tt77_mixed_case_x)'
);

select is(
  (select count(*) from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000005' or p.auth_user_id = 'a7700000-0000-0000-0000-000000000005'),
  0::bigint,
  'g8 an anonymous Auth user (is_anonymous true) gets no profile'
);

select is(
  (select p.handle from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000003'),
  'tt77dup',
  'g9 the first user with the local part tt77dup gets the plain handle'
);

select ok(
  (select d2.handle ~ '^tt77dup_[0-9]{4}$' and lower(d2.handle) <> lower(d1.handle)
     from public.profiles d1, public.profiles d2
     where d1.id = 'a7700000-0000-0000-0000-000000000003' and d2.id = 'a7700000-0000-0000-0000-000000000004'),
  'g10 a second user with the same email local part gets a different, valid handle (base + _ + 4 digits) instead of failing'
);

-- Regression for the 0007 truncation defect fixed by 0032 (rpad cut every base to 3 characters). pg_temp.tt77_probe_handle inserts one auth user, reads the
-- generated handle and then raises, so the sub-block rollback removes the auth user and its profile again: the seed map and the visibility lists in
-- section f are unaffected.
create function pg_temp.tt77_probe_handle(p_id uuid, p_email text)
returns text
language plpgsql
as $fn$
declare
  v_handle text;
begin
  begin
    insert into auth.users (id, email, is_anonymous) values (p_id, p_email, false);
    select p.handle into v_handle from public.profiles p where p.id = p_id;
    raise exception using errcode = 'TT777', message = coalesce(v_handle, '<no profile>');
  exception when sqlstate 'TT777' then
    return sqlerrm;
  end;
end;
$fn$;

select is(
  pg_temp.tt77_probe_handle('a7700000-0000-0000-0000-000000000011', 'q7@tt77.example'),
  'q7_',
  'g11 a local part shorter than 3 characters is padded with _ to 3 (q7 gives q7_)'
);

select is(
  pg_temp.tt77_probe_handle('a7700000-0000-0000-0000-000000000012', 'tt77abcdefghijklmnopqrstuvwxyz@tt77.example'),
  'tt77abcdefghijklmnopqrst',
  'g12 a long local part is cut to 24 characters and not truncated further'
);

select is(
  (select p.theme_preference::text from public.profiles p where p.handle = 'tt77_p1'),
  'light',
  'g13 public.profiles.theme_preference defaults to light when omitted'
);

select is(
  (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
    where d.adrelid = 'public.profiles'::regclass and a.attname = 'theme_preference'),
  '''light''::app.theme_preference',
  'g14 public.profiles.theme_preference column default is light'
);

-- a. Handle uniqueness, case-insensitive (Req 2.8, 2.9) ----------------------------------------------------------------------------------------------

select ok(
  exists (
    select 1 from pg_indexes i
    where i.schemaname = 'public' and i.tablename = 'profiles' and i.indexname = 'profiles_handle_lower'
      and i.indexdef like 'CREATE UNIQUE INDEX%lower(handle)%'),
  'a1 profiles_handle_lower is a UNIQUE index on lower(handle)'
);

insert into tt77_res values ('a_dup', pg_temp.tt_as(null, null,
  $q$insert into public.profiles (kind, handle, display_name) values ('demo_persona', 'tt77_p1', 'dup')$q$));
select is(
  (pg_temp.tt_r('a_dup') ->> 'state') || ':' || coalesce(pg_temp.tt_r('a_dup') ->> 'constraint', ''),
  '23505:profiles_handle_lower',
  'a2 a second profile with an identical handle violates profiles_handle_lower (23505)'
);

insert into tt77_res values ('a_upper', pg_temp.tt_as(null, null,
  $q$insert into public.profiles (kind, handle, display_name) values ('demo_persona', 'TT77_P1', 'upper')$q$));
select is(
  pg_temp.tt_r('a_upper') ->> 'state',
  '23514',
  'a3 a handle that differs only by case is rejected by the handle CHECK (23514) before the index is reached'
);

select is(
  pg_temp.tt_case_probe(),
  '23505:profiles_handle_lower',
  'a4 with the CHECK removed (sub-transaction, rolled back) two handles that differ only by case violate profiles_handle_lower (23505)'
);

insert into tt77_res values ('a_taken', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select public.update_profile(p_handle => 'tt77alpha')::text$q$, true));
select is(
  (pg_temp.tt_r('a_taken') ->> 'state') || ':' || (pg_temp.tt_r('a_taken') ->> 'msg'),
  'P0001:TT_VALIDATION',
  'a5 update_profile with a handle owned by another user is rejected with TT_VALIDATION'
);

select is(
  pg_temp.tt_r('a_taken') -> 'detail' -> 'fields',
  '{"handle": "taken"}'::jsonb,
  'a6 the rejection names exactly the field handle with the reason taken'
);

select is(
  (select p.handle from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000002'),
  'tt77beta',
  'a7 after the rejected handle change the caller handle is unchanged'
);

insert into tt77_res values ('a_upper_rpc', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select public.update_profile(p_handle => 'TT77ALPHA')::text$q$, true));
select is(
  pg_temp.tt_r('a_upper_rpc') -> 'detail' -> 'fields',
  '{"handle": "format"}'::jsonb,
  'a8 the case variant of a taken handle is rejected as format (the RPC requires the lowercase form, so its lower() comparison is defence in depth)'
);

-- b. Whole-edit rejection leaves the profile unchanged (Req 2.11, 27.12) ---------------------------------------------------------------------------------

update public.profiles set updated_at = '2001-01-01 00:00:00+00' where id = 'a7700000-0000-0000-0000-000000000002';
create temp table tt77_before_b as select * from public.profiles where id = 'a7700000-0000-0000-0000-000000000002';

insert into tt77_res values ('b_one', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select public.update_profile(p_handle => 'tt77beta_new', p_display_name => 'Valid Name', p_bio => repeat('x', 281), p_theme => 'dark')::text$q$, true));
select is(
  (pg_temp.tt_r('b_one') ->> 'state') || ':' || (pg_temp.tt_r('b_one') ->> 'msg'),
  'P0001:TT_VALIDATION',
  'b1 an edit with three valid fields and one invalid field (bio of 281 characters) is rejected with TT_VALIDATION'
);

select is(
  pg_temp.tt_r('b_one') -> 'detail' -> 'fields',
  '{"bio": "length"}'::jsonb,
  'b2 the error detail lists only the invalid field (bio: length)'
);

select is(
  pg_temp.tt_prof('a7700000-0000-0000-0000-000000000002'),
  (select to_jsonb(s) from tt77_before_b s),
  'b3 the rejected edit changed nothing: the whole profiles row (handle, display name, bio, theme, updated_at, all columns) equals the row before'
);

insert into tt77_res values ('b_many', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select public.update_profile(p_handle => 'Bad Handle!', p_display_name => repeat('y', 51), p_bio => repeat('z', 281), p_avatar_path => 'not/a/path.png', p_theme => 'neon')::text$q$, true));
select is(
  pg_temp.tt_r('b_many') -> 'detail' -> 'fields',
  '{"handle": "format", "displayName": "length", "bio": "length", "avatarPath": "path", "theme": "invalid"}'::jsonb,
  'b4 an edit with five invalid fields reports all five together (handle, displayName, bio, avatarPath, theme)'
);

select is(
  pg_temp.tt_prof('a7700000-0000-0000-0000-000000000002'),
  (select to_jsonb(s) from tt77_before_b s),
  'b5 the rejected five-field edit also changed nothing (whole row equals the row before)'
);

insert into tt77_res values ('b_ok', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select public.update_profile(p_bio => 'tt77 bio', p_theme => 'dark')::text$q$, true));
select is(
  pg_temp.tt_r('b_ok') ->> 'state',
  'ok',
  'b6 positive control: an edit with only valid fields succeeds'
);

select is(
  (select p.handle || '|' || p.display_name || '|' || p.bio || '|' || p.theme_preference::text || '|' || (p.updated_at > '2001-01-02 00:00:00+00')::text
     from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000002'),
  'tt77beta|tt77beta|tt77 bio|dark|true',
  'b7 the valid edit changes bio and theme, keeps the omitted handle and display name, and refreshes updated_at'
);

insert into tt77_res values ('b_sys', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select public.update_profile(p_theme => 'system')::text$q$, true));
select is(
  (select pg_temp.tt_r('b_sys') ->> 'state') || ':' || (select p.theme_preference::text from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000002'),
  'ok:system',
  'b10 explicit system preference is saved and preserved'
);

insert into tt77_res values ('b_keep', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select public.update_profile(p_bio => 'tt77 bio kept')::text$q$, true));
select is(
  (select pg_temp.tt_r('b_keep') ->> 'state') || ':' || (select p.theme_preference::text from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000002'),
  'ok:system',
  'b11 subsequent profile edit omitting p_theme preserves existing system preference'
);

insert into tt77_res values ('b_anon', pg_temp.tt_as('a7700000-0000-0000-0000-000000000005', 'authenticated',
  $q$select public.update_profile(p_bio => 'x')::text$q$, true, true));
select is(
  (pg_temp.tt_r('b_anon') ->> 'state') || ':' || (pg_temp.tt_r('b_anon') ->> 'msg'),
  'P0001:TT_SIGN_IN_REQUIRED',
  'b8 an anonymous Auth session (is_anonymous claim) is refused with TT_SIGN_IN_REQUIRED'
);

insert into tt77_res values ('b_noprof', pg_temp.tt_as('a7700000-0000-0000-0000-000000000005', 'authenticated',
  $q$select public.update_profile(p_bio => 'x')::text$q$, true));
select is(
  (pg_temp.tt_r('b_noprof') ->> 'state') || ':' || (pg_temp.tt_r('b_noprof') ->> 'msg'),
  'P0001:TT_FORBIDDEN',
  'b9 a signed-in caller without a kind user profile is refused with TT_FORBIDDEN'
);

-- c. A user cannot update another profile (Req 27.12, 2.15, 2.16) -----------------------------------------------------------------------------------

select is(
  (select p.proargnames from pg_proc p where p.oid = 'public.update_profile(text,text,text,text,text)'::regprocedure),
  array['p_handle', 'p_display_name', 'p_bio', 'p_avatar_path', 'p_theme'],
  'c0 update_profile has no parameter that names a user, profile id, role or status'
);

update public.profiles set updated_at = '2001-01-01 00:00:00+00' where id = 'a7700000-0000-0000-0000-000000000001';
create temp table tt77_before_a as select * from public.profiles where id = 'a7700000-0000-0000-0000-000000000001';

insert into tt77_res values ('c_b', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select public.update_profile(p_bio => 'written by B')::text$q$, true));
select is(
  pg_temp.tt_r('c_b') ->> 'state',
  'ok',
  'c1 user B edits the own profile through update_profile'
);

insert into tt77_res values ('c_upd_other', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$update public.profiles set bio = 'hacked' where id = 'a7700000-0000-0000-0000-000000000002'$q$));
select is(
  pg_temp.tt_r('c_upd_other') ->> 'state',
  '42501',
  'c2 a direct UPDATE of another profile by an authenticated user fails with 42501 (no UPDATE privilege)'
);

insert into tt77_res values ('c_upd_own', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$update public.profiles set bio = 'hacked' where id = 'a7700000-0000-0000-0000-000000000001'$q$));
select is(
  pg_temp.tt_r('c_upd_own') ->> 'state',
  '42501',
  'c3 a direct UPDATE of the own profile by an authenticated user also fails with 42501 (writes only through the RPCs)'
);

insert into tt77_res values ('c_ins', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$insert into public.profiles (kind, handle, display_name) values ('demo_persona', 'tt77_client_ins', 'x')$q$));
select is(
  pg_temp.tt_r('c_ins') ->> 'state',
  '42501',
  'c4 a direct INSERT into profiles by an authenticated user fails with 42501'
);

insert into tt77_res values ('c_del', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$delete from public.profiles where id = 'a7700000-0000-0000-0000-000000000002'$q$));
select is(
  pg_temp.tt_r('c_del') ->> 'state',
  '42501',
  'c5 a direct DELETE of a profile by an authenticated user fails with 42501'
);

select is(
  pg_temp.tt_prof('a7700000-0000-0000-0000-000000000001'),
  (select to_jsonb(s) from tt77_before_a s),
  'c6 after user B edited the own profile and user A attempted direct writes, the whole row of user A equals the row before'
);

select is(
  (select p.bio from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000002'),
  'written by B',
  'c7 the profile of user B holds exactly the edit B made (the direct write attempts did not change it)'
);

insert into tt77_res values ('c_sel', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$select count(*)::text from public.profiles where demo_scope = 'none' and handle = any (array['tt77alpha', 'tt77beta', 'tt77dup', 'tt77_p1'])$q$, true));
select is(
  pg_temp.tt_r('c_sel') ->> 'val',
  '1',
  'c8 profiles_select_scoped: user A reads only the own scope-none row (not the profile of user B, the duplicate-handle user or the persona)'
);

-- d. No client path to admin_users (Req 27.34, 27.35) -----------------------------------------------------------------------------------------------

select ok(
  not has_table_privilege('anon', 'public.admin_users', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_any_column_privilege('anon', 'public.admin_users', 'SELECT,INSERT,UPDATE,REFERENCES'),
  'd1 anon has no table or column privilege of any kind on public.admin_users'
);

select ok(
  not has_table_privilege('authenticated', 'public.admin_users', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_any_column_privilege('authenticated', 'public.admin_users', 'SELECT,INSERT,UPDATE,REFERENCES'),
  'd2 authenticated has no table or column privilege of any kind on public.admin_users'
);

select ok(
  (select c.relrowsecurity from pg_class c where c.oid = 'public.admin_users'::regclass),
  'd3 row level security is enabled on public.admin_users'
);

select is(
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = 'admin_users'),
  0::bigint,
  'd4 public.admin_users has no policy at all'
);

insert into tt77_res values ('d_sel_auth', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$select user_id::text from public.admin_users limit 1$q$, true));
select is(
  pg_temp.tt_r('d_sel_auth') ->> 'state',
  '42501',
  'd5 a direct SELECT on admin_users as authenticated fails with 42501'
);

insert into tt77_res values ('d_sel_anon', pg_temp.tt_as(null, 'anon',
  $q$select user_id::text from public.admin_users limit 1$q$, true));
select is(
  pg_temp.tt_r('d_sel_anon') ->> 'state',
  '42501',
  'd6 a direct SELECT on admin_users as anon fails with 42501'
);

insert into tt77_res values ('d_ins_auth', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$insert into public.admin_users (user_id) values ('a7700000-0000-0000-0000-000000000001')$q$));
select is(
  pg_temp.tt_r('d_ins_auth') ->> 'state',
  '42501',
  'd7 a user cannot make themselves admin: a direct INSERT into admin_users as authenticated fails with 42501'
);

select is(
  (select count(*)
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'app', 'private')
       and p.prosrc ~* '(insert[[:space:]]+into|delete[[:space:]]+from|update)[[:space:]]+(public\.)?admin_users'
       and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))),
  0::bigint,
  'd8 no function executable by anon or authenticated (schemas public, app, private) writes to admin_users'
);

-- e. profiles grants and policies (0005) ---------------------------------------------------------------------------------------------------------

select ok(
  not has_table_privilege('anon', 'public.profiles', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_any_column_privilege('anon', 'public.profiles', 'SELECT,INSERT,UPDATE,REFERENCES'),
  'e1 anon has no table or column privilege of any kind on public.profiles'
);

select ok(
  not has_table_privilege('authenticated', 'public.profiles', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
  'e2 authenticated has no table-level privilege of any kind on public.profiles (column-level SELECT only)'
);

select ok(
  not has_any_column_privilege('authenticated', 'public.profiles', 'INSERT,UPDATE,REFERENCES'),
  'e3 authenticated has no INSERT, UPDATE or REFERENCES privilege on any profiles column'
);

select is(
  (select array_agg(a.attname::text order by a.attname::text collate "C")
     from pg_attribute a
     where a.attrelid = 'public.profiles'::regclass
       and a.attnum > 0
       and not a.attisdropped
       and has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')),
  array['auth_user_id', 'avatar_path', 'bio', 'created_at', 'demo_scope', 'display_name', 'event_room_notice_ack_at', 'handle', 'id', 'kind', 'theme_preference', 'updated_at'],
  'e4 authenticated can SELECT exactly the 12 granted profiles columns (checked per column with has_column_privilege)'
);

select ok(
  not has_column_privilege('authenticated', 'public.profiles', 'sandbox_id', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'sandbox_id', 'SELECT'),
  'e5 sandbox_id is not selectable by authenticated or anon'
);

select ok(
  (select c.relrowsecurity from pg_class c where c.oid = 'public.profiles'::regclass)
  and (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = 'profiles') = 1
  and exists (
    select 1 from pg_policies p
    where p.schemaname = 'public' and p.tablename = 'profiles' and p.policyname = 'profiles_select_scoped'
      and p.cmd = 'SELECT' and p.roles = array['authenticated']::name[]),
  'e6 RLS is enabled on profiles and its only policy is profiles_select_scoped (SELECT, authenticated)'
);

insert into tt77_res values ('e_anon_sel', pg_temp.tt_as(null, 'anon',
  $q$select id::text from public.profiles limit 1$q$, true));
select is(
  pg_temp.tt_r('e_anon_sel') ->> 'state',
  '42501',
  'e7 a direct SELECT on profiles as anon fails with 42501'
);

-- f. View public.public_profiles (0007 section 4) -------------------------------------------------------------------------------------------------

select is(
  (select array_agg(a.attname::text order by a.attnum)
     from pg_attribute a
     where a.attrelid = 'public.public_profiles'::regclass and a.attnum > 0 and not a.attisdropped),
  array['id', 'handle', 'display_name', 'bio', 'avatar_path', 'created_at', 'demo_scope'],
  'f1 public_profiles exposes exactly id, handle, display_name, bio, avatar_path, created_at, demo_scope (no auth_user_id, kind, theme, sandbox_id, notice timestamp)'
);

select ok(
  has_table_privilege('anon', 'public.public_profiles', 'SELECT')
  and has_table_privilege('authenticated', 'public.public_profiles', 'SELECT')
  and not has_table_privilege('anon', 'public.public_profiles', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_table_privilege('authenticated', 'public.public_profiles', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
  'f2 anon and authenticated can SELECT public_profiles and have no write or other privilege on it'
);

select ok(
  (select c.reloptions @> array['security_barrier=true']::text[]
          and not (c.reloptions @> array['security_invoker=true']::text[])
     from pg_class c where c.oid = 'public.public_profiles'::regclass),
  'f3 public_profiles is a security_barrier view and is not security_invoker (it runs with owner rights by design)'
);

insert into tt77_res values ('f_anon', pg_temp.tt_as(null, 'anon',
  $q$select string_agg(handle, ',' order by handle collate "C") from public.public_profiles where handle = any (array['tt77alpha', 'tt77beta', 'tt77dup', 'tt77_mixed_case_x', 'tt77_p1', 'tt77_show', 'tt77_tmpl', 'tt77_sbx_a', 'tt77_sbx_b'])$q$, true));
select is(
  pg_temp.tt_r('f_anon') ->> 'val',
  'tt77_mixed_case_x,tt77_show,tt77alpha,tt77beta,tt77dup',
  'f4 anon sees real users (scope none, kind user) and the showcase persona, and not the scope-none persona, the template persona or any sandbox profile'
);

insert into tt77_res values ('f_a', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$select string_agg(handle, ',' order by handle collate "C") from public.public_profiles where handle = any (array['tt77alpha', 'tt77beta', 'tt77dup', 'tt77_mixed_case_x', 'tt77_p1', 'tt77_show', 'tt77_tmpl', 'tt77_sbx_a', 'tt77_sbx_b'])$q$, true));
select is(
  pg_temp.tt_r('f_a') ->> 'val',
  'tt77_mixed_case_x,tt77_sbx_a,tt77_show,tt77alpha,tt77beta,tt77dup',
  'f5 user A sees the anon set plus the persona of the own active sandbox SB1, but not the sandbox of user B and not the template persona'
);

insert into tt77_res values ('f_b', pg_temp.tt_as('a7700000-0000-0000-0000-000000000002', 'authenticated',
  $q$select string_agg(handle, ',' order by handle collate "C") from public.public_profiles where handle = any (array['tt77alpha', 'tt77beta', 'tt77dup', 'tt77_mixed_case_x', 'tt77_p1', 'tt77_show', 'tt77_tmpl', 'tt77_sbx_a', 'tt77_sbx_b'])$q$, true));
select is(
  pg_temp.tt_r('f_b') ->> 'val',
  'tt77_mixed_case_x,tt77_sbx_b,tt77_show,tt77alpha,tt77beta,tt77dup',
  'f6 user B sees the anon set plus the persona of the own sandbox SB2 only'
);

-- h. acknowledge_event_room_notice and EXECUTE grants (0007 sections 2 and 3) ---------------------------------------------------------------------

select ok(
  (select p.event_room_notice_ack_at is null from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000001'),
  'h1 precondition: a new profile has no event room notice acknowledgement'
);

insert into tt77_res values ('ack1', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$select public.acknowledge_event_room_notice()::text$q$, true));
select ok(
  (select ((pg_temp.tt_r('ack1') ->> 'val')::jsonb ->> 'event_room_notice_ack_at')::timestamptz is not distinct from p.event_room_notice_ack_at
          and p.event_room_notice_ack_at is not null
     from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000001'),
  'h2 the first call sets event_room_notice_ack_at and returns the stored value'
);

-- now() is constant in this transaction, so the stored value is moved to a fixed past time: a second call that rewrote it would return now() instead.
update public.profiles set event_room_notice_ack_at = '2001-02-03 04:05:06+00' where id = 'a7700000-0000-0000-0000-000000000001';
insert into tt77_res values ('ack2', pg_temp.tt_as('a7700000-0000-0000-0000-000000000001', 'authenticated',
  $q$select public.acknowledge_event_room_notice()::text$q$, true));
select ok(
  ((pg_temp.tt_r('ack2') ->> 'val')::jsonb ->> 'event_room_notice_ack_at')::timestamptz = '2001-02-03 04:05:06+00'::timestamptz,
  'h3 a second call returns the stored timestamp instead of a new one'
);

select is(
  (select p.event_room_notice_ack_at from public.profiles p where p.id = 'a7700000-0000-0000-0000-000000000001'),
  '2001-02-03 04:05:06+00'::timestamptz,
  'h4 a second call leaves the stored timestamp unchanged'
);

select ok(
  not has_function_privilege('anon', 'public.update_profile(text,text,text,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.update_profile(text,text,text,text,text)', 'EXECUTE')
  and not has_function_privilege('public', 'public.update_profile(text,text,text,text,text)', 'EXECUTE'),
  'h5 update_profile: EXECUTE for authenticated only (not anon, not PUBLIC)'
);

select ok(
  not has_function_privilege('anon', 'public.acknowledge_event_room_notice()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.acknowledge_event_room_notice()', 'EXECUTE')
  and not has_function_privilege('public', 'public.acknowledge_event_room_notice()', 'EXECUTE'),
  'h6 acknowledge_event_room_notice: EXECUTE for authenticated only (not anon, not PUBLIC)'
);

select is(
  (select count(*)
     from pg_proc p
     where p.oid = any (array['public.update_profile(text,text,text,text,text)'::regprocedure::oid, 'public.acknowledge_event_room_notice()'::regprocedure::oid])
       and p.prosecdef
       and exists (select 1 from unnest(p.proconfig) c where replace(c, '"', '') = 'search_path=')),
  2::bigint,
  'h7 both RPCs are SECURITY DEFINER with an empty search_path'
);

insert into tt77_res values ('h_anon_upd', pg_temp.tt_as(null, 'anon',
  $q$select public.update_profile(p_bio => 'x')::text$q$, true));
select is(
  pg_temp.tt_r('h_anon_upd') ->> 'state',
  '42501',
  'h8 calling update_profile as anon fails with 42501 (permission denied for function)'
);

insert into tt77_res values ('h_anon_ack', pg_temp.tt_as(null, 'anon',
  $q$select public.acknowledge_event_room_notice()::text$q$, true));
select is(
  pg_temp.tt_r('h_anon_ack') ->> 'state',
  '42501',
  'h9 calling acknowledge_event_room_notice as anon fails with 42501 (permission denied for function)'
);

-- i. avatars bucket and storage policy (0007 section 5) -------------------------------------------------------------------------------------------

select ok(
  (select b.public from storage.buckets b where b.id = 'avatars'),
  'i1 bucket avatars exists and is public'
);

select is(
  (select b.file_size_limit from storage.buckets b where b.id = 'avatars'),
  3145728::bigint,
  'i2 bucket avatars has file_size_limit 3145728 (3 MB)'
);

select ok(
  (select b.allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']::text[]
          and b.allowed_mime_types <@ array['image/jpeg', 'image/png', 'image/webp']::text[]
     from storage.buckets b where b.id = 'avatars'),
  'i3 bucket avatars allows exactly image/jpeg, image/png and image/webp (as a set)'
);

select ok(
  exists (
    select 1 from pg_policies p
    where p.schemaname = 'storage' and p.tablename = 'objects' and p.policyname = 'avatars_insert_own'
      and p.cmd = 'INSERT' and p.roles = array['authenticated']::name[]),
  'i4 policy avatars_insert_own exists on storage.objects for INSERT to authenticated'
);

select ok(
  (select position('avatars' in p.with_check) > 0
          and position('is_full_user' in p.with_check) > 0
          and position('auth.uid()' in p.with_check) > 0
     from pg_policies p
     where p.schemaname = 'storage' and p.tablename = 'objects' and p.policyname = 'avatars_insert_own'),
  'i5 the policy check names the bucket avatars, app.is_full_user() and auth.uid() (own folder)'
);

select is(
  (select count(*) from pg_policies p
     where p.schemaname = 'storage' and p.tablename = 'objects'
       and p.cmd in ('SELECT', 'UPDATE', 'DELETE', 'ALL')
       and (coalesce(p.qual, '') like '%avatars%' or coalesce(p.with_check, '') like '%avatars%')),
  0::bigint,
  'i6 no SELECT, UPDATE, DELETE or ALL policy on storage.objects mentions the avatars bucket (no client listing, overwrite or removal)'
);

select is(
  (select count(*) from pg_policies p
     where p.schemaname = 'storage' and p.tablename = 'objects'
       and (coalesce(p.qual, '') like '%avatars%' or coalesce(p.with_check, '') like '%avatars%')),
  1::bigint,
  'i7 exactly one policy on storage.objects mentions the avatars bucket (avatars_insert_own)'
);

select * from finish();
rollback;
