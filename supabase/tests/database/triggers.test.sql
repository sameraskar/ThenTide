-- pgTAP tests: immutability and integrity triggers of migration 0006_integrity_triggers.sql.
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no database test environment, task 5.3 DEFERRED). Never run against the dev or production project.
--
-- Aligned with migrations: 0005 24312d589869adfc0b8bfc4db4a272d382c90ec0820da1959cc03c038f138548 / 0006 c338b69233ea3e018e83d1555b361656f8fb1b909ad8542c577bb4f25bfb440b / 0007 c804794f84a48c6feccd2abf7c930ca110693e637e08e378b52ed7a5626281a5
--
-- Purpose: every assertion either expects a rejection with the exact error the trigger raises, or is a positive control proving that the allowed path of the same
-- rule still works. Rejections are P0001 with MESSAGE = the TT_* code (app.fail); the DETAIL "reason" key distinguishes the TT_FORBIDDEN variants.
-- Requirements: 3.9, 3.10, 3.11, 5.15, 6.15, 7.20, 27.1, 27.2, 27.5, 27.9, 23.16 (tasks.md 5.12). Behaviour source: 0002, 0003, 0004 and 0006.
--
-- Method (read before changing anything):
--   * Self-contained, no _helpers.sql, no tests.as(...). Everything runs as the migration role (postgres) inside one transaction that is rolled back.
--     Seed rows are personas (profiles.kind = 'demo_persona', no auth.users rows needed).
--   * Rejections are checked with the temporary helper pg_temp.tt_err(sql). It runs the statement in a sub-block and returns
--     '<SQLSTATE>:<MESSAGE>:<detail.reason or empty>', or 'NO ERROR'. Expected values look like 'P0001:TT_CAPSULE_SEALED:' or
--     'P0001:TT_FORBIDDEN:append_only'. The helper is created in pg_temp and disappears with the rollback.
--   * Clock control: the capsule state functions use now() for rows without a sandbox and demo_sandboxes.clock_at for rows with demo_scope = 'sandbox'.
--     All capsules under test are sandbox rows of sandbox S1, and the test moves S1's Demo_Clock with an UPDATE of demo_sandboxes (no trigger on that table):
--       Phase A  clock 2030-03-01 00:00 (before the deadline D = 2030-03-01 12:00): capsules are FILLING, seed data and "open" rules are tested.
--       Phase B  clock = D: personal and group (2 members) capsules are derived SEALED, a group with 1 member is derived CANCELLED.
--       Phase C  clock 2030-09-01 12:00: the 6-month capsule is derived OPENED.
--       Phase D  purge and clone exception tokens (private.enable_exception 'sandbox_purge' and 'sandbox_clone').
--     The one real-clock capsule (C6, deadline 2020) proves the same barrier with now(); no other real-clock boundary is testable (no clock hook).
--     Sandbox S3 (the purge target, see below) follows the clock of S1 from Phase C on.
--   * Exceptions are TOKENS (0006, remediation A2), not settings. The kinds demo_seed, sandbox_clone, sandbox_purge and eor_approval are enabled with
--     private.enable_exception(kind, scope) and removed with private.disable_exception(kind, scope), through the pg_temp procedures tt_enable and
--     tt_disable below. A plain set_config('app.demo_seed' | 'app.sandbox_clone' | 'app.sandbox_purge' | 'app.eor_approval', ...) must NOT enable anything:
--     one assertion per kind proves it (pg_temp.tt_setting sets such a value). Validation inside enable_exception reads auth.uid(), so the test impersonates a
--     sandbox owner with pg_temp.tt_login(uuid), which sets request.jwt.claims for the transaction (the Supabase auth.uid() reads that setting); tt_logout
--     clears it. The demo_seed kind needs session_user in (postgres, supabase_admin): the suite must be run by the migration role (ASSUMPTION; the seed stops with
--     TT_FORBIDDEN otherwise). The sandboxes S1 and S2 carry created_at/expires_at in 2090 so that app.owns_active_sandbox (real clock) stays true for any real
--     date until then.
--   * SANDBOX PURGE GATE (0006 final): private.enable_exception('sandbox_purge', id) accepts ONLY a caller whose JWT role claim is service_role, for an existing
--     sandbox that has EXPIRED on the real clock (expires_at <= now()) or has been RETIRED (retired_at is not null, added by remediation KH-2/KH-4 and covered in 0031_demo_remediation.test.sql). pg_temp.tt_service_role() sets request.jwt.claims = {"role":"service_role"} (no sub); tt_logout
--     clears it. Because S1 and S2 are active until 2090 and demo_sandboxes has CHECK (expires_at = created_at + 24 h), the purge tests do not touch S1/S2: they use
--     two sandboxes created in 2020 (S3 holds the rows to purge, S4 is "another sandbox" whose token must not reach S3 rows). The refusals (operator on its own
--     active or expired sandbox, service_role on an active sandbox, null scope, unknown id, no identity) and the acceptance (service_role, expired S3) are asserted
--     in section 13.
--   * DEFERRED ROSTER CHECK (tt50 constraint triggers, DEFERRABLE INITIALLY DEFERRED): a transaction that ends in ROLLBACK never runs them. The seed ends with
--     "set constraints all immediate; set constraints all deferred;": the first statement runs every queued check, so the fixtures are verified as valid production
--     states (a failure there is a seed defect), and the second restores deferral so that the rule tests below, which deliberately create intermediate states
--     (for example one roster row of two, or a snapshot on a capsule still stored FILLING), are not failed by the commit-time check. NONE of the assertions in this
--     file depends on the commit-time roster check; it is tested in roster.test.sql with explicit "set constraints all immediate" wrappers.
--   * Trigger order for one event is alphabetical by trigger name (tt10 frozen demo, tt20 same scope, tt30 sealed / immutable / append-only / eor / lifecycle,
--     tt40 hash and media limit). BEFORE triggers run before CHECK, NOT NULL, foreign key and unique checks, so a statement may violate those constraints
--     and still be answered by the trigger code under test. Where the order decides which code is returned, the comment says so.
--
-- Seed map (all ids are fixed so a failure message names the row):
--   profiles u1,u2,u3 (a5120000-...-0001 to 0003); sandboxes S1 (b5120000-...-0001, owner f5120000-...-0001), S2 (...-0002, owner f...-0002) and
--   S3 (...-0003, owner f...-0003) and S4 (...-0004, owner f...-0004), both created and EXPIRED in 2020: S3 is the purge target, S4 owns no rows;
--   capsules C1 to C12 (c5120000-...-0001 to 0012):
--     C1 personal FILLING P6M      C2 group FILLING P30D (2 members u1,u2; version 1)   C3 group FILLING (1 member u1; version 1)
--     C4 personal persisted SEALED C5 group persisted SEALED (2 members u1,u2 with a complete roster snapshot set, frozen_at = sealed_at; opens 2030-03-31 12:00)
--     C6 personal FILLING, scope none, deadline 2020 (real clock)
--     C7 showcase SEALED           C8 template FILLING                                  C9 personal FILLING (lifecycle)   C10 personal DRAFT (lifecycle)
--     C11 group FILLING in sandbox S3 (members u1,u2; version 1; acceptance by u2; contribution K4; request R3 with vote; audit row A3): the purge target.
--     (c5120000-...-0012 is not used.)
--   contributions K1 (C1, payload, 5 media), K2 (C2, 1 media), K3 (C1, no payload), K4 (C11, by u2); early-open requests R1 (C5, PENDING), R2 (C2, PENDING),
--   R3 (C11, PENDING); vote V1 (R2) and V3 (R3), acceptances (C2, 1, u2) and (C11, 1, u2), invitation inv1 (C2, u3, INVITED), audit rows A1 (sandbox S1),
--   A2 (scope none) and A3 (sandbox S3).
--   Roster snapshot and reflection rows of the rule tests are created by the tests themselves (roster C2/u1; reflections 'now' by u1 on K1, 'now2' by u2 on K2
--   and 'now3' by u2 on K4). C5 is the one seeded group capsule stored SEALED; it carries members and snapshots as the commit-time check requires.
--   Seeding path of C5 (no shortcut): inserted FILLING, members inserted while the clock is before the deadline, then updated to SEALED with sealed_at and opens_at
--   (legal at that clock), then the two snapshot rows with frozen_at = sealed_at (guard_roster_insert accepts them: effective SEALED, stored SEALED, members).
--
-- Gaps (NOT asserted; do not add until the object exists or the decision is made):
--   * Tables and triggers of later tasks: public.moderation_actions (append-only, Req 27.33), public.events and event child tables (assert_same_scope,
--     block_frozen_demo_writes, app.guard_event_record, app.events_tree_guard; task 19.1 and later), notifications, reports, source_cards and AI tables.
--   * Concurrency of app.media_limit (advisory lock, two simultaneous inserts) needs two sessions: integration test, DEFERRED with the database tests.
--   * Not covered by a trigger, hence no assertion by design (0006 notes 3, 11): contribution_reflections and capsule_roster_snapshots against the sealed guard
--     (they have their own triggers, tested in sections 8b, 10b and 12), DELETE of capsules, UPDATE of sealed_at and initial_opens_at, TRUNCATE (revoked from
--     API roles, checked in catalogue.test.sql).
--   * Triggers on tables without demo_scope (demo_templates, demo_sandboxes) and the profiles trigger are not exercised (profiles are seeded as scope none).
--   * Not exercised: the FILLING to OPENED status jump, personal-capsule early opening through the eor_approval token (only a group capsule may use it; the
--     rejection for a wrong capsule is covered), the rejection of an invitation UPDATE other than INVITED to EXPIRED beyond the two cases below, and
--     the existence of each of the 43 BEFORE trigger names (catalogue.test.sql assertions 27 and 28 count the 46 triggers by prefix and check the three tt50 ones).
--   * Not asserted: the roster insert on a stored OPENED or CANCELLED capsule; the sandbox_clone token on roster and reflection inserts (the clone path is covered once,
--     on contributions; roster.test.sql uses it to bypass guard_roster_insert); the eor_approval kind for a non-sandbox capsule (needs a real auth.users member); the
--     demo_seed refusal for a session user other than postgres or supabase_admin (needs a second login role); the purge of roster snapshot rows (needs a sandbox that
--     owns a sealed group capsule; the purge paths asserted here use the S3 rows only). The commit-time roster completeness is in roster.test.sql.
--   * Row-level security and read decisions (tasks 5.13, 35.x) are not part of this file.
--
-- Interaction with effective_status.test.sql (task 5.8): its seed was aligned with 0006 in Pass 2 (demo_seed window for showcase and template rows, DRAFT to FILLING
-- for the past-deadline capsules, FILLING to SEALED for the persisted-SEALED capsule). The same seeding techniques are used in the seed block of THIS file.
-- Roster completeness at commit (tt50) is tested in roster.test.sql, not here.

begin;
select plan(129);

-- Helper -------------------------------------------------------------------------------------------------------------------------------------------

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

-- Procedures (CALL prints no row). They run as the migration role. tt_enable and tt_disable wrap the private exception functions; tt_login and
-- tt_logout set the request.jwt.claims setting that auth.uid() reads (transaction-local); tt_setting sets an arbitrary custom setting
-- (used only to prove that a plain setting is inert).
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
-- tt_service_role: the trusted worker identity of the sandbox purge gate (JWT role claim service_role, no sub). Cleared by tt_logout.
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
create procedure pg_temp.tt_setting(p_name text, p_value text)
language plpgsql
as $fn$
begin
  perform set_config(p_name, p_value, true);
end
$fn$;

-- Seed (clock 2030-03-01 00:00, every sandbox capsule is FILLING or persisted) ---------------------------------------------------------------

insert into public.profiles (id, kind, handle, display_name) values
  ('a5120000-0000-0000-0000-000000000001', 'demo_persona', 'tt512_a', 'A'),
  ('a5120000-0000-0000-0000-000000000002', 'demo_persona', 'tt512_b', 'B'),
  ('a5120000-0000-0000-0000-000000000003', 'demo_persona', 'tt512_c', 'C');

insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('tt512', '2030-01-01 00:00:00+00', true, 'a5120000-0000-0000-0000-000000000001');

insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at) values
  ('b5120000-0000-0000-0000-000000000001', 'f5120000-0000-0000-0000-000000000001', 'tt512', '2030-03-01 00:00:00+00', '2090-01-01 00:00:00+00', '2090-01-02 00:00:00+00'),
  ('b5120000-0000-0000-0000-000000000002', 'f5120000-0000-0000-0000-000000000002', 'tt512', '2030-03-01 00:00:00+00', '2090-01-01 00:00:00+00', '2090-01-02 00:00:00+00'),
  -- S3 and S4: created and expired in 2020 on the real clock (expires_at = created_at + 24 h). S3 holds the rows of the purge tests; S4 owns no rows.
  -- The Demo_Clock is independent of expires_at: S3 starts at the same clock as S1 and follows it from Phase C.
  ('b5120000-0000-0000-0000-000000000003', 'f5120000-0000-0000-0000-000000000003', 'tt512', '2030-03-01 00:00:00+00', '2020-01-01 00:00:00+00', '2020-01-02 00:00:00+00'),
  ('b5120000-0000-0000-0000-000000000004', 'f5120000-0000-0000-0000-000000000004', 'tt512', '2030-03-01 00:00:00+00', '2020-01-01 00:00:00+00', '2020-01-02 00:00:00+00');

insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id) values
  ('c5120000-0000-0000-0000-000000000001', 'personal', 'a5120000-0000-0000-0000-000000000001', 'C1 personal filling',        'FILLING', 'PRIVATE',       'P7D',  'P6M',  '2030-03-01 12:00:00+00', null, null, null, 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000002', 'group',    'a5120000-0000-0000-0000-000000000001', 'C2 group 2 members',          'FILLING', 'GROUP_PRIVATE', 'P7D',  'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000003', 'group',    'a5120000-0000-0000-0000-000000000001', 'C3 group 1 member',            'FILLING', 'GROUP_PRIVATE', 'P7D',  'P6M',  '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000004', 'personal', 'a5120000-0000-0000-0000-000000000001', 'C4 personal persisted SEALED', 'SEALED',  'PRIVATE',       'P7D',  'P6M',  '2030-03-01 12:00:00+00', '2030-03-01 12:00:00+00', '2030-09-01 12:00:00+00', null, 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  -- C5 starts FILLING; its members, then the seal and the roster snapshots follow below (see "Seeding path of C5" in the header).
  ('c5120000-0000-0000-0000-000000000005', 'group',    'a5120000-0000-0000-0000-000000000001', 'C5 group persisted SEALED',    'FILLING', 'GROUP_PRIVATE', 'P30D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000006', 'personal', 'a5120000-0000-0000-0000-000000000001', 'C6 real clock past deadline',  'FILLING', 'PRIVATE',       'P7D',  'P30D', '2020-01-01 00:00:00+00', null, null, null, 'none', null),
  ('c5120000-0000-0000-0000-000000000009', 'personal', 'a5120000-0000-0000-0000-000000000001', 'C9 lifecycle',               'FILLING', 'PRIVATE',       'P7D',  'P6M',  '2030-03-01 12:00:00+00', null, null, null, 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000010', 'personal', 'a5120000-0000-0000-0000-000000000001', 'C10 draft',                  'DRAFT',   'PRIVATE',       'P7D',  'P6M',  null,                     null, null, null, 'sandbox', 'b5120000-0000-0000-0000-000000000001');

-- C11: group capsule of the expired sandbox S3, the purge target (FILLING at the seed clock; derived OPENED from Phase C on).
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id) values
  ('c5120000-0000-0000-0000-000000000011', 'group',    'a5120000-0000-0000-0000-000000000001', 'C11 group of purged sandbox S3', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1, 'sandbox', 'b5120000-0000-0000-0000-000000000003');

-- Showcase and template rows can only be seeded while the transaction holds the demo_seed token (migration role only).
call pg_temp.tt_enable('demo_seed');
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, demo_scope, sandbox_id, snapshot_label) values
  ('c5120000-0000-0000-0000-000000000007', 'personal', 'a5120000-0000-0000-0000-000000000001', 'C7 showcase sealed',  'SEALED',  'PRIVATE', 'P7D', 'P6M', '2020-01-01 00:00:00+00', '2020-01-01 00:00:00+00', '2020-06-01 00:00:00+00', 'showcase', null, 'fixed snapshot'),
  ('c5120000-0000-0000-0000-000000000008', 'personal', 'a5120000-0000-0000-0000-000000000001', 'C8 template filling', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2020-01-01 00:00:00+00', null, null, 'template', null, null);
call pg_temp.tt_disable('demo_seed');
-- FIXTURE CORRECTION (2026-11-23 remote run): the literal canonical_text 'x' / canonical_sha256 '\x00' (here and in assertions 19 and 69) predate 0008
-- (tt10_contract_canonical_guard), which rejects any row whose text differs from app.contract_canonical_text(terms). The rows are now built from their
-- own terms with that function and extensions.digest(text, 'sha256'); the guard still validates every row. Terms, ids and scopes are unchanged.
insert into public.capsule_contract_versions (capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, demo_scope, sandbox_id)
  select v.capsule_id::uuid, v.version_no, t.txt, extensions.digest(t.txt, 'sha256'), v.fw::app.filling_window, v.sd::timestamptz, v.oh::app.opening_horizon, v.vis::app.visibility,
         v.types::app.contribution_type[], v.proposed_by::uuid, v.demo_scope::app.demo_scope, v.sandbox_id::uuid
  from (values
  ('c5120000-0000-0000-0000-000000000002', 1, 'P7D', '2030-03-01 12:00:00+00', 'P30D', 'GROUP_PRIVATE', '{text}', 'a5120000-0000-0000-0000-000000000001', 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000003', 1, 'P7D', '2030-03-01 12:00:00+00', 'P6M',  'GROUP_PRIVATE', '{text}', 'a5120000-0000-0000-0000-000000000001', 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000011', 1, 'P7D', '2030-03-01 12:00:00+00', 'P30D', 'GROUP_PRIVATE', '{text}', 'a5120000-0000-0000-0000-000000000001', 'sandbox', 'b5120000-0000-0000-0000-000000000003')
  ) v(capsule_id, version_no, fw, sd, oh, vis, types, proposed_by, demo_scope, sandbox_id)
  cross join lateral (select app.contract_canonical_text(v.version_no, v.fw::app.filling_window, v.sd::timestamptz, v.oh::app.opening_horizon, v.vis::app.visibility, v.types::app.contribution_type[], null) as txt) t;

insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
  ('c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000001', 1, '2030-02-20 00:00:00+00', true,  'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000002', 1, '2030-02-21 00:00:00+00', false, 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000003', 'a5120000-0000-0000-0000-000000000001', 1, '2030-02-20 00:00:00+00', true,  'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  -- C5 (sealed below) needs at least 2 members and one snapshot per member; C11 is the purge target.
  ('c5120000-0000-0000-0000-000000000005', 'a5120000-0000-0000-0000-000000000001', 1, '2030-02-20 00:00:00+00', true,  'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000005', 'a5120000-0000-0000-0000-000000000002', 1, '2030-02-21 00:00:00+00', false, 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000011', 'a5120000-0000-0000-0000-000000000001', 1, '2030-02-20 00:00:00+00', true,  'sandbox', 'b5120000-0000-0000-0000-000000000003'),
  ('c5120000-0000-0000-0000-000000000011', 'a5120000-0000-0000-0000-000000000002', 1, '2030-02-21 00:00:00+00', false, 'sandbox', 'b5120000-0000-0000-0000-000000000003');

insert into public.invitations (id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope, sandbox_id) values
  ('e6120000-0000-0000-0000-000000000001', 'c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000003', 'a5120000-0000-0000-0000-000000000001', 'INVITED', '2030-02-20 00:00:00+00', '2030-03-01 12:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001');

insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, demo_scope, sandbox_id) values
  ('c5120000-0000-0000-0000-000000000002', 1, 'a5120000-0000-0000-0000-000000000002', '2030-02-21 00:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000011', 1, 'a5120000-0000-0000-0000-000000000002', '2030-02-21 00:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000003');

insert into public.capsule_contributions (id, capsule_id, author_id, content_type, publish_publicly, demo_scope, sandbox_id) values
  ('d5120000-0000-0000-0000-000000000004', 'c5120000-0000-0000-0000-000000000011', 'a5120000-0000-0000-0000-000000000002', 'text', true, 'sandbox', 'b5120000-0000-0000-0000-000000000003'),
  ('d5120000-0000-0000-0000-000000000001', 'c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', true, 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('d5120000-0000-0000-0000-000000000002', 'c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000002', 'text', true, 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('d5120000-0000-0000-0000-000000000003', 'c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', false, 'sandbox', 'b5120000-0000-0000-0000-000000000001');

-- K1 payload with a bogus hash: the trigger must overwrite it (section 1).
insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope, sandbox_id) values
  ('d5120000-0000-0000-0000-000000000001', 'hello', '\x00', 'sandbox', 'b5120000-0000-0000-0000-000000000001');

-- Five media rows on K1 (the limit), one on K2.
insert into public.media_assets (id, contribution_id, bucket, storage_path, mime_type, size_bytes, width_px, height_px, checksum_sha256, demo_scope, sandbox_id)
select ('d6120000-0000-0000-0000-00000000010' || g)::uuid, 'd5120000-0000-0000-0000-000000000001', 'capsule-media', 'tt512/k1/' || g, 'image/png', 1000, 10, 10, repeat('0', 64), 'sandbox', 'b5120000-0000-0000-0000-000000000001'
from generate_series(1, 5) as g;
insert into public.media_assets (id, contribution_id, bucket, storage_path, mime_type, size_bytes, width_px, height_px, checksum_sha256, demo_scope, sandbox_id) values
  ('d6120000-0000-0000-0000-000000000106', 'd5120000-0000-0000-0000-000000000002', 'capsule-media', 'tt512/k2/1', 'image/png', 1000, 10, 10, repeat('0', 64), 'sandbox', 'b5120000-0000-0000-0000-000000000001');

insert into public.early_open_requests (id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, demo_scope, sandbox_id) values
  ('e5120000-0000-0000-0000-000000000001', 'c5120000-0000-0000-0000-000000000005', 'a5120000-0000-0000-0000-000000000001', '2030-03-10 12:00:00+00', 'PENDING', '2030-03-01 00:00:00+00', '2030-03-08 00:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('e5120000-0000-0000-0000-000000000002', 'c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000001', '2030-03-20 12:00:00+00', 'PENDING', '2030-03-01 00:00:00+00', '2030-03-08 00:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('e5120000-0000-0000-0000-000000000003', 'c5120000-0000-0000-0000-000000000011', 'a5120000-0000-0000-0000-000000000001', '2030-03-20 12:00:00+00', 'PENDING', '2030-03-01 00:00:00+00', '2030-03-08 00:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000003');

insert into public.early_open_votes (request_id, capsule_id, voter_id, decision, demo_scope, sandbox_id) values
  ('e5120000-0000-0000-0000-000000000002', 'c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000002', 'ACCEPT', 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('e5120000-0000-0000-0000-000000000003', 'c5120000-0000-0000-0000-000000000011', 'a5120000-0000-0000-0000-000000000002', 'ACCEPT', 'sandbox', 'b5120000-0000-0000-0000-000000000003');

insert into public.audit_log (actor_kind, action, target_type, target_id, demo_scope, sandbox_id) values
  ('system', 'tt512_a1', 'capsule', 'c5120000-0000-0000-0000-000000000001', 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('system', 'tt512_a2', 'capsule', 'c5120000-0000-0000-0000-000000000001', 'none', null),
  ('system', 'tt512_a3', 'capsule', 'c5120000-0000-0000-0000-000000000011', 'sandbox', 'b5120000-0000-0000-0000-000000000003');

-- Seal C5 (legal at the seed clock: FILLING to SEALED, opens_at from null), then freeze its roster (frozen_at = sealed_at, one row per member).
update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00'
 where id = 'c5120000-0000-0000-0000-000000000005';
insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id) values
  ('c5120000-0000-0000-0000-000000000005', 'a5120000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001'),
  ('c5120000-0000-0000-0000-000000000005', 'a5120000-0000-0000-0000-000000000002', '2030-03-01 12:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001');

-- Verify the fixtures as production states: run every queued roster-completeness check now, then restore deferral (see header, "DEFERRED ROSTER CHECK").
set constraints all immediate;
set constraints all deferred;

-- 1. Payload hash (app.payload_hash, Req 23.13) ---------------------------------------------------------------------------------------------------
-- Expected digest: sha256 of the UTF-8 text of the JSON array [body_text, video_url, image_description]; jsonb text output separates items with ", ".

-- 1. The K1 payload was inserted with payload_sha256 = \x00; the stored value is the recomputed digest.
select is(
  (select payload_sha256 from public.contribution_payloads where contribution_id = 'd5120000-0000-0000-0000-000000000001'),
  sha256(convert_to('["hello", null, null]', 'UTF8')),
  'payload_hash: a supplied payload_sha256 is replaced by sha256 of ["hello", null, null] on INSERT'
);

update public.contribution_payloads set body_text = 'changed' where contribution_id = 'd5120000-0000-0000-0000-000000000001';
-- 2.
select is(
  (select payload_sha256 from public.contribution_payloads where contribution_id = 'd5120000-0000-0000-0000-000000000001'),
  sha256(convert_to('["changed", null, null]', 'UTF8')),
  'payload_hash: the digest is recomputed when body_text changes'
);

update public.contribution_payloads set payload_sha256 = '\x01' where contribution_id = 'd5120000-0000-0000-0000-000000000001';
-- 3.
select is(
  (select payload_sha256 from public.contribution_payloads where contribution_id = 'd5120000-0000-0000-0000-000000000001'),
  sha256(convert_to('["changed", null, null]', 'UTF8')),
  'payload_hash: writing payload_sha256 directly is overwritten by the recomputed digest'
);

update public.contribution_payloads
   set body_text = 'hello', video_url = 'https://example.org/v', image_description = 'd'
 where contribution_id = 'd5120000-0000-0000-0000-000000000001';
-- 4.
select is(
  (select payload_sha256 from public.contribution_payloads where contribution_id = 'd5120000-0000-0000-0000-000000000001'),
  sha256(convert_to('["hello", "https://example.org/v", "d"]', 'UTF8')),
  'payload_hash: the digest covers body_text, video_url and image_description in that order'
);

-- 2. Media limit (app.media_limit, Req 4.7) ---------------------------------------------------------------------------------------------------------

-- 5.
select is(
  (select count(*)::int from public.media_assets where contribution_id = 'd5120000-0000-0000-0000-000000000001'),
  5,
  'media_limit: five media rows can be inserted for one contribution'
);
-- 6.
select is(
  pg_temp.tt_err($$insert into public.media_assets (id, contribution_id, bucket, storage_path, mime_type, size_bytes, width_px, height_px, checksum_sha256, demo_scope, sandbox_id)
    values ('d6120000-0000-0000-0000-000000000107', 'd5120000-0000-0000-0000-000000000001', 'capsule-media', 'tt512/k1/6', 'image/png', 1000, 10, 10, repeat('0', 64), 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_MEDIA_LIMIT:',
  'media_limit: a sixth media row for the same contribution is rejected (TT_MEDIA_LIMIT)'
);
-- 7.
select is(
  pg_temp.tt_err($$update public.media_assets set contribution_id = 'd5120000-0000-0000-0000-000000000001' where id = 'd6120000-0000-0000-0000-000000000106'$$),
  'P0001:TT_MEDIA_LIMIT:',
  'media_limit: moving a media row to a contribution that already has five is rejected (TT_MEDIA_LIMIT)'
);
-- 8.
select lives_ok(
  $$update public.media_assets set size_bytes = 2000 where id = 'd6120000-0000-0000-0000-000000000101'$$,
  'media_limit: updating another column of a media row of a full contribution is allowed'
);

-- 3. Scope mismatch (app.assert_same_scope, Req 20.21) ------------------------------------------------------------------------------------------------

-- 9. Contribution without sandbox scope under a sandbox capsule.
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', 'none', null)$$),
  'P0001:TT_FORBIDDEN:scope_mismatch',
  'assert_same_scope: a contribution with scope none under a sandbox capsule is rejected'
);
-- 10. Contribution in another sandbox.
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', 'sandbox', 'b5120000-0000-0000-0000-000000000002')$$),
  'P0001:TT_FORBIDDEN:scope_mismatch',
  'assert_same_scope: a contribution in sandbox S2 under a capsule of sandbox S1 is rejected'
);
-- 11. Payload scope against its contribution (K2 has no payload yet).
select is(
  pg_temp.tt_err($$insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000002', 'x', '\x00', 'none', null)$$),
  'P0001:TT_FORBIDDEN:scope_mismatch',
  'assert_same_scope: a payload with scope none under a sandbox contribution is rejected'
);
-- 12. Invitation scope against its capsule.
select is(
  pg_temp.tt_err($$insert into public.invitations (capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000001', 'DECLINED', '2030-02-20 00:00:00+00', '2030-03-01 12:00:00+00', 'none', null)$$),
  'P0001:TT_FORBIDDEN:scope_mismatch',
  'assert_same_scope: an invitation with scope none under a sandbox capsule is rejected'
);
-- 13. UPDATE moving a row out of its parent scope.
select is(
  pg_temp.tt_err($$update public.capsule_contributions set demo_scope = 'none', sandbox_id = null where id = 'd5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:scope_mismatch',
  'assert_same_scope: an UPDATE that moves a contribution out of its capsule scope is rejected'
);
-- 14. Vote scope against its request.
select is(
  pg_temp.tt_err($$insert into public.early_open_votes (request_id, capsule_id, voter_id, decision, demo_scope, sandbox_id)
    values ('e5120000-0000-0000-0000-000000000002', 'c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000001', 'REJECT', 'none', null)$$),
  'P0001:TT_FORBIDDEN:scope_mismatch',
  'assert_same_scope: a vote with scope none under a sandbox request is rejected'
);
-- 15. Positive control: the same payload with the matching scope is accepted.
select lives_ok(
  $$insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000002', 'k2', '\x00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$,
  'assert_same_scope: a payload with the scope of its contribution is accepted'
);

-- 4. Contract version immutability (app.guard_contract_version_immutable, Req 5.15) -------------------------------------------------------------------

-- 16.
select is(
  pg_temp.tt_err($$update public.capsule_contract_versions set canonical_text = 'y' where capsule_id = 'c5120000-0000-0000-0000-000000000002' and version_no = 1$$),
  'P0001:TT_FORBIDDEN:contract_version_immutable',
  'contract version: UPDATE of canonical_text is rejected'
);
-- 17.
select is(
  pg_temp.tt_err($$update public.capsule_contract_versions set canonical_sha256 = '\x01' where capsule_id = 'c5120000-0000-0000-0000-000000000002' and version_no = 1$$),
  'P0001:TT_FORBIDDEN:contract_version_immutable',
  'contract version: UPDATE of canonical_sha256 is rejected'
);
-- 18.
select is(
  pg_temp.tt_err($$delete from public.capsule_contract_versions where capsule_id = 'c5120000-0000-0000-0000-000000000002' and version_no = 1$$),
  'P0001:TT_FORBIDDEN:contract_version_immutable',
  'contract version: DELETE is rejected'
);
-- 19. Positive control: a new version of a FILLING capsule can be inserted.
select lives_ok(
  $$insert into public.capsule_contract_versions (capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, demo_scope, sandbox_id)
  select v.capsule_id::uuid, v.version_no, t.txt, extensions.digest(t.txt, 'sha256'), v.fw::app.filling_window, v.sd::timestamptz, v.oh::app.opening_horizon, v.vis::app.visibility,
         v.types::app.contribution_type[], v.proposed_by::uuid, v.demo_scope::app.demo_scope, v.sandbox_id::uuid
  from (values ('c5120000-0000-0000-0000-000000000002', 2, 'P7D', '2030-03-01 12:00:00+00', 'P30D', 'GROUP_PRIVATE', '{text}', 'a5120000-0000-0000-0000-000000000001', 'sandbox', 'b5120000-0000-0000-0000-000000000001')
  ) v(capsule_id, version_no, fw, sd, oh, vis, types, proposed_by, demo_scope, sandbox_id)
  cross join lateral (select app.contract_canonical_text(v.version_no, v.fw::app.filling_window, v.sd::timestamptz, v.oh::app.opening_horizon, v.vis::app.visibility, v.types::app.contribution_type[], null) as txt) t$$,
  'contract version: inserting a new version into a FILLING capsule is accepted'
);

-- 5. Append-only tables (app.guard_append_only, Req 7.20, 27.33) ------------------------------------------------------------------------------------

-- 20.
select is(
  pg_temp.tt_err($$update public.audit_log set action = 'changed' where action = 'tt512_a1'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'append-only: UPDATE of audit_log is rejected'
);
-- 21.
select is(
  pg_temp.tt_err($$delete from public.audit_log where action = 'tt512_a1'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'append-only: DELETE of audit_log is rejected without a sandbox purge'
);
-- 22.
select is(
  pg_temp.tt_err($$update public.early_open_votes set decision = 'REJECT' where request_id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'append-only: UPDATE of early_open_votes is rejected'
);
-- 23.
select is(
  pg_temp.tt_err($$delete from public.early_open_votes where request_id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'append-only: DELETE of early_open_votes is rejected without a sandbox purge'
);
-- 24. (tt30_..._append_only fires before tt30_..._sealed, so the code is append_only at any capsule state.)
select is(
  pg_temp.tt_err($$update public.contract_acceptances set simulated = true where capsule_id = 'c5120000-0000-0000-0000-000000000002' and version_no = 1$$),
  'P0001:TT_FORBIDDEN:append_only',
  'append-only: UPDATE of contract_acceptances is rejected'
);
-- 25.
select is(
  pg_temp.tt_err($$delete from public.contract_acceptances where capsule_id = 'c5120000-0000-0000-0000-000000000002' and version_no = 1$$),
  'P0001:TT_FORBIDDEN:append_only',
  'append-only: DELETE of contract_acceptances is rejected without a sandbox purge'
);

-- 6. Early-open request rows (app.guard_eor_row, Req 7.20, 7.26, 7.27) ------------------------------------------------------------------------------

-- 26.
select is(
  pg_temp.tt_err($$update public.early_open_requests set proposed_open_at = '2030-03-21 12:00:00+00' where id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:eor_fields_immutable',
  'early-open request: proposed_open_at cannot change'
);
-- 27.
select is(
  pg_temp.tt_err($$update public.early_open_requests set expires_at = '2030-03-07 00:00:00+00' where id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:eor_fields_immutable',
  'early-open request: expires_at cannot change'
);
-- 28.
select is(
  pg_temp.tt_err($$update public.early_open_requests set requested_by = 'a5120000-0000-0000-0000-000000000002' where id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:eor_fields_immutable',
  'early-open request: requested_by cannot change'
);
-- 29.
select is(
  pg_temp.tt_err($$delete from public.early_open_requests where id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:eor_retained',
  'early-open request: DELETE is rejected without a sandbox purge'
);
-- 30.
select is(
  pg_temp.tt_err($$update public.early_open_requests set closed_at = '2030-03-02 00:00:00+00' where id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:eor_close_requires_terminal_status',
  'early-open request: closed_at cannot be set while the status stays PENDING'
);
-- 31. Positive control: PENDING to a terminal status together with closed_at.
select lives_ok(
  $$update public.early_open_requests set status = 'APPROVED', closed_at = '2030-03-02 00:00:00+00' where id = 'e5120000-0000-0000-0000-000000000002'$$,
  'early-open request: PENDING to APPROVED with closed_at is accepted'
);
-- 32.
select is(
  pg_temp.tt_err($$update public.early_open_requests set status = 'REJECTED' where id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_REQUEST_CLOSED:',
  'early-open request: a terminal status cannot change again (TT_REQUEST_CLOSED)'
);
-- 33.
select is(
  pg_temp.tt_err($$update public.early_open_requests set closed_at = '2030-03-03 00:00:00+00' where id = 'e5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_REQUEST_CLOSED:',
  'early-open request: closed_at cannot change once set (TT_REQUEST_CLOSED)'
);

-- 7. Capsule lifecycle, rules independent of the clock (app.guard_capsule_lifecycle, Req 3.10, 5.16) ---------------------------------------------------

-- 34. opens_at equal to sealed_at on INSERT (the trigger runs before the CHECK constraint, so the code is TT_VALIDATION).
select is(
  pg_temp.tt_err($$insert into public.capsules (kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, demo_scope, sandbox_id)
    values ('personal', 'a5120000-0000-0000-0000-000000000001', 'x', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2030-03-01 12:00:00+00', '2030-03-01 12:00:00+00', '2030-03-01 12:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_VALIDATION:',
  'lifecycle: INSERT with opens_at equal to sealed_at is rejected (TT_VALIDATION)'
);
-- 35.
select is(
  pg_temp.tt_err($$update public.capsules set sealed_at = '2030-03-02 00:00:00+00', opens_at = '2030-03-01 00:00:00+00' where id = 'c5120000-0000-0000-0000-000000000009'$$),
  'P0001:TT_VALIDATION:',
  'lifecycle: UPDATE with opens_at earlier than sealed_at is rejected (TT_VALIDATION)'
);
-- 36.
select is(
  pg_temp.tt_err($$update public.capsules set sealing_deadline = '2030-03-02 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000001'$$),
  'P0001:TT_DEADLINE_IMMUTABLE:',
  'lifecycle: sealing_deadline cannot change once set (TT_DEADLINE_IMMUTABLE)'
);
-- 37. Positive control: a DRAFT capsule without a deadline can receive one.
select lives_ok(
  $$update public.capsules set sealing_deadline = '2030-03-01 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000010'$$,
  'lifecycle: sealing_deadline can be set once on a DRAFT capsule that has none'
);
-- 38.
select is(
  pg_temp.tt_err($$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-09-01 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000010'$$),
  'P0001:TT_STATE:',
  'lifecycle: DRAFT to SEALED is not a legal transition (TT_STATE)'
);

-- 8. Frozen showcase and template rows (app.block_frozen_demo_writes, Req 20.4), the demo_seed token is not held ---------------------------------------

-- 39.
select is(
  pg_temp.tt_err($$insert into public.capsules (kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, demo_scope, snapshot_label)
    values ('personal', 'a5120000-0000-0000-0000-000000000001', 'x', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2020-01-01 00:00:00+00', 'showcase', 's')$$),
  'P0001:TT_DEMO_READ_ONLY:',
  'frozen demo: INSERT of a showcase capsule is rejected without the demo_seed token'
);
-- 40.
select is(
  pg_temp.tt_err($$update public.capsules set title = 'y' where id = 'c5120000-0000-0000-0000-000000000007'$$),
  'P0001:TT_DEMO_READ_ONLY:',
  'frozen demo: UPDATE of a showcase capsule is rejected'
);
-- 41.
select is(
  pg_temp.tt_err($$delete from public.capsules where id = 'c5120000-0000-0000-0000-000000000007'$$),
  'P0001:TT_DEMO_READ_ONLY:',
  'frozen demo: DELETE of a showcase capsule is rejected'
);
-- 42.
select is(
  pg_temp.tt_err($$insert into public.capsules (kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, demo_scope)
    values ('personal', 'a5120000-0000-0000-0000-000000000001', 'x', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2020-01-01 00:00:00+00', 'template')$$),
  'P0001:TT_DEMO_READ_ONLY:',
  'frozen demo: INSERT of a template capsule is rejected without the demo_seed token'
);
-- 43.
select is(
  pg_temp.tt_err($$update public.capsules set title = 'y' where id = 'c5120000-0000-0000-0000-000000000008'$$),
  'P0001:TT_DEMO_READ_ONLY:',
  'frozen demo: UPDATE of a template capsule is rejected'
);
-- 44. The new row is checked as well: a sandbox row cannot be turned into a showcase row.
select is(
  pg_temp.tt_err($$update public.capsules set demo_scope = 'showcase', sandbox_id = null, snapshot_label = 'x' where id = 'c5120000-0000-0000-0000-000000000001'$$),
  'P0001:TT_DEMO_READ_ONLY:',
  'frozen demo: an UPDATE that turns a sandbox row into a showcase row is rejected'
);
-- 45. Child table: a showcase contribution on the showcase capsule.
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id, snapshot_label)
    values ('c5120000-0000-0000-0000-000000000007', 'a5120000-0000-0000-0000-000000000001', 'text', 'showcase', null, 'k9')$$),
  'P0001:TT_DEMO_READ_ONLY:',
  'frozen demo: INSERT of a showcase contribution is rejected without the demo_seed token'
);
-- 45a. A plain custom setting is NOT the demo_seed exception (A2): the former setting app.demo_seed = 'on' is inert, the showcase insert is still rejected.
call pg_temp.tt_setting('app.demo_seed', 'on');
select is(
  pg_temp.tt_err($$insert into public.capsules (kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, demo_scope, snapshot_label)
    values ('personal', 'a5120000-0000-0000-0000-000000000001', 'x', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2020-01-01 00:00:00+00', 'showcase', 's')$$),
  'P0001:TT_DEMO_READ_ONLY:',
  'frozen demo: a plain set_config app.demo_seed = on does not enable the exception (token required)'
);
call pg_temp.tt_setting('app.demo_seed', '');

call pg_temp.tt_enable('demo_seed');
-- 46. Positive control: with the demo_seed token a showcase contribution can be seeded into the sealed showcase capsule (the sealed guard skips showcase capsules).
select lives_ok(
  $$insert into public.capsule_contributions (id, capsule_id, author_id, content_type, demo_scope, sandbox_id, snapshot_label)
    values ('d5120000-0000-0000-0000-000000000008', 'c5120000-0000-0000-0000-000000000007', 'a5120000-0000-0000-0000-000000000001', 'text', 'showcase', null, 'k8')$$,
  'frozen demo: with the demo_seed token a showcase contribution can be seeded into a sealed showcase capsule'
);
-- 47.
select lives_ok(
  $$update public.capsules set title = 'C7 showcase renamed' where id = 'c5120000-0000-0000-0000-000000000007'$$,
  'frozen demo: with the demo_seed token a showcase capsule can be updated'
);
call pg_temp.tt_disable('demo_seed');

-- 8b. Roster snapshots and reflections before the deadline (app.guard_roster_insert, app.guard_reflection_state; clock 2030-03-01 00:00, capsules FILLING) ----

-- 47a. Roster insert on a FILLING group capsule: the roster is only frozen at the seal.
select is(
  pg_temp.tt_err($$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000001', '2030-03-01 00:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:roster_not_freezable',
  'roster snapshot: INSERT for a group capsule that is still FILLING is rejected'
);
-- 47b. Roster insert for a personal capsule (Member_Roster exists for group capsules only).
select is(
  pg_temp.tt_err($$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', '2030-03-01 00:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:roster_group_only',
  'roster snapshot: INSERT for a personal capsule is rejected'
);
-- 47c. Reflection on a FILLING capsule (K1 belongs to C1, author u1 is the owner).
select is(
  pg_temp.tt_err($$insert into public.contribution_reflections (contribution_id, author_id, body, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'too early', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_NOT_OPENED:',
  'reflection: INSERT on a capsule that is still FILLING is rejected (TT_NOT_OPENED)'
);

-- Phase B: clock = D (2030-03-01 12:00:00) ----------------------------------------------------------------------------------------------------------------

update public.demo_sandboxes set clock_at = '2030-03-01 12:00:00+00' where id = 'b5120000-0000-0000-0000-000000000001';

-- 9. Preconditions of the sealed barrier tests (derived status, app.capsule_state) --------------------------------------------------------------------------

-- 48.
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c5120000-0000-0000-0000-000000000001'), 'SEALED', 'precondition: personal capsule C1 (stored FILLING) is derived SEALED at the deadline');
-- 49.
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c5120000-0000-0000-0000-000000000002'), 'SEALED', 'precondition: group capsule C2 with 2 members is derived SEALED at the deadline');
-- 50.
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c5120000-0000-0000-0000-000000000003'), 'CANCELLED', 'precondition: group capsule C3 with 1 member is derived CANCELLED at the deadline');

-- 10. Sealed capsule barrier (app.guard_sealed_capsule, Req 3.11, 4.5, 5.20, 6.15) ---------------------------------------------------------------------

-- 51. Contribution INSERT.
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT of a contribution into a derived SEALED capsule is rejected (TT_CAPSULE_SEALED)'
);
-- 52. Contribution UPDATE of a content column.
select is(
  pg_temp.tt_err($$update public.capsule_contributions set content_type = 'prediction' where id = 'd5120000-0000-0000-0000-000000000001'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: UPDATE of content_type on a sealed capsule is rejected'
);
-- 53. Contribution DELETE.
select is(
  pg_temp.tt_err($$delete from public.capsule_contributions where id = 'd5120000-0000-0000-0000-000000000001'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: DELETE of a contribution of a sealed capsule is rejected'
);
-- 54. Exception: moderation_state may change.
select lives_ok(
  $$update public.capsule_contributions set moderation_state = 'restricted' where id = 'd5120000-0000-0000-0000-000000000001'$$,
  'sealed barrier: moderation_state can still be changed on a sealed capsule'
);
-- 55. Exception: withdrawal of public consent on a group capsule.
select lives_ok(
  $$update public.capsule_contributions set publish_publicly = false where id = 'd5120000-0000-0000-0000-000000000002'$$,
  'sealed barrier: publish_publicly true to false is allowed on a sealed group capsule (Req 14.10)'
);
-- 56. The same change on a personal capsule is not an exception.
select is(
  pg_temp.tt_err($$update public.capsule_contributions set publish_publicly = false where id = 'd5120000-0000-0000-0000-000000000001'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: publish_publicly true to false is rejected on a sealed personal capsule'
);
-- 57. Payload UPDATE.
select is(
  pg_temp.tt_err($$update public.contribution_payloads set body_text = 'tampered' where contribution_id = 'd5120000-0000-0000-0000-000000000001'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: UPDATE of a payload of a sealed capsule is rejected'
);
-- 58. Payload INSERT (K3 has no payload).
select is(
  pg_temp.tt_err($$insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000003', 'late', '\x00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT of a payload into a sealed capsule is rejected'
);
-- 59. Payload DELETE.
select is(
  pg_temp.tt_err($$delete from public.contribution_payloads where contribution_id = 'd5120000-0000-0000-0000-000000000001'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: DELETE of a payload of a sealed capsule is rejected'
);
-- 60. Media INSERT (K2 has one media row, so the limit is not the cause; tt30 fires before tt40 anyway).
select is(
  pg_temp.tt_err($$insert into public.media_assets (contribution_id, bucket, storage_path, mime_type, size_bytes, width_px, height_px, checksum_sha256, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000002', 'capsule-media', 'tt512/k2/2', 'image/png', 1000, 10, 10, repeat('0', 64), 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT of a media row into a sealed capsule is rejected'
);
-- 61. Media UPDATE.
select is(
  pg_temp.tt_err($$update public.media_assets set size_bytes = 3000 where id = 'd6120000-0000-0000-0000-000000000101'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: UPDATE of a media row of a sealed capsule is rejected'
);
-- 62. Media DELETE.
select is(
  pg_temp.tt_err($$delete from public.media_assets where id = 'd6120000-0000-0000-0000-000000000101'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: DELETE of a media row of a sealed capsule is rejected'
);
-- 63. Member INSERT (roster frozen).
select is(
  pg_temp.tt_err($$insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000003', 1, '2030-03-01 12:00:00+00', false, 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT of a member into a sealed group capsule is rejected (Req 5.20)'
);
-- 64. Member DELETE.
select is(
  pg_temp.tt_err($$delete from public.capsule_members where capsule_id = 'c5120000-0000-0000-0000-000000000002' and user_id = 'a5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: DELETE of a member of a sealed group capsule is rejected'
);
-- 65. Invitation INSERT (status DECLINED so the partial unique index is not involved).
select is(
  pg_temp.tt_err($$insert into public.invitations (capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000001', 'DECLINED', '2030-02-20 00:00:00+00', '2030-03-01 12:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT of an invitation into a sealed capsule is rejected (Req 6.15)'
);
-- 66. Invitation: accepting after the deadline.
select is(
  pg_temp.tt_err($$update public.invitations set status = 'ACCEPTED' where id = 'e6120000-0000-0000-0000-000000000001'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INVITED to ACCEPTED on a sealed capsule is rejected'
);
-- 67. Exception: INVITED to EXPIRED (seal or cancel step, Req 6.14).
select lives_ok(
  $$update public.invitations set status = 'EXPIRED' where id = 'e6120000-0000-0000-0000-000000000001'$$,
  'sealed barrier: INVITED to EXPIRED is allowed on a sealed capsule'
);
-- 68. Contract acceptance INSERT.
select is(
  pg_temp.tt_err($$insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000002', 1, 'a5120000-0000-0000-0000-000000000003', '2030-03-01 12:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT of a contract acceptance into a sealed capsule is rejected'
);
-- 69. New contract version (insert-only trigger).
select is(
  pg_temp.tt_err($$insert into public.capsule_contract_versions (capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, demo_scope, sandbox_id)
  select v.capsule_id::uuid, v.version_no, t.txt, extensions.digest(t.txt, 'sha256'), v.fw::app.filling_window, v.sd::timestamptz, v.oh::app.opening_horizon, v.vis::app.visibility,
         v.types::app.contribution_type[], v.proposed_by::uuid, v.demo_scope::app.demo_scope, v.sandbox_id::uuid
  from (values ('c5120000-0000-0000-0000-000000000002', 3, 'P7D', '2030-03-01 12:00:00+00', 'P30D', 'GROUP_PRIVATE', '{text}', 'a5120000-0000-0000-0000-000000000001', 'sandbox', 'b5120000-0000-0000-0000-000000000001')
  ) v(capsule_id, version_no, fw, sd, oh, vis, types, proposed_by, demo_scope, sandbox_id)
  cross join lateral (select app.contract_canonical_text(v.version_no, v.fw::app.filling_window, v.sd::timestamptz, v.oh::app.opening_horizon, v.vis::app.visibility, v.types::app.contribution_type[], null) as txt) t$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT of a new contract version into a sealed capsule is rejected'
);
-- 70. Group capsule derived CANCELLED at the deadline (stored FILLING, clock at the deadline).
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000003', 'a5120000-0000-0000-0000-000000000001', 'text', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT into a group capsule that is past its deadline (derived CANCELLED) is rejected'
);
-- 71. Real clock: stored FILLING with a 2020 deadline.
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000006', 'a5120000-0000-0000-0000-000000000001', 'text', 'none', null)$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT into a real-clock capsule past its deadline is rejected'
);

-- 10b. Roster snapshots and reflections at the deadline (clock = D: C1 and C2 are derived SEALED) ----------------------------------------------------------

-- 71a. Roster insert for a user who is not a member of the group capsule (u3 only holds an invitation).
select is(
  pg_temp.tt_err($$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000003', '2030-03-01 12:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:roster_not_member',
  'roster snapshot: INSERT for a user who is not a member of the capsule is rejected'
);
-- 71b. Positive control: at the seal (derived SEALED, stored FILLING) a member can be frozen into the roster.
select lives_ok(
  $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$,
  'roster snapshot: INSERT for a member of a group capsule that is effectively SEALED is accepted'
);
-- 71c. Rows are never updated.
select is(
  pg_temp.tt_err($$update public.capsule_roster_snapshots set frozen_at = '2030-03-01 12:00:01+00' where capsule_id = 'c5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'roster snapshot: UPDATE is rejected (append-only)'
);
-- 71d. Rows are never deleted outside a purge.
select is(
  pg_temp.tt_err($$delete from public.capsule_roster_snapshots where capsule_id = 'c5120000-0000-0000-0000-000000000002'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'roster snapshot: DELETE is rejected without a sandbox purge'
);
-- 71e. Reflection on a SEALED capsule (K1 belongs to C1, derived SEALED at the deadline).
select is(
  pg_temp.tt_err($$insert into public.contribution_reflections (contribution_id, author_id, body, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'sealed', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_NOT_OPENED:',
  'reflection: INSERT on a derived SEALED capsule is rejected (TT_NOT_OPENED)'
);

-- 11. Capsule lifecycle at the deadline (app.guard_capsule_lifecycle, Req 3.9, 5.16, 7.28) ----------------------------------------------------------------

-- 72. opens_at locked on an effectively SEALED capsule.
select is(
  pg_temp.tt_err($$update public.capsules set opens_at = '2030-10-01 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000004'$$),
  'P0001:TT_CAPSULE_SEALED_DATES:',
  'lifecycle: opens_at of a SEALED capsule cannot change (TT_CAPSULE_SEALED_DATES)'
);
-- 73. opening_horizon locked.
select is(
  pg_temp.tt_err($$update public.capsules set opening_horizon = 'P1Y' where id = 'c5120000-0000-0000-0000-000000000004'$$),
  'P0001:TT_CAPSULE_SEALED_DATES:',
  'lifecycle: opening_horizon of a SEALED capsule cannot change (TT_CAPSULE_SEALED_DATES)'
);
-- 74. Positive control: persisting a seal that was only derived (FILLING to SEALED, opens_at from null to a value, horizon unchanged).
select lives_ok(
  $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-09-01 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000009'$$,
  'lifecycle: the Due_Worker can persist a derived seal (FILLING to SEALED with opens_at from null)'
);
-- 75.
select is(
  pg_temp.tt_err($$update public.capsules set status = 'FILLING' where id = 'c5120000-0000-0000-0000-000000000009'$$),
  'P0001:TT_STATE:',
  'lifecycle: SEALED to FILLING is rejected (forward-only, TT_STATE)'
);
-- 76.
select is(
  pg_temp.tt_err($$update public.capsules set status = 'CANCELLED' where id = 'c5120000-0000-0000-0000-000000000009'$$),
  'P0001:TT_STATE:',
  'lifecycle: SEALED to CANCELLED is rejected (TT_STATE)'
);
-- 77. Positive control: SEALED to OPENED.
select lives_ok(
  $$update public.capsules set status = 'OPENED' where id = 'c5120000-0000-0000-0000-000000000004'$$,
  'lifecycle: SEALED to OPENED is accepted'
);
-- 78.
select is(
  pg_temp.tt_err($$update public.capsules set status = 'SEALED' where id = 'c5120000-0000-0000-0000-000000000004'$$),
  'P0001:TT_STATE:',
  'lifecycle: OPENED to SEALED is rejected (OPENED is terminal, TT_STATE)'
);

-- Early-open approval path on C5 (group, effectively SEALED, opens_at 2030-03-31 12:00, R1 PENDING with proposed_open_at 2030-03-10 12:00).
-- 79. No eor_approval token.
select is(
  pg_temp.tt_err($$update public.capsules set opens_at = '2030-03-10 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000005'$$),
  'P0001:TT_CAPSULE_SEALED_DATES:',
  'early-open approval: moving opens_at earlier without an eor_approval token is rejected'
);
-- 80. A plain app.eor_approval setting naming the valid request is inert (A2): only private.enable_exception('eor_approval', request id) approves.
call pg_temp.tt_setting('app.eor_approval', 'e5120000-0000-0000-0000-000000000001');
select is(
  pg_temp.tt_err($$update public.capsules set opens_at = '2030-03-10 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000005'$$),
  'P0001:TT_CAPSULE_SEALED_DATES:',
  'early-open approval: a plain set_config app.eor_approval naming the valid request does not approve (token required)'
);
call pg_temp.tt_setting('app.eor_approval', '');
-- The Demo_Operator (owner f...01 of sandbox S1) enables the token for request R1; enable_exception validates the request, its group capsule and the operator.
call pg_temp.tt_login('f5120000-0000-0000-0000-000000000001');
call pg_temp.tt_enable('eor_approval', 'e5120000-0000-0000-0000-000000000001');
-- 81. Valid request, but the new opens_at differs from proposed_open_at.
select is(
  pg_temp.tt_err($$update public.capsules set opens_at = '2030-03-09 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000005'$$),
  'P0001:TT_CAPSULE_SEALED_DATES:',
  'early-open approval: opens_at different from the proposed_open_at of the token request is rejected'
);
-- 82. Valid request, but the new opens_at is later, not earlier.
select is(
  pg_temp.tt_err($$update public.capsules set opens_at = '2030-04-15 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000005'$$),
  'P0001:TT_CAPSULE_SEALED_DATES:',
  'early-open approval: moving opens_at later is rejected even with a valid request'
);
-- 83. A request that belongs to another capsule (R2 is a request of C2, its proposed_open_at is earlier than the opens_at of C5). Only R2's token is held.
call pg_temp.tt_disable('eor_approval', 'e5120000-0000-0000-0000-000000000001');
call pg_temp.tt_enable('eor_approval', 'e5120000-0000-0000-0000-000000000002');
select is(
  pg_temp.tt_err($$update public.capsules set opens_at = '2030-03-20 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000005'$$),
  'P0001:TT_CAPSULE_SEALED_DATES:',
  'early-open approval: a request of another capsule is rejected'
);
-- 84. Positive control: request of this capsule, PENDING, opens_at equal to proposed_open_at and earlier than the current opens_at.
call pg_temp.tt_disable('eor_approval', 'e5120000-0000-0000-0000-000000000002');
call pg_temp.tt_enable('eor_approval', 'e5120000-0000-0000-0000-000000000001');
select lives_ok(
  $$update public.capsules set opens_at = '2030-03-10 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000005'$$,
  'early-open approval: opens_at moves to proposed_open_at with the eor_approval token of the request'
);
call pg_temp.tt_disable('eor_approval', 'e5120000-0000-0000-0000-000000000001');
call pg_temp.tt_logout();

-- Phase C: clock = 2030-09-01 12:00:00 (C1 opens, 6 months after the deadline) -------------------------------------------------------------------------

update public.demo_sandboxes set clock_at = '2030-09-01 12:00:00+00' where id in ('b5120000-0000-0000-0000-000000000001', 'b5120000-0000-0000-0000-000000000003');

-- Setup for the purge tests (not an assertion): a member of the OPENED group capsule C11 of S3 reflects on K4 (C11 is derived OPENED: deadline + P30D = 2030-03-31 12:00).
insert into public.contribution_reflections (contribution_id, author_id, body, demo_scope, sandbox_id) values
  ('d5120000-0000-0000-0000-000000000004', 'a5120000-0000-0000-0000-000000000002', 'now3', 'sandbox', 'b5120000-0000-0000-0000-000000000003');

-- 12. OPENED capsule -------------------------------------------------------------------------------------------------------------------------------------

-- 85.
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'sealed barrier: INSERT of a contribution into a derived OPENED capsule is rejected'
);
-- 86.
select is(
  pg_temp.tt_err($$update public.capsules set opens_at = '2030-10-01 12:00:00+00' where id = 'c5120000-0000-0000-0000-000000000004'$$),
  'P0001:TT_CAPSULE_SEALED_DATES:',
  'lifecycle: opens_at of an OPENED capsule cannot change (TT_CAPSULE_SEALED_DATES)'
);
-- 87. Positive control (0006 note 3): reflections are written while the capsule is OPENED and are not blocked by the sealed guard.
select lives_ok(
  $$insert into public.contribution_reflections (contribution_id, author_id, body, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'now', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$,
  'sealed barrier: a reflection can be inserted on an OPENED capsule (reflections are not sealed-guarded)'
);
-- 87a. A member of an OPENED group capsule can reflect (C2 is derived OPENED: opens_at = deadline + 30 days = 2030-03-31 12:00; u2 is a member).
select lives_ok(
  $$insert into public.contribution_reflections (contribution_id, author_id, body, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000002', 'now2', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$,
  'reflection: a member of an OPENED group capsule can insert a reflection'
);
-- 87b. An author who is not in the audience (u3 is not a member of C2) is rejected.
select is(
  pg_temp.tt_err($$insert into public.contribution_reflections (contribution_id, author_id, body, demo_scope, sandbox_id)
    values ('d5120000-0000-0000-0000-000000000002', 'a5120000-0000-0000-0000-000000000003', 'outsider', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:reflection_author_not_audience',
  'reflection: INSERT by an author who is not in the audience of the capsule is rejected'
);
-- 87c. Only moderation_state may change: the body is immutable.
select is(
  pg_temp.tt_err($$update public.contribution_reflections set body = 'rewritten' where body = 'now'$$),
  'P0001:TT_FORBIDDEN:reflection_immutable',
  'reflection: UPDATE of a column other than moderation_state is rejected'
);
-- 87d. Positive control: moderation_state can change.
select lives_ok(
  $$update public.contribution_reflections set moderation_state = 'restricted' where body = 'now'$$,
  'reflection: UPDATE of moderation_state is accepted'
);
-- 87e. A reflection is never deleted outside a purge.
select is(
  pg_temp.tt_err($$delete from public.contribution_reflections where body = 'now'$$),
  'P0001:TT_FORBIDDEN:reflection_retained',
  'reflection: DELETE is rejected without a sandbox purge'
);

-- 13. Sandbox clone and purge exception tokens (private.enable_exception 'sandbox_clone' and 'sandbox_purge') ---------------------------------------------

-- 87f. A plain custom setting is NOT the clone exception (A2): the former setting app.sandbox_clone naming the row's own sandbox does not lift the barrier.
call pg_temp.tt_setting('app.sandbox_clone', 'b5120000-0000-0000-0000-000000000001');
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'clone: a plain set_config app.sandbox_clone does not lift the sealed barrier (token required)'
);
call pg_temp.tt_setting('app.sandbox_clone', '');
-- 87g. Same for the purge exception: the former setting app.sandbox_purge does not allow deleting an append-only row.
call pg_temp.tt_setting('app.sandbox_purge', 'b5120000-0000-0000-0000-000000000001');
select is(
  pg_temp.tt_err($$delete from public.audit_log where action = 'tt512_a1'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'purge: a plain set_config app.sandbox_purge does not allow deleting an append-only row (token required)'
);
call pg_temp.tt_setting('app.sandbox_purge', '');
-- 87h. enable_exception validates the caller: the owner of S2 cannot enable the clone token of S1.
call pg_temp.tt_login('f5120000-0000-0000-0000-000000000002');
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_clone', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'clone: private.enable_exception for a sandbox the caller does not own is refused'
);
-- 87i. An unknown kind is refused.
select is(
  pg_temp.tt_err($$select private.enable_exception('bogus')$$),
  'P0001:TT_FORBIDDEN:unknown_exception_kind',
  'exception: private.enable_exception with an unknown kind is refused'
);

-- Sandbox purge gate (0006 final): only a service_role JWT claim, for an existing sandbox that has expired on the real clock. Every refusal stores nothing.
-- 87j. The operator of an ACTIVE sandbox is refused for its own sandbox (no owner branch). S1 is owned by f...01 and active until 2090.
call pg_temp.tt_login('f5120000-0000-0000-0000-000000000001');
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'purge gate: the operator is refused for its own ACTIVE sandbox'
);
-- 87j2. The operator of an EXPIRED sandbox is refused for its own sandbox: expiry alone admits nobody. S3 is owned by f...03 and expired in 2020.
call pg_temp.tt_login('f5120000-0000-0000-0000-000000000003');
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b5120000-0000-0000-0000-000000000003')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'purge gate: the operator is refused for its own EXPIRED sandbox'
);
-- 87j3. A caller without any identity is refused for an expired sandbox.
call pg_temp.tt_logout();
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b5120000-0000-0000-0000-000000000003')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'purge gate: a caller without identity is refused for an expired sandbox'
);
-- 87j4. The service_role claim alone does not admit an ACTIVE sandbox.
call pg_temp.tt_service_role();
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'purge gate: service_role is refused for an ACTIVE sandbox'
);
-- 87j5. A null scope is refused even for service_role.
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', null)$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'purge gate: service_role is refused for a null scope'
);
-- 87j6. An unknown sandbox id is refused even for service_role.
select is(
  pg_temp.tt_err($$select private.enable_exception('sandbox_purge', 'b5120000-0000-0000-0000-0000000000ff')$$),
  'P0001:TT_FORBIDDEN:exception_not_permitted',
  'purge gate: service_role is refused for an unknown sandbox id'
);
-- 87k. Worker path: service_role plus a sandbox expired on the real clock (S3, 2020) is accepted.
select lives_ok(
  $$select private.enable_exception('sandbox_purge', 'b5120000-0000-0000-0000-000000000003')$$,
  'purge gate: service_role is accepted for an expired sandbox'
);
-- 87k2. The token is scoped: active for S3 only, and only as a purge token.
select is(
  (select private.exception_active('sandbox_purge', 'b5120000-0000-0000-0000-000000000003')
          and not private.exception_active('sandbox_purge', 'b5120000-0000-0000-0000-000000000004')
          and not private.exception_active('sandbox_clone', 'b5120000-0000-0000-0000-000000000003')),
  true,
  'purge gate: the accepted token is active for S3 only and only for the sandbox_purge kind'
);
call pg_temp.tt_disable('sandbox_purge', 'b5120000-0000-0000-0000-000000000003');
call pg_temp.tt_logout();

-- 88. Clone token of another sandbox (S2, enabled by its owner): the insert into S1 is still rejected.
call pg_temp.tt_login('f5120000-0000-0000-0000-000000000002');
call pg_temp.tt_enable('sandbox_clone', 'b5120000-0000-0000-0000-000000000002');
select is(
  pg_temp.tt_err($$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'clone: INSERT into a sealed capsule is still rejected when the clone token names another sandbox'
);
call pg_temp.tt_disable('sandbox_clone', 'b5120000-0000-0000-0000-000000000002');
-- 89. Clone token of the row's own sandbox (enabled by its owner).
call pg_temp.tt_login('f5120000-0000-0000-0000-000000000001');
call pg_temp.tt_enable('sandbox_clone', 'b5120000-0000-0000-0000-000000000001');
select lives_ok(
  $$insert into public.capsule_contributions (capsule_id, author_id, content_type, demo_scope, sandbox_id)
    values ('c5120000-0000-0000-0000-000000000001', 'a5120000-0000-0000-0000-000000000001', 'text', 'sandbox', 'b5120000-0000-0000-0000-000000000001')$$,
  'clone: INSERT into a sealed capsule is accepted when the clone token equals the row sandbox'
);
call pg_temp.tt_disable('sandbox_clone', 'b5120000-0000-0000-0000-000000000001');

-- Purge of the rows of sandbox S3 (C11 group capsule derived OPENED, so every sealed guard is active). The worker identity is service_role; S3 and S4 are both expired.
-- S4 owns no rows: its token must never reach a row of S3.
call pg_temp.tt_service_role();

-- 90. Purge token of another sandbox (S4): the contribution K4 of the sealed capsule C11 cannot be deleted.
call pg_temp.tt_enable('sandbox_purge', 'b5120000-0000-0000-0000-000000000004');
select is(
  pg_temp.tt_err($$delete from public.capsule_contributions where id = 'd5120000-0000-0000-0000-000000000004'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'purge: DELETE from a sealed capsule is still rejected when the purge token names another sandbox'
);
-- 90a. The same token does not allow deleting a reflection of S3.
select is(
  pg_temp.tt_err($$delete from public.contribution_reflections where body = 'now3'$$),
  'P0001:TT_FORBIDDEN:reflection_retained',
  'purge: DELETE of a reflection of S3 is rejected while only the purge token of S4 is held'
);
-- 93. DELETE of an audit_log row of S3 with the purge token of S4.
select is(
  pg_temp.tt_err($$delete from public.audit_log where action = 'tt512_a3'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'purge: DELETE of an audit_log row of S3 is rejected while only the purge token of S4 is held'
);
-- 98. Contract version of S3 with the purge token of S4.
select is(
  pg_temp.tt_err($$delete from public.capsule_contract_versions where capsule_id = 'c5120000-0000-0000-0000-000000000011' and version_no = 1$$),
  'P0001:TT_FORBIDDEN:contract_version_immutable',
  'purge: DELETE of a contract version of S3 is rejected while only the purge token of S4 is held'
);
call pg_temp.tt_disable('sandbox_purge', 'b5120000-0000-0000-0000-000000000004');

-- Purge token of the rows' own sandbox (S3).
call pg_temp.tt_enable('sandbox_purge', 'b5120000-0000-0000-0000-000000000003');
-- 91. Reflection of the purged sandbox (deleted first: deleting K4 would cascade to it).
select lives_ok(
  $$delete from public.contribution_reflections where body = 'now3'$$,
  'purge: DELETE of a reflection of the purged sandbox is accepted'
);
-- 92. UPDATE of an append-only row is rejected even during a purge of its sandbox.
select is(
  pg_temp.tt_err($$update public.audit_log set action = 'changed' where action = 'tt512_a3'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'purge: UPDATE of audit_log is rejected even while the purge token equals its sandbox'
);
-- 94. A row with scope none is never removed by a purge.
select is(
  pg_temp.tt_err($$delete from public.audit_log where action = 'tt512_a2'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'purge: an audit_log row without a sandbox is rejected even while a purge token is held'
);
-- 94a. A row of another sandbox (S1) is not removed either.
select is(
  pg_temp.tt_err($$delete from public.audit_log where action = 'tt512_a1'$$),
  'P0001:TT_FORBIDDEN:append_only',
  'purge: an audit_log row of another sandbox (S1) is rejected while the purge token names S3'
);
-- 95. DELETE of the sandbox's own audit row.
select lives_ok(
  $$delete from public.audit_log where action = 'tt512_a3'$$,
  'purge: DELETE of an audit_log row of the purged sandbox is accepted'
);
-- 96. Votes.
select lives_ok(
  $$delete from public.early_open_votes where request_id = 'e5120000-0000-0000-0000-000000000003'$$,
  'purge: DELETE of an early_open_votes row of the purged sandbox is accepted'
);
-- 97. Acceptances (append-only and sealed triggers both accept the purge).
select lives_ok(
  $$delete from public.contract_acceptances where capsule_id = 'c5120000-0000-0000-0000-000000000011' and version_no = 1$$,
  'purge: DELETE of a contract_acceptances row of the purged sandbox is accepted'
);
-- 99. Contract version of the purged sandbox.
select lives_ok(
  $$delete from public.capsule_contract_versions where capsule_id = 'c5120000-0000-0000-0000-000000000011' and version_no = 1$$,
  'purge: DELETE of a contract version of the purged sandbox is accepted'
);
-- 100. Early-open request (its votes are already gone).
select lives_ok(
  $$delete from public.early_open_requests where id = 'e5120000-0000-0000-0000-000000000003'$$,
  'purge: DELETE of an early-open request of the purged sandbox is accepted'
);
-- 91a. The contribution K4 of the sealed capsule C11 (the sealed guard accepts the purge of its own sandbox).
select lives_ok(
  $$delete from public.capsule_contributions where id = 'd5120000-0000-0000-0000-000000000004'$$,
  'purge: DELETE from a sealed capsule is accepted when the purge token equals the row sandbox'
);
call pg_temp.tt_disable('sandbox_purge', 'b5120000-0000-0000-0000-000000000003');
call pg_temp.tt_logout();
select * from finish();
rollback;
