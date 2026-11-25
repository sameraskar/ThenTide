-- supabase/tests/database/0031_demo_remediation.test.sql
-- pgTAP tests: remediation KH-1..KH-4 (2026-11-22): xid8 exception tokens, worker-only sandbox purge, atomic demo_reset, demo_start after expiry.
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no local Supabase, PostgreSQL or Docker; no isolated test project approved). Never run against dev or production.
-- Aligned with migrations 0001 to 0029 as edited on 2026-11-22: 0002 (retired_at, partial unique index), 0004, 0005, 0006 (purge gate), 0019 (worker), 0028 (demo RPCs, clone), 0025/0027 (active-sandbox predicate).
-- Requirements: 20.7, 20.16, 20.22, 20.23, 20.24, 20.25, 20.26, 20.34.
--
-- Assumptions (to confirm when an isolated test environment is approved):
--   * The suite runs as the migration role (postgres): demo_seed needs session_user postgres or supabase_admin, and the fixtures write tables that API roles cannot write.
--   * auth.users accepts a minimal row (id, is_anonymous); profiles.auth_user_id references auth.users(id). demo_start writes a demo_operator profile whose handle is
--     'demo_' || first 8 characters of the user id, so every fixture user id below starts with a different 8-character prefix.
--   * Follow-up 2026-11-22 (KH-9): app.clone_template_into_sandbox was rewritten against the real schema (0002, 0003, 0020, 0026); section F asserts the cloned row count of every\n--     cloned table against the template count, the copied contract canonical text, the complete roster snapshot set and the operator mapping. Not cloned (no assertion):\n--     media_assets, notifications, event_posts, event_sources, event_follows, source_cards, AI tables, reports, annual records.\n--   * The template 'thentide-v1' is inserted with ON CONFLICT (id) DO NOTHING so a pre-seeded canonical template is preserved intact, and template fixtures/assertions resolve its operator_placeholder_id via pg_temp.tt_ph(). It adds one personal template capsule and one sealed group template capsule with a full child set (plus, at the end,
--     a capsule titled TT31_FAIL that makes a BEFORE INSERT test trigger raise, to force a clone failure inside demo_reset).
--   * Identity is impersonated with request.jwt.claims (pg_temp.tt_login), the worker with {"role":"service_role"} (pg_temp.tt_service_role), as in triggers.test.sql.
--
-- Fixture users (anonymous): u1 a1310000-.. (active sandbox S1), u3 a3310000-.. (expired sandbox SX), u5 a5310000-.. (retired sandbox SR), u6 a6310000-.. (demo_start, then
-- demo_reset), u7 a7310000-.. (expired sandbox SY, then demo_start), u8 a8310000-.. (capacity slot, then forced clone failure), u9 a9310000-.. (refused at capacity).
--
-- Sections: A xid8 token representation (6), D structure and helpers (11), B purge gate and guards (9), C demo_start/demo_reset behaviour (24), F clone fidelity (19, F18 and F19 added for KH-11: no notification from a clone), G get_demo_session (12), E worker (9). Total 90.
-- Not covered: concurrency of demo_start/demo_reset (needs two sessions: integration test, DEFERRED).

begin;
select plan(90);

-- Helpers ------------------------------------------------------------------------------------------------------------------------------------------

create function pg_temp.tt_err(p_sql text)
returns text
language plpgsql
as $fn$
declare
  v_detail text;
  v_reason text;
begin
  execute p_sql;
  return 'NO ERROR';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  begin
    v_reason := coalesce((v_detail::jsonb) ->> 'reason', '');
  exception when others then
    v_reason := '';
  end;
  return sqlstate || ':' || sqlerrm || ':' || v_reason;
end
$fn$;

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
create procedure pg_temp.tt_login(p_uid uuid)
language plpgsql
as $fn$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end
$fn$;
create procedure pg_temp.tt_service_role()
language plpgsql
as $fn$
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
end
$fn$;
create procedure pg_temp.tt_logout()
language plpgsql
as $fn$
begin
  perform set_config('request.jwt.claims', '', true);
end
$fn$;

create temp table tt_state (k text primary key, v jsonb) on commit drop;
create function pg_temp.tt_sb(p_k text) returns uuid language sql as $fn$ select (v ->> 'sandbox_id')::uuid from tt_state where k = p_k $fn$;
create function pg_temp.tt_ph() returns uuid language sql stable as $fn$ select operator_placeholder_id from public.demo_templates where id = 'thentide-v1' $fn$;

-- Fixtures (not assertions) ------------------------------------------------------------------------------------------------------------------------

insert into auth.users (id, is_anonymous) values
  ('a1310000-0000-0000-0000-000000000001', true),
  ('a3310000-0000-0000-0000-000000000003', true),
  ('a5310000-0000-0000-0000-000000000005', true),
  ('a6310000-0000-0000-0000-000000000006', true),
  ('a7310000-0000-0000-0000-000000000007', true),
  ('a8310000-0000-0000-0000-000000000008', true),
  ('a9310000-0000-0000-0000-000000000009', true);

-- Template data goes in under the demo_seed token (migration role). The template 'tt31' only carries the fixture sandboxes; 'thentide-v1' is the one demo_start loads.
do $$ begin perform private.enable_exception('demo_seed'); end $$;

insert into public.profiles (id, kind, handle, display_name, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000f1', 'demo_persona', 'tt31_placeholder', 'Placeholder', 'template');
insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('tt31', '2030-01-01 00:00:00+00', true, 'a0310000-0000-0000-0000-0000000000f1');
insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('thentide-v1', '2030-01-01 00:00:00+00', true, 'a0310000-0000-0000-0000-0000000000f1')
on conflict (id) do nothing;
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id) values
  ('c0310000-0000-0000-0000-000000000001', 'personal', pg_temp.tt_ph(), 'TT31 template capsule', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2031-03-01 12:00:00+00', null, null, null, 'template', null);

-- A sealed GROUP template capsule with a full child set: a shared persona (scope showcase, as in the real seed), contract version (canonical text from the same function as trigger tt10), acceptances, invitation (linked from a
-- member), members, roster snapshots (frozen_at = sealed_at, one per member), early-open request and vote, contribution, payload, reflection, presentation, event and record.
insert into public.profiles (id, kind, handle, display_name, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000f2', 'demo_persona', 'tt31_persona', 'Persona', 'showcase');
insert into public.events (id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, status, demo_scope) values
  ('e0310000-0000-0000-0000-000000000001', 'tt31-event', 'TT31 event', 'other', '2030-01-05 00:00:00+00', '2030-01-15 00:00:00+00', '2030-01-05 00:00:00+00', 'scheduled', 'template');
insert into public.event_records (id, event_id, author_id, kind, prediction_subkind, body, snapshot_phase, demo_scope) values
  ('e0310000-0000-0000-0000-000000000002', 'e0310000-0000-0000-0000-000000000001', 'a0310000-0000-0000-0000-0000000000f2', 'event_reflection', null, 'TT31 record', 'AFTER', 'template');
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, in_force_version, demo_scope, sandbox_id) values
  ('c0310000-0000-0000-0000-000000000003', 'group', pg_temp.tt_ph(), 'TT31 sealed group', 'SEALED', 'GROUP_PRIVATE', 'P7D', 'P6M',
   '2029-12-01 12:00:00+00', '2030-01-08 12:00:00+00', '2030-01-08 12:00:00+00', '2030-07-08 12:00:00+00', '2030-07-08 12:00:00+00', 1, 'template', null);
insert into public.capsule_contract_versions (capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, created_at, demo_scope)
select 'c0310000-0000-0000-0000-000000000003', 1, x.txt, sha256(convert_to(x.txt, 'UTF8')), 'P7D', '2030-01-08 12:00:00+00', 'P6M', 'GROUP_PRIVATE',
       array['text']::app.contribution_type[], pg_temp.tt_ph(), '2029-12-01 12:00:00+00', 'template'
  from (select app.contract_canonical_text(1, 'P7D'::app.filling_window, '2030-01-08 12:00:00+00'::timestamptz, 'P6M'::app.opening_horizon, 'GROUP_PRIVATE'::app.visibility,
                                          array['text']::app.contribution_type[], null) as txt) x;
insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, demo_scope) values
  ('c0310000-0000-0000-0000-000000000003', 1, pg_temp.tt_ph(), '2029-12-01 12:00:00+00', 'template'),
  ('c0310000-0000-0000-0000-000000000003', 1, 'a0310000-0000-0000-0000-0000000000f2', '2029-12-02 12:00:00+00', 'template');
insert into public.invitations (id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, responded_at, accepted_version, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000a1', 'c0310000-0000-0000-0000-000000000003', 'a0310000-0000-0000-0000-0000000000f2', pg_temp.tt_ph(), 'ACCEPTED',
   '2029-12-01 13:00:00+00', '2029-12-10 13:00:00+00', '2029-12-02 12:00:00+00', 1, 'template');
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, invitation_id, demo_scope) values
  ('c0310000-0000-0000-0000-000000000003', pg_temp.tt_ph(), 1, '2029-12-01 12:00:00+00', true, null, 'template'),
  ('c0310000-0000-0000-0000-000000000003', 'a0310000-0000-0000-0000-0000000000f2', 1, '2029-12-02 12:00:00+00', false, 'a0310000-0000-0000-0000-0000000000a1', 'template');
insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope) values
  ('c0310000-0000-0000-0000-000000000003', pg_temp.tt_ph(), '2030-01-08 12:00:00+00', 'template'),
  ('c0310000-0000-0000-0000-000000000003', 'a0310000-0000-0000-0000-0000000000f2', '2030-01-08 12:00:00+00', 'template');
insert into public.early_open_requests (id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000b1', 'c0310000-0000-0000-0000-000000000003', 'a0310000-0000-0000-0000-0000000000f2', '2030-02-01 12:00:00+00', 'PENDING',
   '2030-01-09 12:00:00+00', '2030-02-01 12:00:00+00', 'template');
insert into public.early_open_votes (request_id, capsule_id, voter_id, decision, voted_at, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000b1', 'c0310000-0000-0000-0000-000000000003', 'a0310000-0000-0000-0000-0000000000f2', 'ACCEPT', '2030-01-09 13:00:00+00', 'template');
insert into public.capsule_contributions (id, capsule_id, author_id, content_type, created_at, content_check_status, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000c1', 'c0310000-0000-0000-0000-000000000003', 'a0310000-0000-0000-0000-0000000000f2', 'text', '2029-12-03 12:00:00+00', 'passed', 'template');
insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000c1', 'TT31 payload', sha256(convert_to('TT31 payload', 'UTF8')), 'template');
insert into public.contribution_reflections (id, contribution_id, author_id, body, created_at, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000d1', 'a0310000-0000-0000-0000-0000000000c1', pg_temp.tt_ph(), 'TT31 reflection', '2030-07-09 12:00:00+00', 'template');
insert into public.then_now_presentations (id, contribution_id, status, prompt_version, model, is_demo_content, demo_scope) values
  ('a0310000-0000-0000-0000-0000000000e1', 'a0310000-0000-0000-0000-0000000000c1', 'ready', 'tt31', 'tt31', true, 'template');

do $$ begin perform private.disable_exception('demo_seed'); end $$;

-- S1 active (u1), SX expired in 2020 (u3), SR retired but unexpired (u5), SY expired in 2020 (u7, used by demo_start in section C).
insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at, retired_at) values
  ('b1310000-0000-0000-0000-000000000001', 'a1310000-0000-0000-0000-000000000001', 'tt31', '2030-01-01 00:00:00+00', now(), now() + interval '24 hours', null),
  ('b3310000-0000-0000-0000-000000000003', 'a3310000-0000-0000-0000-000000000003', 'tt31', '2030-01-01 00:00:00+00', '2020-01-01 00:00:00+00', '2020-01-02 00:00:00+00', null),
  ('b5310000-0000-0000-0000-000000000005', 'a5310000-0000-0000-0000-000000000005', 'tt31', '2030-01-01 00:00:00+00', now(), now() + interval '24 hours', now()),
  ('b7310000-0000-0000-0000-000000000007', 'a7310000-0000-0000-0000-000000000007', 'tt31', '2030-01-01 00:00:00+00', '2020-01-01 00:00:00+00', '2020-01-02 00:00:00+00', null);

-- An append-only row of the active sandbox S1 (audit_log), for the guard assertions.
insert into public.audit_log (actor_kind, action, target_type, target_id, demo_scope, sandbox_id) values
  ('system', 'tt31_a1', 'capsule', 'c0310000-0000-0000-0000-000000000001', 'sandbox', 'b1310000-0000-0000-0000-000000000001');

-- A. KH-1: tokens carry pg_current_xact_id() (xid8); a row of another transaction never matches ------------------------------------------------------------

call pg_temp.tt_login('a1310000-0000-0000-0000-000000000001');
call pg_temp.tt_enable('sandbox_clone', 'b1310000-0000-0000-0000-000000000001');
-- A1.
select is(
  (select count(*) from private.exception_tokens
    where kind = 'sandbox_clone' and scope = 'b1310000-0000-0000-0000-000000000001' and xid = pg_current_xact_id()),
  1::bigint,
  'KH-1: the token row carries the current pg_current_xact_id()'
);
-- A2.
select is(
  private.exception_active('sandbox_clone', 'b1310000-0000-0000-0000-000000000001'),
  true,
  'KH-1: exception_active is true for the token of the current transaction'
);
-- A3. A forged row with an older xid8 (current - 1) for the same scope but another kind: not active (cross-transaction reuse is impossible).
insert into private.exception_tokens (xid, kind, scope)
values (((pg_current_xact_id()::text)::bigint - 1)::text::xid8, 'sandbox_purge', 'b1310000-0000-0000-0000-000000000001');
select is(
  private.exception_active('sandbox_purge', 'b1310000-0000-0000-0000-000000000001'),
  false,
  'KH-1: a forged token row with an older xid8 does not activate the exception'
);
call pg_temp.tt_disable('sandbox_clone', 'b1310000-0000-0000-0000-000000000001');
-- A4. After disable the genuine token is gone.
select is(
  private.exception_active('sandbox_clone', 'b1310000-0000-0000-0000-000000000001'),
  false,
  'KH-1: disable_exception removes the token of the current transaction'
);
-- A5. A forged row with a fixed old xid8 for the same kind and scope as the genuine token: not active.
insert into private.exception_tokens (xid, kind, scope)
values ('1'::xid8, 'sandbox_clone', 'b1310000-0000-0000-0000-000000000001');
select is(
  private.exception_active('sandbox_clone', 'b1310000-0000-0000-0000-000000000001'),
  false,
  'KH-1: a forged token row with a fixed old xid8 does not activate the exception'
);
-- A6. One representation: the column is xid8.
select is(
  (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
    where a.attrelid = 'private.exception_tokens'::regclass and a.attname = 'xid'),
  'xid8',
  'KH-1: private.exception_tokens.xid is xid8'
);

-- D. Structure and helpers (KH-3, KH-4) ------------------------------------------------------------------------------------------------------------------

-- D1.
select has_column('public', 'demo_sandboxes', 'retired_at', 'demo_sandboxes has retired_at');
-- D2.
select is(
  (select indexdef like '%UNIQUE%(owner_id)%WHERE (retired_at IS NULL)%' from pg_indexes
    where schemaname = 'public' and indexname = 'demo_one_active_per_owner'),
  true,
  'demo_one_active_per_owner is a partial unique index on owner_id where retired_at is null'
);
-- D3. A second unretired row for the same owner is rejected by the partial unique index.
select is(
  left(pg_temp.tt_err($$insert into public.demo_sandboxes (owner_id, template_id, clock_at, created_at, expires_at)
    values ('a1310000-0000-0000-0000-000000000001', 'tt31', now(), now(), now() + interval '24 hours')$$), 5),
  '23505',
  'one unretired sandbox per owner: a second unretired row is rejected with 23505'
);
-- D4. A retired row for the same owner is accepted.
select lives_ok(
  $$insert into public.demo_sandboxes (owner_id, template_id, clock_at, created_at, expires_at, retired_at)
    values ('a1310000-0000-0000-0000-000000000001', 'tt31', now(), now(), now() + interval '24 hours', now())$$,
  'a retired row for an owner who has an active sandbox is accepted'
);
-- D5.
select has_function('app', 'clone_template_into_sandbox', array['uuid'], 'app.clone_template_into_sandbox(uuid) exists');
-- D6.
select is(
  has_function_privilege('anon', 'app.clone_template_into_sandbox(uuid)', 'EXECUTE')
  or has_function_privilege('authenticated', 'app.clone_template_into_sandbox(uuid)', 'EXECUTE')
  or has_function_privilege('service_role', 'app.clone_template_into_sandbox(uuid)', 'EXECUTE'),
  false,
  'app.clone_template_into_sandbox has no EXECUTE for anon, authenticated or service_role'
);
-- D7. owns_active_sandbox: the owner of a RETIRED sandbox does not own an active one.
call pg_temp.tt_login('a5310000-0000-0000-0000-000000000005');
select is(app.owns_active_sandbox('b5310000-0000-0000-0000-000000000005'), false, 'owns_active_sandbox is false for a retired (unexpired) sandbox');
-- D8. ... nor of an expired one.
call pg_temp.tt_login('a3310000-0000-0000-0000-000000000003');
select is(app.owns_active_sandbox('b3310000-0000-0000-0000-000000000003'), false, 'owns_active_sandbox is false for an expired sandbox');
-- D9. ... but does of an active, unretired one.
call pg_temp.tt_login('a1310000-0000-0000-0000-000000000001');
select is(app.owns_active_sandbox('b1310000-0000-0000-0000-000000000001'), true, 'owns_active_sandbox is true for the active unretired sandbox');
-- D10. require_demo_operator refuses a retired sandbox.
call pg_temp.tt_login('a5310000-0000-0000-0000-000000000005');
select is(
  pg_temp.tt_err($$select app.require_demo_operator('b5310000-0000-0000-0000-000000000005')$$),
  'P0001:TT_DEMO_NOT_OWNER:',
  'require_demo_operator refuses a retired sandbox'
);
-- D11. The RLS policy of demo_sandboxes excludes retired rows.
select is(
  (select qual like '%retired_at IS NULL%' from pg_policies
    where schemaname = 'public' and tablename = 'demo_sandboxes' and policyname = 'demo_sandboxes_select_own'),
  true,
  'demo_sandboxes_select_own requires retired_at is null'
);

-- B. KH-2: the purge gate is worker-only; no sandbox_reset; append-only guard unchanged ---------------------------------------------------------------------

call pg_temp.tt_login('a1310000-0000-0000-0000-000000000001');
-- B1.
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_reset', 'b1310000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:unknown_exception_kind',
  'KH-2: sandbox_reset is an unknown exception kind'
);
-- B2. The operator is refused for the own ACTIVE sandbox.
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b1310000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'KH-2: the operator cannot obtain sandbox_purge for the own active sandbox'
);
-- B3. ... for the own EXPIRED sandbox.
call pg_temp.tt_login('a3310000-0000-0000-0000-000000000003');
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b3310000-0000-0000-0000-000000000003')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'KH-2: the operator cannot obtain sandbox_purge for the own expired sandbox'
);
-- B4. ... for the own RETIRED sandbox.
call pg_temp.tt_login('a5310000-0000-0000-0000-000000000005');
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b5310000-0000-0000-0000-000000000005')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'KH-2: the operator cannot obtain sandbox_purge for the own retired sandbox'
);
-- B5. service_role is refused for an active unretired sandbox.
call pg_temp.tt_service_role();
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b1310000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'KH-2: service_role is refused for an active unretired sandbox'
);
-- B6. service_role is accepted for an expired sandbox.
select lives_ok(
  $$select private.enable_exception('sandbox_purge', 'b3310000-0000-0000-0000-000000000003')$$,
  'KH-2: service_role obtains sandbox_purge for an expired sandbox'
);
call pg_temp.tt_disable('sandbox_purge', 'b3310000-0000-0000-0000-000000000003');
-- B7. service_role is accepted for a retired (unexpired) sandbox.
select lives_ok(
  $$select private.enable_exception('sandbox_purge', 'b5310000-0000-0000-0000-000000000005')$$,
  'KH-2: service_role obtains sandbox_purge for a retired sandbox'
);
call pg_temp.tt_disable('sandbox_purge', 'b5310000-0000-0000-0000-000000000005');
call pg_temp.tt_logout();
-- B8. guard_append_only still rejects DELETE of an append-only sandbox row without a purge token.
select is(
  pg_temp.tt_err($$delete from public.audit_log where action = 'tt31_a1'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'KH-2: DELETE of an append-only row without a purge token is rejected'
);
-- B9. ... and a clone token (the only token an operator can obtain) does not lift it.
call pg_temp.tt_login('a1310000-0000-0000-0000-000000000001');
call pg_temp.tt_enable('sandbox_clone', 'b1310000-0000-0000-0000-000000000001');
select is(
  pg_temp.tt_err($$delete from public.audit_log where action = 'tt31_a1'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'KH-2: DELETE of an append-only row is rejected while the operator holds a clone token'
);
call pg_temp.tt_disable('sandbox_clone', 'b1310000-0000-0000-0000-000000000001');

-- C. KH-3 / KH-4: demo_start, demo_reset, restart after expiry, capacity, atomic failure ------------------------------------------------------------------

-- u6: demo_start, then demo_reset.
call pg_temp.tt_login('a6310000-0000-0000-0000-000000000006');
-- C1.
select lives_ok($$insert into tt_state values ('start6', public.demo_start())$$, 'demo_start creates a sandbox for a new operator');
-- C2.
select is(
  (select count(*) from public.demo_sandboxes where owner_id = 'a6310000-0000-0000-0000-000000000006' and retired_at is null),
  1::bigint,
  'demo_start: exactly one unretired sandbox for the owner'
);
-- C3.
select is(
  (select count(*) from public.capsules where sandbox_id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'start6')),
  (select count(*) from public.capsules where demo_scope = 'template'),
  'demo_start: the sandbox holds the same number of capsules as the template'
);
-- C4.
select lives_ok(
  $$insert into tt_state values ('reset6', public.demo_reset((select (v ->> 'sandbox_id')::uuid from tt_state where k = 'start6')))$$,
  'demo_reset succeeds for the operator of an active sandbox'
);
-- C5.
select is(
  (select retired_at is not null from public.demo_sandboxes where id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'start6')),
  true,
  'demo_reset retires the old sandbox'
);
-- C6.
select is(
  (select id from public.demo_sandboxes where owner_id = 'a6310000-0000-0000-0000-000000000006' and retired_at is null),
  (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'reset6'),
  'demo_reset: the single unretired sandbox of the owner is the NEW one returned by the RPC'
);
-- C7.
select is(
  (select n.created_at = o.created_at and n.expires_at = o.expires_at
     from public.demo_sandboxes n, public.demo_sandboxes o
    where n.id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'reset6')
      and o.id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'start6')),
  true,
  'demo_reset: the new sandbox keeps created_at and expires_at (no expiry extension, Req 20.25)'
);
-- C8.
select is(
  (select count(*) from public.capsules where sandbox_id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'reset6')),
  (select count(*) from public.capsules where demo_scope = 'template'),
  'demo_reset: the new sandbox holds a cloned template set (not empty, Req 20.16)'
);
-- C9.
select is(
  (select count(*) from public.capsules where sandbox_id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'start6')),
  (select count(*) from public.capsules where demo_scope = 'template'),
  'demo_reset deletes nothing: the old sandbox rows are still there until the worker purges them'
);
-- C10.
select is(
  (select v ->> 'previous_sandbox_id' from tt_state where k = 'reset6'),
  (select v ->> 'sandbox_id' from tt_state where k = 'start6'),
  'demo_reset returns previous_sandbox_id'
);
-- C11. The retired id is refused by demo_reset.
select is(
  pg_temp.tt_err(format('select public.demo_reset(%L)', (select v ->> 'sandbox_id' from tt_state where k = 'start6'))),
  'P0001:TT_DEMO_NOT_OWNER:',
  'a retired sandbox id is refused by demo_reset'
);
-- C12. ... and by demo_fast_forward.
select is(
  pg_temp.tt_err(format('select public.demo_fast_forward(%L, %L)', (select v ->> 'sandbox_id' from tt_state where k = 'start6'), '2031-01-01 00:00:00+00')),
  'P0001:TT_DEMO_NOT_OWNER:',
  'a retired sandbox id is refused by demo_fast_forward'
);
-- C13.
select is(
  (select clock_at from public.demo_sandboxes where id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'reset6')),
  (select initial_clock_at from public.demo_templates where id = 'thentide-v1'),
  'demo_reset: the new sandbox starts at the template initial clock'
);

-- F. KH-9: clone fidelity, checked on the sandbox created by demo_reset (reset6): cloned row counts equal the template counts, keys and references are consistent ----------

-- F1. Personas are shared (design: persona IDs unchanged): no profile row is cloned, and the cloned members and roster keep the persona id.
select is(
  (select count(*) from public.profiles where sandbox_id = pg_temp.tt_sb('reset6'))
  + (select count(*) from public.capsule_members where sandbox_id = pg_temp.tt_sb('reset6') and user_id = 'a0310000-0000-0000-0000-0000000000f2')
  - (select count(*) from public.capsule_members where demo_scope = 'template' and user_id = 'a0310000-0000-0000-0000-0000000000f2'),
  0::bigint,
  'clone: no persona profile is cloned and the persona keeps its id in the cloned members'
);
-- F2.
select is(
  (select count(*) from public.capsule_contract_versions where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.capsule_contract_versions where demo_scope = 'template'),
  'clone: capsule_contract_versions'
);
-- F3.
select is(
  (select count(*) from public.contract_acceptances where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.contract_acceptances where demo_scope = 'template'),
  'clone: contract_acceptances'
);
-- F4.
select is(
  (select count(*) from public.invitations where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.invitations where demo_scope = 'template'),
  'clone: invitations'
);
-- F5.
select is(
  (select count(*) from public.capsule_members where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.capsule_members where demo_scope = 'template'),
  'clone: capsule_members'
);
-- F6.
select is(
  (select count(*) from public.capsule_roster_snapshots where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.capsule_roster_snapshots where demo_scope = 'template'),
  'clone: capsule_roster_snapshots'
);
-- F7.
select is(
  (select count(*) from public.early_open_requests where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.early_open_requests where demo_scope = 'template'),
  'clone: early_open_requests'
);
-- F8.
select is(
  (select count(*) from public.early_open_votes where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.early_open_votes where demo_scope = 'template'),
  'clone: early_open_votes'
);
-- F9.
select is(
  (select count(*) from public.capsule_contributions where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.capsule_contributions where demo_scope = 'template'),
  'clone: capsule_contributions'
);
-- F10.
select is(
  (select count(*) from public.contribution_payloads where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.contribution_payloads where demo_scope = 'template'),
  'clone: contribution_payloads'
);
-- F11.
select is(
  (select count(*) from public.contribution_reflections where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.contribution_reflections where demo_scope = 'template'),
  'clone: contribution_reflections'
);
-- F12.
select is(
  (select count(*) from public.then_now_presentations where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.then_now_presentations where demo_scope = 'template'),
  'clone: then_now_presentations'
);
-- F13.
select is(
  (select count(*) from public.events where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.events where demo_scope = 'template'),
  'clone: events'
);
-- F14.
select is(
  (select count(*) from public.event_records where sandbox_id = pg_temp.tt_sb('reset6')),
  (select count(*) from public.event_records where demo_scope = 'template'),
  'clone: event_records'
);
-- F15. The contract version text and hash are copied verbatim (the canonical guard accepted them).
select is(
  (select array_agg(canonical_text || ':' || encode(canonical_sha256, 'hex') order by canonical_text) from public.capsule_contract_versions where sandbox_id = pg_temp.tt_sb('reset6')),
  (select array_agg(canonical_text || ':' || encode(canonical_sha256, 'hex') order by canonical_text) from public.capsule_contract_versions where demo_scope = 'template'),
  'clone: contract canonical text and sha256 are copied verbatim'
);
-- F16. The roster snapshot set is complete: every cloned member of a sealed group capsule has a snapshot, no snapshot lacks a member, and frozen_at = sealed_at.
select is(
  (select count(*) from public.capsules c
    where c.sandbox_id = pg_temp.tt_sb('reset6') and c.kind = 'group' and c.status in ('SEALED', 'OPENED')
      and (exists (select 1 from public.capsule_members m where m.capsule_id = c.id
                    and not exists (select 1 from public.capsule_roster_snapshots s where s.capsule_id = c.id and s.user_id = m.user_id))
           or exists (select 1 from public.capsule_roster_snapshots s where s.capsule_id = c.id
                    and (s.frozen_at <> c.sealed_at or not exists (select 1 from public.capsule_members m where m.capsule_id = c.id and m.user_id = s.user_id))))),
  0::bigint,
  'clone: the roster snapshot set is complete (one per member, frozen_at = sealed_at)'
);
-- F17. The template placeholder is replaced by the operator; no cloned row refers to the placeholder.
select is(
  (select count(*) from public.capsule_members where sandbox_id = pg_temp.tt_sb('reset6') and user_id = 'a6310000-0000-0000-0000-000000000006' and is_creator)
  - (select count(*) from public.capsule_members where demo_scope = 'template' and user_id = pg_temp.tt_ph() and is_creator)
  + (select count(*) from public.capsule_members where sandbox_id = pg_temp.tt_sb('reset6') and user_id = pg_temp.tt_ph()),
  0::bigint,
  'clone: the placeholder creator becomes the operator and no cloned member row keeps the placeholder id'
);

-- F18. KH-11 (follow-up 2026-11-22): the clone inserts contributions and reflections of a sealed/opened group capsule under the sandbox_clone token; the notify triggers
-- (0024) return early, so neither the first sandbox (start6) nor its replacement (reset6) holds a notification.
select is(
  (select count(*) from public.notifications where sandbox_id in (pg_temp.tt_sb('start6'), pg_temp.tt_sb('reset6'))),
  0::bigint,
  'KH-11: cloning a sandbox (demo_start, demo_reset) creates no notification'
);
-- F19. KH-11: nothing in this file creates a notification (template fixtures are template rows, which the triggers skip); a stray row would show up here.
select is(
  (select count(*) from public.notifications),
  0::bigint,
  'KH-11: no notification exists after the template fixtures and the sandbox clones'
);
-- u7: expired sandbox SY, then demo_start (KH-4).
call pg_temp.tt_login('a7310000-0000-0000-0000-000000000007');
-- C14.
select lives_ok($$insert into tt_state values ('start7', public.demo_start())$$, 'KH-4: demo_start succeeds for an operator whose earlier sandbox expired');
-- C15.
select is(
  (select retired_at is not null from public.demo_sandboxes where id = 'b7310000-0000-0000-0000-000000000007'),
  true,
  'KH-4: demo_start retires (does not delete) the expired sandbox'
);
-- C16.
select is(
  (select count(*) from public.demo_sandboxes where owner_id = 'a7310000-0000-0000-0000-000000000007' and retired_at is null and expires_at > now()),
  1::bigint,
  'KH-4: after the restart the owner has exactly one active sandbox'
);
-- C17.
select is(
  (select public.demo_start() ->> 'reused'),
  'true',
  'demo_start returns the existing active sandbox (Req 20.22)'
);

-- Capacity: leave exactly one free slot among ACTIVE sandboxes, plus retired unexpired rows that must not count.
insert into public.demo_sandboxes (owner_id, template_id, clock_at, created_at, expires_at)
select gen_random_uuid(), 'tt31', '2030-01-01 00:00:00+00', now(), now() + interval '24 hours'
  from generate_series(1, 199 - (select count(*)::int from public.demo_sandboxes where expires_at > now() and retired_at is null));
insert into public.demo_sandboxes (owner_id, template_id, clock_at, created_at, expires_at, retired_at)
select gen_random_uuid(), 'tt31', '2030-01-01 00:00:00+00', now(), now() + interval '24 hours', now()
  from generate_series(1, 3);
call pg_temp.tt_login('a8310000-0000-0000-0000-000000000008');
-- C18.
select lives_ok($$insert into tt_state values ('start8', public.demo_start())$$, 'KH-4: the capacity count ignores retired rows (the last slot is available)');
-- C19.
call pg_temp.tt_login('a9310000-0000-0000-0000-000000000009');
select is(
  pg_temp.tt_err($$select public.demo_start()$$),
  'P0001:TT_DEMO_CAPACITY:',
  'demo_start refuses the 201st active sandbox with TT_DEMO_CAPACITY'
);
-- C20.
select is(
  (select count(*) from public.demo_sandboxes where retired_at is null and expires_at > now()),
  200::bigint,
  'the cap counts exactly the active (unexpired, unretired) sandboxes'
);

-- Forced clone failure: a template capsule titled TT31_FAIL makes a BEFORE INSERT test trigger raise when the clone inserts it.
insert into tt_state select 'caps_before', to_jsonb(count(*)) from public.capsules where demo_scope = 'sandbox';
create function pg_temp.tt_fail_clone() returns trigger language plpgsql as $fn$
begin
  if new.demo_scope = 'sandbox' and new.title = 'TT31_FAIL' then
    raise exception 'tt31 forced clone failure';
  end if;
  return new;
end
$fn$;
create trigger zz_tt31_fail before insert on public.capsules for each row execute function pg_temp.tt_fail_clone();
do $$ begin perform private.enable_exception('demo_seed'); end $$;
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id) values
  ('c0310000-0000-0000-0000-000000000002', 'personal', pg_temp.tt_ph(), 'TT31_FAIL', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2031-03-01 12:00:00+00', null, null, null, 'template', null);
do $$ begin perform private.disable_exception('demo_seed'); end $$;
call pg_temp.tt_login('a8310000-0000-0000-0000-000000000008');
-- C21.
select is(
  pg_temp.tt_err(format('select public.demo_reset(%L)', (select v ->> 'sandbox_id' from tt_state where k = 'start8'))),
  'P0001:tt31 forced clone failure:',
  'KH-3: a failing clone makes demo_reset raise'
);
-- C22.
select is(
  (select retired_at is null from public.demo_sandboxes where id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'start8')),
  true,
  'KH-3: after the failed reset the old sandbox is still active (the retirement was rolled back)'
);
-- C23.
select is(
  (select count(*) from public.demo_sandboxes where owner_id = 'a8310000-0000-0000-0000-000000000008'),
  1::bigint,
  'KH-3: after the failed reset no new sandbox row exists (never an empty active sandbox)'
);
-- C24.
select is(
  (select count(*) from public.capsules where demo_scope = 'sandbox'),
  (select (v)::text::bigint from tt_state where k = 'caps_before'),
  'KH-3: after the failed reset no partial clone rows remain'
);

-- G. KH-6 (follow-up 2026-11-22): get_demo_session, the narrow owner-gated dashboard read. Uses the sandbox created by demo_reset (reset6, owner u6, active, cloned),
--    the retired start6 (u6), the expired SX (u3) and u1 as a different user. ------------------------------------------------------------------------------------

-- G1. Grants like the other demo RPCs: anon and authenticated may execute, nobody else gets a wider grant.
select is(
  has_function_privilege('anon', 'public.get_demo_session(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.get_demo_session(uuid)', 'EXECUTE')
  and not has_function_privilege('public', 'public.get_demo_session(uuid)', 'EXECUTE'),
  true,
  'get_demo_session: EXECUTE for anon and authenticated, not for PUBLIC (same as the other demo RPCs)'
);
call pg_temp.tt_login('a6310000-0000-0000-0000-000000000006');
-- G2. The owner gets the sandbox record of the NEW sandbox.
select is(
  (public.get_demo_session(pg_temp.tt_sb('reset6'))) -> 'sandbox' ->> 'id',
  pg_temp.tt_sb('reset6')::text,
  'get_demo_session: the owner gets the sandbox record'
);
-- G3. All cloned capsules, none of another sandbox.
select is(
  jsonb_array_length(public.get_demo_session(pg_temp.tt_sb('reset6')) -> 'capsules')::bigint,
  (select count(*) from public.capsules where sandbox_id = pg_temp.tt_sb('reset6')),
  'get_demo_session: capsules = the capsules of this sandbox'
);
-- G4. All cloned events.
select is(
  jsonb_array_length(public.get_demo_session(pg_temp.tt_sb('reset6')) -> 'events')::bigint,
  (select count(*) from public.events where sandbox_id = pg_temp.tt_sb('reset6')),
  'get_demo_session: events = the events of this sandbox'
);
-- G5. Every returned capsule belongs to this sandbox with scope sandbox.
select is(
  (select count(*) from jsonb_array_elements(public.get_demo_session(pg_temp.tt_sb('reset6')) -> 'capsules') e
    where not exists (select 1 from public.capsules c
                       where c.id = (e ->> 'id')::uuid and c.sandbox_id = pg_temp.tt_sb('reset6') and c.demo_scope = 'sandbox')),
  0::bigint,
  'get_demo_session: no capsule of another sandbox or scope is returned'
);
-- G6. status and opens_at are the EFFECTIVE values of app.capsule_state (there is no persisted effective column).
select is(
  (select count(*) from jsonb_array_elements(public.get_demo_session(pg_temp.tt_sb('reset6')) -> 'capsules') e
     join public.capsules c on c.id = (e ->> 'id')::uuid
     cross join lateral app.capsule_state(c) st
    where e ->> 'status' is distinct from st.status::text
       or (e ->> 'opens_at')::timestamptz is distinct from st.opens_at),
  0::bigint,
  'get_demo_session: status and opens_at equal app.capsule_state of the sandbox clock'
);
-- G7. Only the dashboard fields: no payload, consent, owner or author data, no sandbox_id.
select is(
  (select array_agg(distinct k order by k) from jsonb_array_elements(public.get_demo_session(pg_temp.tt_sb('reset6')) -> 'capsules') e,
     lateral jsonb_object_keys(e) k),
  array['id', 'kind', 'opens_at', 'sealing_deadline', 'status', 'title'],
  'get_demo_session: capsule objects carry only id, kind, title, status, sealing_deadline, opens_at'
);
select is(
  public.get_demo_session(pg_temp.tt_sb('reset6'))::text ~ '"(body_text|payload|payload_sha256|video_url|image_description|owner_id|author_id|user_id|inviter_id|publish_publicly|ai_processing_consent|sandbox_id|template_id|moderation_state)"\s*:',
  false,
  'get_demo_session: no payload, consent, owner, author or sandbox_id key anywhere in the result'
);
-- G9. A different user is refused for this sandbox.
call pg_temp.tt_login('a1310000-0000-0000-0000-000000000001');
select is(
  pg_temp.tt_err(format('select public.get_demo_session(%L)', pg_temp.tt_sb('reset6'))),
  'P0001:TT_DEMO_NOT_OWNER:',
  'get_demo_session: another user gets TT_DEMO_NOT_OWNER'
);
-- G10. The retired id is refused for its former operator.
call pg_temp.tt_login('a6310000-0000-0000-0000-000000000006');
select is(
  pg_temp.tt_err(format('select public.get_demo_session(%L)', pg_temp.tt_sb('start6'))),
  'P0001:TT_DEMO_NOT_OWNER:',
  'get_demo_session: a retired sandbox id is refused'
);
-- G11. An expired sandbox is refused for its owner.
call pg_temp.tt_login('a3310000-0000-0000-0000-000000000003');
select is(
  pg_temp.tt_err($$select public.get_demo_session('b3310000-0000-0000-0000-000000000003')$$),
  'P0001:TT_DEMO_NOT_OWNER:',
  'get_demo_session: an expired sandbox id is refused'
);
-- G12. Without an identity.
call pg_temp.tt_logout();
select is(
  pg_temp.tt_err(format('select public.get_demo_session(%L)', pg_temp.tt_sb('reset6'))),
  'P0001:TT_SIGN_IN_REQUIRED:',
  'get_demo_session: no identity gets TT_SIGN_IN_REQUIRED'
);

-- E. The worker (service_role) is the only deleter; owners with an active sandbox keep their identity ---------------------------------------------------------

drop trigger zz_tt31_fail on public.capsules;
call pg_temp.tt_service_role();
-- E1.
select lives_ok($$select private.process_due_sandboxes(100)$$, 'private.process_due_sandboxes runs for the service_role worker');
-- E2.
select is((select count(*) from public.demo_sandboxes where id = 'b5310000-0000-0000-0000-000000000005'), 0::bigint, 'the worker deletes the retired sandbox SR');
-- E3.
select is((select count(*) from public.demo_sandboxes where id = 'b3310000-0000-0000-0000-000000000003'), 0::bigint, 'the worker deletes the expired sandbox SX');
-- E4.
select is(
  (select count(*) from public.demo_sandboxes where id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'start6'))
  + (select count(*) from public.capsules where sandbox_id = (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'start6')),
  0::bigint,
  'the worker deletes the sandbox retired by demo_reset together with its rows'
);
-- E5.
select is(
  (select count(*) from public.demo_sandboxes
    where id in ('b1310000-0000-0000-0000-000000000001', (select (v ->> 'sandbox_id')::uuid from tt_state where k = 'reset6'))),
  2::bigint,
  'the worker keeps active sandboxes (S1 and the sandbox created by demo_reset)'
);
-- E6.
select is(
  (select count(*) from private.sandbox_cleanup_queue where owner_id = 'a6310000-0000-0000-0000-000000000006'),
  0::bigint,
  'the owner who reset keeps the identity: not queued for cleanup'
);
-- E7.
select is(
  (select count(*) from private.sandbox_cleanup_queue where owner_id = 'a3310000-0000-0000-0000-000000000003'),
  1::bigint,
  'an owner without an active sandbox is queued after the purge'
);
-- E8.
select is(
  (select count(*) from private.list_expired_anonymous_users(100) where user_id = 'a6310000-0000-0000-0000-000000000006'),
  0::bigint,
  'list_expired_anonymous_users never returns an owner with an active sandbox'
);
-- E9.
select is(
  private.exception_active('sandbox_purge', 'b3310000-0000-0000-0000-000000000003'),
  false,
  'the purge token is disabled after the worker run'
);

select * from finish();
rollback;
