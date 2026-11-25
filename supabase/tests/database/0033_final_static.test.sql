-- supabase/tests/database/0033_final_static.test.sql
-- pgTAP tests: final static remediation, findings B to G (2026-11-23): single function definitions, internal app.enqueue_ai_job, admin_moderate on reflections,
-- list/detail agreement of the public capsule feed, stored known_then in get_presentation.
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no local Supabase, PostgreSQL or Docker; no isolated test project approved). Never run against dev or production.
-- Aligned with migrations 0001 to 0029 as edited on 2026-11-23: 0009/0016 (materialize_capsule, cancel_capsule), 0010/0025 (add_contribution), 0011/0015 (get_capsule_overview),
-- 0017 (app.capsule_in_public_output, list_recent_public_capsules, get_public_capsule), 0026 (enqueue_ai_job grants, normalize_presentation_section, get_presentation),
-- 0027 (content_check overload, admin_moderate reflection branch).
-- Requirements: 12.28, 13.18, 13.20, 14.4 to 14.7, 15.5, 19.7, 19.15, 27.2, 27.21, 27.38.
--
-- Assumptions (to confirm when an isolated test environment is approved):
--   * The suite runs as the migration role (postgres) and rolls everything back. auth.users accepts a minimal row (id, email); the auth trigger creates the profile (kind 'user').
--   * The fixture capsules are stored FILLING with a future deadline (so contributions can be inserted), then moved to SEALED with sealed_at and opens_at in the past
--     (legal FILLING to SEALED with opens_at from null, as in triggers.test.sql); their effective status is OPENED at the real clock.
--   * Role switching uses the pg_temp.tt_as helper (request.jwt.claims + role), as in the other suites; `reset role` follows each switch.
--
-- Sections: B catalogue (7), C enqueue grants (2), D admin_moderate on a reflection (6), E public feed agreement (6), G get_presentation known_then (5), H get_capsule_overview public viewer roster (2). Total 28.

begin;
select plan(28);

create function pg_temp.tt_as(p_uid uuid, p_role text, p_sql text)
returns jsonb
language plpgsql
as $fn$
declare
  v_out jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid::text, 'role', p_role)::text, true);
  perform set_config('role', p_role, true);
  execute 'select (' || p_sql || ')::jsonb' into v_out;
  return v_out;
end
$fn$;

-- True when get_public_capsule answers for the id (as the migration role: the RPC is SECURITY DEFINER and anon-safe), false when it raises TT_NOT_FOUND.
create function pg_temp.detail_ok(p_id uuid)
returns boolean
language plpgsql
as $fn$
begin
  perform public.get_public_capsule(p_id);
  return true;
exception when others then
  return false;
end
$fn$;

create function pg_temp.list_has(p_id uuid)
returns boolean
language sql
as $fn$
  select exists (select 1 from jsonb_array_elements(public.list_recent_public_capsules(null, null, 50)) e where e ->> 'id' = p_id::text)
$fn$;

-- B. One function per signature (findings B, content_check) ------------------------------------------------------------------------------------------

select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'materialize_capsule'), 1::bigint,
  'B: exactly one app.materialize_capsule (0016 replaced 0009, no overload)');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'cancel_capsule'), 1::bigint,
  'B: exactly one public.cancel_capsule (0016 replaced 0009)');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'add_contribution'), 1::bigint,
  'B: exactly one public.add_contribution (0025 replaced 0010)');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'get_capsule_overview'), 1::bigint,
  'B: exactly one public.get_capsule_overview (0015 replaced 0011)');
select has_function('app', 'content_check', array['text', 'text', 'integer'], 'B: app.content_check(text, text, int) exists');
select hasnt_function('app', 'content_check', array['text', 'text'], 'B: app.content_check(text, text) of 0010 was dropped (no ambiguous overload)');
select ok(
  (select count(*) = 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'capsule_in_public_output')
  and not has_function_privilege('anon', 'app.capsule_in_public_output(public.capsules)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app.capsule_in_public_output(public.capsules)', 'EXECUTE'),
  'E: app.capsule_in_public_output exists once and has no anon or authenticated EXECUTE'
);

-- C. app.enqueue_ai_job is internal (finding C) ---------------------------------------------------------------------------------------------------------

select ok(
  not has_function_privilege('anon', 'app.enqueue_ai_job(text, uuid, text, text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app.enqueue_ai_job(text, uuid, text, text)', 'EXECUTE'),
  'C: anon and authenticated have no EXECUTE on app.enqueue_ai_job'
);
select ok(
  not has_function_privilege('service_role', 'app.enqueue_ai_job(text, uuid, text, text)', 'EXECUTE'),
  'C: service_role has no direct EXECUTE on app.enqueue_ai_job either (only definer code calls it)'
);

-- Fixtures ---------------------------------------------------------------------------------------------------------------------------------------------

insert into auth.users (id, email) values
  ('a3300000-0000-0000-0000-000000000001', 'tt33owner@test.com'),
  ('a3300000-0000-0000-0000-000000000002', 'tt33admin@test.com'),
  ('a3300000-0000-0000-0000-000000000003', 'tt33other@test.com');
update public.profiles p set handle = v.handle, display_name = v.display_name
from (values
  ('a3300000-0000-0000-0000-000000000001'::uuid, 'tt33_owner', 'TT33 Owner'),
  ('a3300000-0000-0000-0000-000000000002'::uuid, 'tt33_admin', 'TT33 Admin'),
  ('a3300000-0000-0000-0000-000000000003'::uuid, 'tt33_other', 'TT33 Other')
) as v(id, handle, display_name)
where p.id = v.id;
insert into public.admin_users (user_id) values ('a3300000-0000-0000-0000-000000000002');

-- Three personal PUBLIC_ON_OPENING capsules: A (release checked, one eligible contribution), B (no release check, one contribution), C (release checked, no contribution).
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, filling_started_at, sealing_deadline, public_release_checked_at) values
  ('c3300000-0000-0000-0000-00000000000a', 'personal', 'a3300000-0000-0000-0000-000000000001', 'TT33 A released', 'FILLING', 'PUBLIC_ON_OPENING', 'P7D', 'P30D', now(), now() + interval '7 days', now()),
  ('c3300000-0000-0000-0000-00000000000b', 'personal', 'a3300000-0000-0000-0000-000000000001', 'TT33 B unreleased', 'FILLING', 'PUBLIC_ON_OPENING', 'P7D', 'P30D', now(), now() + interval '7 days', null),
  ('c3300000-0000-0000-0000-00000000000c', 'personal', 'a3300000-0000-0000-0000-000000000001', 'TT33 C empty', 'FILLING', 'PUBLIC_ON_OPENING', 'P7D', 'P30D', now(), now() + interval '7 days', now());
insert into public.capsule_contributions (id, capsule_id, author_id, content_type, content_check_status) values
  ('d3300000-0000-0000-0000-00000000000a', 'c3300000-0000-0000-0000-00000000000a', 'a3300000-0000-0000-0000-000000000001', 'text', 'passed'),
  ('d3300000-0000-0000-0000-00000000000b', 'c3300000-0000-0000-0000-00000000000b', 'a3300000-0000-0000-0000-000000000001', 'text', 'passed');
insert into public.contribution_payloads (contribution_id, body_text, payload_sha256) values
  ('d3300000-0000-0000-0000-00000000000a', 'TT33 original words', '\x00'),
  ('d3300000-0000-0000-0000-00000000000b', 'TT33 unreleased words', '\x00');
update public.capsules set status = 'SEALED', sealed_at = now() - interval '3 days', opens_at = now() - interval '1 day'
 where id in ('c3300000-0000-0000-0000-00000000000a', 'c3300000-0000-0000-0000-00000000000b', 'c3300000-0000-0000-0000-00000000000c');

-- A reflection on contribution A (the capsule is effectively OPENED), a report on it, and a stored presentation with owner-seeded known_then and happened_later.
insert into public.contribution_reflections (id, contribution_id, author_id, body) values
  ('e3300000-0000-0000-0000-00000000000a', 'd3300000-0000-0000-0000-00000000000a', 'a3300000-0000-0000-0000-000000000001', 'TT33 reflection body');
insert into public.reports (id, reporter_id, source, target_type, target_id, category, status) values
  ('f3300000-0000-0000-0000-00000000000a', 'a3300000-0000-0000-0000-000000000003', 'user', 'reflection', 'e3300000-0000-0000-0000-00000000000a', 'spam', 'OPEN');
insert into public.then_now_presentations (id, contribution_id, known_then, happened_later, outcome, status, prompt_version, model, is_demo_content) values
  ('a3300000-0000-0000-0000-0000000000aa', 'd3300000-0000-0000-0000-00000000000a',
   jsonb_build_object('title', 'TT33 known then', 'text', 'TT33 what was known then'),
   jsonb_build_object('text', 'TT33 what happened later'),
   'unresolved', 'ready', 'demo-v1', 'demo-seed', true);

create temp table tt33_reflection_before as
  select to_jsonb(r) - 'moderation_state' as j from public.contribution_reflections r where r.id = 'e3300000-0000-0000-0000-00000000000a';

-- D. admin_moderate on a reflection (finding D) ----------------------------------------------------------------------------------------------------------

create temp table tt33_moderation as
  select pg_temp.tt_as('a3300000-0000-0000-0000-000000000002', 'authenticated',
    $q$public.admin_moderate('f3300000-0000-0000-0000-00000000000a'::uuid, 'quarantine', 'TT33 reason')$q$) as j;
reset role;
select is(
  (select j ->> 'resulting_state' from tt33_moderation),
  'quarantined',
  'D: admin_moderate returns resulting_state quarantined for a reflection target'
);
select is(
  (select moderation_state::text from public.contribution_reflections where id = 'e3300000-0000-0000-0000-00000000000a'),
  'quarantined',
  'D: the reflection moderation_state changed to quarantined'
);
select is(
  (select to_jsonb(r) - 'moderation_state' from public.contribution_reflections r where r.id = 'e3300000-0000-0000-0000-00000000000a'),
  (select j from tt33_reflection_before),
  'D: every other column of the reflection (body, author, timestamps, scope) is unchanged'
);
select is(
  (select count(*) from public.audit_log where action = 'admin_moderate' and target_type = 'reflection' and target_id = 'e3300000-0000-0000-0000-00000000000a'),
  1::bigint,
  'D: one audit_log row records the reflection moderation'
);
select ok(
  exists (select 1 from public.moderation_actions
           where report_id = 'f3300000-0000-0000-0000-00000000000a' and target_type = 'reflection' and action = 'quarantine'
             and previous_state = 'visible' and resulting_state = 'quarantined' and moderator_id = 'a3300000-0000-0000-0000-000000000002'),
  'D: moderation_actions records previous_state visible and resulting_state quarantined by the admin'
);
select is((select status::text from public.reports where id = 'f3300000-0000-0000-0000-00000000000a'), 'RESOLVED', 'D: the report is RESOLVED');

-- E. list and detail agree (finding E) ------------------------------------------------------------------------------------------------------------------

select is(pg_temp.list_has('c3300000-0000-0000-0000-00000000000a'), true, 'E: the released capsule with an eligible contribution is listed');
select is(pg_temp.list_has('c3300000-0000-0000-0000-00000000000b'), false, 'E: a capsule without public_release_checked_at is not listed');
select is(pg_temp.list_has('c3300000-0000-0000-0000-00000000000c'), false, 'E: a released capsule with no Public_Output contribution is not listed');
select is(pg_temp.detail_ok('c3300000-0000-0000-0000-00000000000a'), true, 'E: get_public_capsule answers for the listed capsule');
select is(pg_temp.detail_ok('c3300000-0000-0000-0000-00000000000b'), false, 'E: get_public_capsule refuses the capsule without a release check (as the list does)');
select is(pg_temp.detail_ok('c3300000-0000-0000-0000-00000000000c'), false, 'E: get_public_capsule refuses the capsule with no Public_Output contribution (as the list does)');

-- G. get_presentation returns the stored known_then (finding G) -------------------------------------------------------------------------------------------

create temp table tt33_presentation as
  select pg_temp.tt_as('a3300000-0000-0000-0000-000000000001', 'authenticated',
    $q$public.get_presentation('d3300000-0000-0000-0000-00000000000a'::uuid)$q$) as j;
reset role;

select is((select j -> 'known_then' ->> 'status' from tt33_presentation), 'ready', 'G: known_then is ready when the presentation stores a known_then and no snapshot is ready');
select is((select j -> 'known_then' ->> 'source' from tt33_presentation), 'presentation', 'G: known_then is marked as coming from the stored presentation');
select is((select j -> 'known_then' -> 'summary' -> 0 ->> 'text' from tt33_presentation), 'TT33 what was known then', 'G: the stored known_then text is returned');
select is((select j -> 'then' ->> 'text_content' from tt33_presentation), 'TT33 original words', 'G: the original user payload stays in the then section, separate from generated sections');
select is((select j -> 'happened_later' -> 'paragraphs' -> 0 ->> 'text' from tt33_presentation), 'TT33 what happened later', 'G: the stored happened_later text is returned as a ready paragraph');

-- H. get_capsule_overview gives a public viewer of an opened public capsule no roster, invitations, contract versions or member count (residual privacy fix) ----------
-- Definition-level assertions: the personal fixtures above carry no roster, and the RPC reads the stored status, so a behavioural group fixture would need the full contract flow.

select ok(
  pg_get_functiondef('public.get_capsule_overview(uuid)'::regprocedure) like '%v_cap.kind = ''group'' and v_is_member then%'
  and pg_get_functiondef('public.get_capsule_overview(uuid)'::regprocedure) like '%case when v_is_member then v_member_count else null end%',
  'H: roster, invitations, pending contract and member_count are produced only for Members (RLS matrix: capsule_members is audience-only)'
);
select ok(
  pg_get_functiondef('public.get_capsule_overview(uuid)'::regprocedure) like '%in_force_version is not null and (v_is_member or v_is_invitee) then%'
  and has_function_privilege('authenticated', 'public.get_capsule_overview(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.get_capsule_overview(uuid)', 'EXECUTE'),
  'H: the in-force contract is loaded for Members and Invitees only, and the RPC stays authenticated-only'
);

select * from finish();
rollback;
