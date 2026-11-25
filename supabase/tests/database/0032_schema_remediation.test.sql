-- supabase/tests/database/0032_schema_remediation.test.sql
-- pgTAP tests: schema remediation KH-11, KH-13, KH-14 (2026-11-22): notification triggers on the real tables, no nonexistent columns/tables/types in function bodies and policies,
-- single-argument app.can_read_payload, single definition of app.can_read_target.
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no local Supabase, PostgreSQL or Docker; no isolated test project approved). Never run against dev or production.
-- Aligned with migrations 0001 to 0029 as edited on 2026-11-22: 0024 (notify triggers), 0025 (app.can_read_target, source_cards), 0026 (get_presentation, AI policies), 0027 (reports).
-- Requirements: 16.16, 16.17, 16.18, 20.28, 11.24, 19.13, 27.24, 27.25, 27.45.
--
-- Assumptions (to confirm when an isolated test environment is approved):
--   * The suite runs as the migration role (postgres): the fixtures write tables that API roles cannot write. Everything is rolled back at the end.
--   * auth.users accepts a minimal row (id, email); profiles.auth_user_id references auth.users(id) and kind 'user' needs id = auth_user_id (0002 checks).
--   * The behavioural section G uses a group capsule that is stored FILLING with a future sealing_deadline and two capsule_members rows; the contribution insert is expected to pass
--     guard_sealed_capsule (0006). Reflection notifications and the sandbox_clone skip are NOT exercised here: the clone skip is asserted in 0031 (F18, F19) because it needs a full template.
--
-- Sections: A removed identifiers (7), B functions and triggers (12), C function bodies and policies (7), G behaviour (4). Total 30.

begin;
select plan(30);

-- A. Objects that do not exist stay absent (KH-11, KH-13) ---------------------------------------------------------------------------------------------

select hasnt_table('public', 'capsule_reflections', 'there is no public.capsule_reflections (the table is contribution_reflections)');
select has_table('public', 'contribution_reflections', 'public.contribution_reflections exists');
select hasnt_column('public', 'events', 'is_visible', 'public.events has no is_visible column');
select hasnt_column('public', 'capsule_members', 'membership_status', 'public.capsule_members has no membership_status column');
select hasnt_column('public', 'capsule_members', 'is_owner', 'public.capsule_members has no is_owner column (the column is is_creator)');
select hasnt_column('public', 'invitations', 'user_id', 'public.invitations has no user_id column (the column is invitee_id)');
select hasnt_type('app', 'capsule_state_result', 'there is no app.capsule_state_result type (the composite is app.capsule_state_t)');

-- B. Functions and triggers (KH-11, KH-13, KH-14) -----------------------------------------------------------------------------------------------------

select has_trigger('public', 'capsule_contributions', 'tt40_notify_group_contribution', 'notify trigger exists on public.capsule_contributions');
select has_trigger('public', 'contribution_reflections', 'tt40_notify_group_reflection', 'notify trigger exists on public.contribution_reflections');
select is(
  (select p.proname::text from pg_trigger t join pg_proc p on p.oid = t.tgfoid
    where t.tgname = 'tt40_notify_group_contribution' and t.tgrelid = 'public.capsule_contributions'::regclass and not t.tgisinternal),
  'notify_group_contribution',
  'tt40_notify_group_contribution runs app.notify_group_contribution'
);
select is(
  (select p.proname::text from pg_trigger t join pg_proc p on p.oid = t.tgfoid
    where t.tgname = 'tt40_notify_group_reflection' and t.tgrelid = 'public.contribution_reflections'::regclass and not t.tgisinternal),
  'notify_group_reflection',
  'tt40_notify_group_reflection runs app.notify_group_reflection'
);
-- tgtype bits: 1 = ROW, 2 = BEFORE, 4 = INSERT
select is(
  (select count(*) from pg_trigger t
    where t.tgname in ('tt40_notify_group_contribution', 'tt40_notify_group_reflection') and not t.tgisinternal
      and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 0 and (t.tgtype & 4) = 4 and (t.tgtype & 8) = 0 and (t.tgtype & 16) = 0),
  2::bigint,
  'both notify triggers are AFTER INSERT FOR EACH ROW only'
);
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname in ('notify_group_contribution', 'notify_group_reflection')
      and p.prosecdef and p.prorettype = 'trigger'::regtype and 'search_path=""' = any (p.proconfig)),
  2::bigint,
  'both trigger functions are SECURITY DEFINER with search_path = empty and return trigger'
);
select ok(
  not has_function_privilege('anon', 'app.notify_group_contribution()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app.notify_group_contribution()', 'EXECUTE')
  and not has_function_privilege('anon', 'app.notify_group_reflection()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app.notify_group_reflection()', 'EXECUTE'),
  'no API role has EXECUTE on the notify trigger functions'
);
select has_function('app', 'can_read_payload', array['uuid'], 'app.can_read_payload(uuid) exists');
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'can_read_payload'),
  1::bigint,
  'KH-14: exactly one app.can_read_payload overload exists (no two-argument form that takes an arbitrary user id)'
);
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'can_read_payload' and p.pronargs <> 1),
  0::bigint,
  'KH-14: no app.can_read_payload with a number of arguments other than 1'
);
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'can_read_target'),
  1::bigint,
  'KH-13: exactly one app.can_read_target overload exists (single definition)'
);
select has_function('app', 'can_read_reflection_parent', array['uuid'], 'app.can_read_reflection_parent(uuid) exists (used by the reflection branch of can_read_target)');

-- C. Function bodies and policies carry no nonexistent identifier (KH-11, KH-13, KH-14) ----------------------------------------------------------------

select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app', 'public', 'private') and p.prokind = 'f'
      -- OVER-BROAD MATCH corrected 2026-11-23 (remote run): the only hit was the comment "events has no is_visible column" in
      -- public.save_event_source_card (0025), not a reference. Line comments are removed before matching; code references still fail the assertion.
      and regexp_replace(p.prosrc, '--[^\n]*', '', 'g') ~* '(capsule_reflections|is_visible|membership_status|capsule_state_result)'),
  0::bigint,
  'no function body in app, public or private mentions capsule_reflections, is_visible, membership_status or capsule_state_result'
);
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app', 'public', 'private') and p.prokind = 'f'
      and p.prosrc ~* 'can_read_payload\s*\([^()]*,'),
  0::bigint,
  'KH-14: no function body calls app.can_read_payload with a second argument'
);
select ok(
  pg_get_functiondef('public.get_presentation(uuid)'::regprocedure) ~ 'app\.can_read_payload\s*\(\s*v_contrib\.id\s*\)',
  'KH-14: get_presentation authorizes with the single-argument app.can_read_payload(v_contrib.id) (the real caller, auth.uid())'
);
select ok(
  pg_get_functiondef('app.can_read_target(text,uuid)'::regprocedure) ~ 'contribution_reflections'
  and pg_get_functiondef('app.can_read_target(text,uuid)'::regprocedure) ~ 'can_read_reflection_parent'
  and pg_get_functiondef('app.can_read_target(text,uuid)'::regprocedure) ~ 'app\.can_read_payload\s*\(\s*p_id\s*\)',
  'KH-13/KH-14: app.can_read_target reads contribution_reflections through can_read_reflection_parent and uses the single-argument can_read_payload'
);
select is(
  (select count(*) from pg_policies
    where schemaname = 'public' and (coalesce(qual, '') ~* '(is_visible|capsule_reflections)' or coalesce(qual, '') ~* 'can_read_payload\s*\([^()]*,')),
  0::bigint,
  'no policy qualification mentions is_visible, capsule_reflections or a two-argument can_read_payload'
);
select ok(
  (select qual from pg_policies where schemaname = 'public' and tablename = 'source_cards' and policyname = 'source_cards_select') ~ 'owns_active_sandbox',
  'KH-13: source_cards_select reads the event through the events_select predicate (scope none or showcase, or own active sandbox)'
);
select is(
  (select count(*) from pg_policies where schemaname = 'public' and tablename in ('then_now_presentations', 'ai_citations', 'ai_context_snapshots') and cmd = 'SELECT'),
  3::bigint,
  'KH-14: the three AI read policies (presentations, citations, snapshots) exist'
);

-- G. Behaviour of the contribution trigger (KH-11, Req 16.16, 16.17) ---------------------------------------------------------------------------------

insert into auth.users (id, email) values
  ('a3200000-0000-0000-0000-000000000001', 'tt32a@test.com'),
  ('a3200000-0000-0000-0000-000000000002', 'tt32b@test.com');
-- The trigger app.on_auth_user_created (0007) creates both profiles; set handle and display name afterwards (no second INSERT of the same id).
update public.profiles p set handle = v.handle, display_name = v.display_name
from (values
  ('a3200000-0000-0000-0000-000000000001'::uuid, 'tt32_creator', 'TT32 Creator'),
  ('a3200000-0000-0000-0000-000000000002'::uuid, 'tt32_member', 'TT32 Member')
) as v(id, handle, display_name)
where p.id = v.id;
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, filling_started_at, sealing_deadline, in_force_version) values
  ('c3200000-0000-0000-0000-000000000001', 'group', 'a3200000-0000-0000-0000-000000000001', 'TT32 filling group', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', now(), now() + interval '7 days', 1);
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator) values
  ('c3200000-0000-0000-0000-000000000001', 'a3200000-0000-0000-0000-000000000001', 1, now(), true),
  ('c3200000-0000-0000-0000-000000000001', 'a3200000-0000-0000-0000-000000000002', 1, now(), false);
insert into public.capsule_contributions (id, capsule_id, author_id, content_type) values
  ('d3200000-0000-0000-0000-000000000001', 'c3200000-0000-0000-0000-000000000001', 'a3200000-0000-0000-0000-000000000002', 'text');

select is(
  (select count(*) from public.notifications where type = 'group_contributions' and recipient_id = 'a3200000-0000-0000-0000-000000000001'
     and (payload ->> 'contribution_id')::uuid = 'd3200000-0000-0000-0000-000000000001'),
  1::bigint,
  'KH-11: a contribution to a FILLING group capsule notifies the other member (the creator has a capsule_members row)'
);
select is(
  (select count(*) from public.notifications where recipient_id = 'a3200000-0000-0000-0000-000000000002'),
  0::bigint,
  'KH-11: the author of the contribution is not notified (actor exclusion, Req 16.4)'
);

insert into public.capsule_contributions (id, capsule_id, author_id, content_type) values
  ('d3200000-0000-0000-0000-000000000002', 'c3200000-0000-0000-0000-000000000001', 'a3200000-0000-0000-0000-000000000002', 'text');

select is(
  (select count(*) from public.notifications where type = 'group_contributions' and recipient_id = 'a3200000-0000-0000-0000-000000000001' and read_at is null),
  1::bigint,
  'KH-11: a second contribution while the first notification is unread creates no second notification (dedupe_scope = capsule id, Req 16.17)'
);
select is(
  (select count(*) from public.notifications where demo_scope <> 'none'),
  0::bigint,
  'KH-11: notifications of a non-demo capsule carry demo_scope none'
);

select * from finish();
rollback;
