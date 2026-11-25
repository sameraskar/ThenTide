-- pgTAP tests: roster completeness at commit (tt50 deferred constraint triggers, app.assert_roster_complete) and the roster insert guard of migration 0006.
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no database test environment, task 5.3 DEFERRED). Never run against the dev or production project.
--
-- Aligned with migrations: 0005 24312d589869adfc0b8bfc4db4a272d382c90ec0820da1959cc03c038f138548 / 0006 c338b69233ea3e018e83d1555b361656f8fb1b909ad8542c577bb4f25bfb440b / 0007 c804794f84a48c6feccd2abf7c930ca110693e637e08e378b52ed7a5626281a5
--
-- Purpose: tt50_capsules_roster_complete, tt50_capsule_roster_snapshots_complete and tt50_capsule_members_roster_complete (all AFTER ROW, DEFERRABLE INITIALLY
-- DEFERRED) call app.assert_roster_complete(). At COMMIT a group capsule stored SEALED or OPENED must have sealed_at, at least 2 capsule_members rows, exactly one
-- capsule_roster_snapshots row per member and frozen_at = sealed_at on every row; personal capsules, and group capsules stored DRAFT, FILLING or CANCELLED, must
-- have no snapshot rows. Requirements: 5.20, 6.13, 6.15 (tasks.md 5.12). Behaviour source: 0002 (tables, CHECKs) and 0006 (sections 9b, 9d, 10f).
--
-- HOW THE DEFERRED CHECK IS FORCED (read before changing anything):
--   * pgTAP ends the transaction with ROLLBACK, so a DEFERRED constraint trigger never fires on its own. Every scenario that depends on the commit-time check goes
--     through pg_temp.tt_commit(statements): it runs the statements in order, then "set constraints all immediate" (this runs every queued tt50 event now and
--     raises the TT_* error of the first failing capsule), then "set constraints all deferred". It returns 'NO ERROR' or '<SQLSTATE>:<MESSAGE>:<reason>'. A failure rolls
--     back the whole helper call (a plpgsql exception block is a subtransaction), including the queued events and the SET CONSTRAINTS mode, so scenarios cannot
--     contaminate each other. A successful call leaves its rows in place (they were verified as a valid committed state).
--   * No statement of this file that creates a state invalid at commit is executed outside tt_commit or pg_temp.tt_probe (which rolls its statements back), because a
--     stray queued event would fail the next tt_commit. The seed ends with "set constraints all immediate; set constraints all deferred;" so the fixtures themselves
--     are verified as valid production states (every seeded group capsule is stored FILLING, so no snapshot is required).
--   * Immediate guards (app.guard_roster_insert, app.guard_sealed_capsule, app.guard_append_only) are checked with pg_temp.tt_err(sql), which does not touch the
--     deferred queue. Where a commit-level rule is unreachable through the immediate guard, the sandbox_clone token bypasses guard_roster_insert (it returns before
--     any check): private.enable_exception('sandbox_clone', S1) needs auth.uid() = the owner of the unexpired sandbox S1, so the test impersonates it with
--     pg_temp.tt_login (request.jwt.claims). The clone token does NOT turn the tt50 check off (0006, "What is skipped").
--   * The showcase and template scenarios need the demo_seed token (session_user postgres or supabase_admin: the suite must run as the migration role; ASSUMPTION).
--
-- Clock: all scenario capsules are sandbox rows of S1 (active until 2090, so app.owns_active_sandbox holds for any real date before then). The Demo_Clock is moved by an
-- UPDATE of demo_sandboxes.clock_at (no trigger): Phase A clock 2030-03-01 00:00 (before the deadline D = 2030-03-01 12:00, capsules FILLING), Phase B clock = D (a
-- stored-FILLING capsule is derived SEALED, a group capsule with fewer than 2 members is derived CANCELLED). Members are inserted in Phase A, as production does.
-- The seal is persisted like the Due_Worker does (0006 header, "Persistence of the seal"): status SEALED, sealed_at = D, opens_at = D + 30 days, and one snapshot
-- per member with frozen_at = D, in either order, in one transaction.
--
-- Seed map (ids: a5121000-... personas u1 to u3, b5121000-...-0001 sandbox S1 with owner f5121000-...-0001, c5121000-...-00NN capsules):
--   P1 (01) personal; G1 (02) group 2 members (Phase A rules); G2 (03) group 2 members (SEALED without sealed_at: CHECK); G3 (04) group 1 member (below minimum);
--   G4 (05) 2 members, one snapshot (missing); G5 (06) 2 members + a snapshot of a non-member (extra); G6 (07) 2 members (frozen_at mismatch at insert time);
--   G7 (08) 2 members (frozen_at mismatch at commit); G8 (09) 2 members, complete (seal first); G9 (10) 2 members, complete (snapshots first);
--   G10 (11) group 1 member (CANCELLED). Showcase (21) and template (22) group capsules are created inside the scenarios.
--
-- Gaps (NOT asserted):
--   * roster_sealed_at_missing is unreachable through SQL: the CHECK of 0002 (status SEALED or OPENED needs sealed_at and opens_at) raises 23514 first, at the end of
--     the statement, so the assertion for a group capsule stored SEALED without sealed_at expects 23514 (defence in depth in app.assert_roster_complete stays untested).
--   * Deleting a snapshot (needs the sandbox_purge token, a service_role claim and an expired sandbox that owns a sealed group capsule) and a member change under the
--     purge token are not exercised; a snapshot DELETE is otherwise rejected by app.guard_append_only (triggers.test.sql covers that rule for the purge path of S3).
--   * An OPENED group capsule stored in a sandbox, the annual kind, and a real COMMIT (no test ends in COMMIT) are not exercised.

begin;
select plan(24);

-- Helpers ------------------------------------------------------------------------------------------------------------------------------------------

-- tt_err: runs one statement, returns 'NO ERROR' or '<SQLSTATE>:<MESSAGE>:<detail.reason>'.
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

-- tt_commit: runs the statements, then forces the deferred roster check (set constraints all immediate) and restores deferral. Same result format as tt_err.
create function pg_temp.tt_commit(p_sql text[])
returns text
language plpgsql
as $fn$
declare
  v_stmt text;
  v_detail text;
  v_reason text;
begin
  foreach v_stmt in array p_sql loop
    execute v_stmt;
  end loop;
  set constraints all immediate;
  set constraints all deferred;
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

-- tt_probe: runs the statements WITHOUT forcing the deferred check, then rolls everything back (inner subtransaction). Returns 'NO ERROR' when no immediate rule fired.
create function pg_temp.tt_probe(p_sql text[])
returns text
language plpgsql
as $fn$
declare
  v_stmt text;
begin
  begin
    foreach v_stmt in array p_sql loop
      execute v_stmt;
    end loop;
    raise exception 'probe' using errcode = 'TT999';
  exception when sqlstate 'TT999' then
    null;
  end;
  return 'NO ERROR';
exception when others then
  return sqlstate || ':' || sqlerrm;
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
create procedure pg_temp.tt_logout()
language plpgsql
as $fn$
begin
  perform set_config('request.jwt.claims', '', true);
end
$fn$;

-- Seed (Phase A: clock 2030-03-01 00:00; every capsule is FILLING) ---------------------------------------------------------------------------------

insert into public.profiles (id, kind, handle, display_name) values
  ('a5121000-0000-0000-0000-000000000001', 'demo_persona', 'tt512r_a', 'A'),
  ('a5121000-0000-0000-0000-000000000002', 'demo_persona', 'tt512r_b', 'B'),
  ('a5121000-0000-0000-0000-000000000003', 'demo_persona', 'tt512r_c', 'C');

insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('tt512r', '2030-01-01 00:00:00+00', true, 'a5121000-0000-0000-0000-000000000001');

insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at) values
  ('b5121000-0000-0000-0000-000000000001', 'f5121000-0000-0000-0000-000000000001', 'tt512r', '2030-03-01 00:00:00+00', '2090-01-01 00:00:00+00', '2090-01-02 00:00:00+00');

insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id) values
  ('c5121000-0000-0000-0000-000000000001', 'personal', 'a5121000-0000-0000-0000-000000000001', 'P1 personal',       'FILLING', 'PRIVATE',       'P7D', 'P6M',  '2030-03-01 12:00:00+00', null, null, null, 'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000002', 'group',    'a5121000-0000-0000-0000-000000000001', 'G1 phase A',        'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000003', 'group',    'a5121000-0000-0000-0000-000000000001', 'G2 no sealed_at',   'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000004', 'group',    'a5121000-0000-0000-0000-000000000001', 'G3 one member',      'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000005', 'group',    'a5121000-0000-0000-0000-000000000001', 'G4 missing',         'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000006', 'group',    'a5121000-0000-0000-0000-000000000001', 'G5 extra',           'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000007', 'group',    'a5121000-0000-0000-0000-000000000001', 'G6 insert mismatch', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000008', 'group',    'a5121000-0000-0000-0000-000000000001', 'G7 commit mismatch', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000009', 'group',    'a5121000-0000-0000-0000-000000000001', 'G8 complete',        'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000010', 'group',    'a5121000-0000-0000-0000-000000000001', 'G9 complete 2',      'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001'),
  ('c5121000-0000-0000-0000-000000000011', 'group',    'a5121000-0000-0000-0000-000000000001', 'G10 cancelled',      'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b5121000-0000-0000-0000-000000000001');

-- Members (Phase A, before the deadline): u1 (creator) and u2 for every group capsule except G3 and G10, which have u1 only.
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id)
select ('c5121000-0000-0000-0000-0000000000' || c.n)::uuid, u.uid, 1, '2030-02-20 00:00:00+00', u.is_creator, 'sandbox', 'b5121000-0000-0000-0000-000000000001'
  from (values ('02'), ('03'), ('04'), ('05'), ('06'), ('07'), ('08'), ('09'), ('10'), ('11')) as c(n)
  cross join (values ('a5121000-0000-0000-0000-000000000001'::uuid, true), ('a5121000-0000-0000-0000-000000000002'::uuid, false)) as u(uid, is_creator)
 where not (c.n in ('04', '11') and not u.is_creator);

-- Verify the fixtures as production states (all group capsules are stored FILLING: no snapshot required), then restore deferral.
set constraints all immediate;
set constraints all deferred;

-- Phase A: before the deadline ---------------------------------------------------------------------------------------------------------------------

-- 1. The insert guard: a personal capsule takes no roster snapshot.
select is(
  pg_temp.tt_err($$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
    values ('c5121000-0000-0000-0000-000000000001', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:roster_group_only',
  'roster: a snapshot for a personal capsule is rejected by the insert guard (roster_group_only)'
);

-- 2. The insert guard: a group capsule that is still FILLING takes no snapshot.
select is(
  pg_temp.tt_err($$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
    values ('c5121000-0000-0000-0000-000000000002', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:roster_not_freezable',
  'roster: a snapshot for a group capsule that is still FILLING is rejected by the insert guard (roster_not_freezable)'
);

-- The sandbox_clone token (owner f...01 of the active sandbox S1) skips guard_roster_insert only; the commit-time check stays on.
call pg_temp.tt_login('f5121000-0000-0000-0000-000000000001');
call pg_temp.tt_enable('sandbox_clone', 'b5121000-0000-0000-0000-000000000001');

-- 3. Commit level: a personal capsule with a snapshot row cannot commit.
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000001', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'P0001:TT_FORBIDDEN:roster_group_only',
  'roster commit check: a personal capsule with a snapshot row is rejected (roster_group_only)'
);

-- 4. Commit level: a group capsule stored FILLING with a snapshot row cannot commit.
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000002', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'P0001:TT_FORBIDDEN:roster_snapshot_before_seal',
  'roster commit check: a snapshot on a group capsule stored FILLING is rejected (roster_snapshot_before_seal)'
);

call pg_temp.tt_disable('sandbox_clone', 'b5121000-0000-0000-0000-000000000001');
call pg_temp.tt_logout();

-- Phase B: clock = D (2030-03-01 12:00:00) ----------------------------------------------------------------------------------------------------------

update public.demo_sandboxes set clock_at = '2030-03-01 12:00:00+00' where id = 'b5121000-0000-0000-0000-000000000001';

-- 5. The check is deferred: without "set constraints all immediate" a sealed group capsule with a missing snapshot raises nothing (the probe rolls its rows back).
select is(
  pg_temp.tt_probe(array[
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000005'$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000005', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'NO ERROR',
  'roster commit check: the incomplete set is not checked before COMMIT or SET CONSTRAINTS IMMEDIATE (constraint triggers are deferred)'
);

-- 6. A group capsule stored SEALED without sealed_at: the CHECK of 0002 (23514) answers first at the end of the statement, so roster_sealed_at_missing is unreachable.
select throws_ok(
  $$update public.capsules set status = 'SEALED' where id = 'c5121000-0000-0000-0000-000000000003'$$,
  '23514',
  null::text,
  'roster: a group capsule stored SEALED without sealed_at and opens_at is rejected by the CHECK constraint before the commit check (23514)'
);

-- 7. A personal capsule needs no snapshot: sealing it (no roster rows) commits.
select is(
  pg_temp.tt_commit(array[
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-09-01 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000001'$$
  ]),
  'NO ERROR',
  'roster commit check: a personal capsule stored SEALED with no snapshot row is accepted'
);

-- 8. Fewer than 2 members (the guard accepts the snapshot of the one member; the commit check rejects the state).
select is(
  pg_temp.tt_commit(array[
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000004'$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000004', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'P0001:TT_STATE:group_below_minimum_members',
  'roster commit check: a group capsule stored SEALED with fewer than 2 members is rejected (group_below_minimum_members)'
);

-- 9. Missing snapshot: 2 members, 1 snapshot.
select is(
  pg_temp.tt_commit(array[
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000005'$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000005', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'P0001:TT_FORBIDDEN:roster_snapshot_missing',
  'roster commit check: a member without a snapshot row is rejected (roster_snapshot_missing)'
);

-- 10. Extra snapshot: the clone token lets the snapshot of a non-member (u3) past the insert guard; the commit check rejects it.
call pg_temp.tt_login('f5121000-0000-0000-0000-000000000001');
call pg_temp.tt_enable('sandbox_clone', 'b5121000-0000-0000-0000-000000000001');
select is(
  pg_temp.tt_commit(array[
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000006'$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000006', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001'),
      ('c5121000-0000-0000-0000-000000000006', 'a5121000-0000-0000-0000-000000000002', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001'),
      ('c5121000-0000-0000-0000-000000000006', 'a5121000-0000-0000-0000-000000000003', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'P0001:TT_FORBIDDEN:roster_snapshot_extra',
  'roster commit check: a snapshot row for a user who is not a member is rejected (roster_snapshot_extra)'
);
call pg_temp.tt_disable('sandbox_clone', 'b5121000-0000-0000-0000-000000000001');
call pg_temp.tt_logout();

-- 11. frozen_at mismatch at insert time: sealed_at is already stored, so the insert guard compares frozen_at with it.
select is(
  pg_temp.tt_commit(array[
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000007'$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000007', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:01+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'P0001:TT_FORBIDDEN:roster_frozen_at_mismatch',
  'roster: frozen_at different from the stored sealed_at is rejected at insert time (roster_frozen_at_mismatch)'
);

-- 12. frozen_at mismatch at commit time: the snapshots are written first (sealed_at still null, so the guard cannot compare), then the seal is persisted.
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000008', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 11:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001'),
      ('c5121000-0000-0000-0000-000000000008', 'a5121000-0000-0000-0000-000000000002', '2030-03-01 11:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$,
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000008'$$
  ]),
  'P0001:TT_FORBIDDEN:roster_frozen_at_mismatch',
  'roster commit check: snapshots written before the seal with a frozen_at different from sealed_at are rejected at commit (roster_frozen_at_mismatch)'
);

-- 13. Complete set, seal first then snapshots.
select is(
  pg_temp.tt_commit(array[
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000009'$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000009', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001'),
      ('c5121000-0000-0000-0000-000000000009', 'a5121000-0000-0000-0000-000000000002', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'NO ERROR',
  'roster commit check: a complete snapshot set (one per member, frozen_at = sealed_at) is accepted, seal then snapshots'
);

-- 14. Complete set, snapshots first (sealed_at still null: derived SEALED at the deadline) then the seal.
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000010', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001'),
      ('c5121000-0000-0000-0000-000000000010', 'a5121000-0000-0000-0000-000000000002', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$,
    $$update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-03-31 12:00:00+00' where id = 'c5121000-0000-0000-0000-000000000010'$$
  ]),
  'NO ERROR',
  'roster commit check: a complete snapshot set is accepted when the snapshots are written before the seal'
);

-- 15. A duplicate snapshot is impossible: primary key (capsule_id, user_id) on the sealed capsule G8 that already has u1.
select throws_ok(
  $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
    values ('c5121000-0000-0000-0000-000000000009', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$,
  '23505',
  null::text,
  'roster: a second snapshot row for the same capsule and user is rejected by the primary key (23505)'
);

-- 16. The roster is frozen: a member cannot be inserted into the sealed capsule G8 (Req 5.20, 6.15).
select is(
  pg_temp.tt_err($$insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id)
    values ('c5121000-0000-0000-0000-000000000009', 'a5121000-0000-0000-0000-000000000003', 1, '2030-03-01 12:00:00+00', false, 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$),
  'P0001:TT_CAPSULE_SEALED:',
  'roster: INSERT of a member into a sealed group capsule is rejected by the sealed guard'
);

-- 17. A member cannot be deleted from the sealed capsule G8.
select is(
  pg_temp.tt_err($$delete from public.capsule_members where capsule_id = 'c5121000-0000-0000-0000-000000000009' and user_id = 'a5121000-0000-0000-0000-000000000002'$$),
  'P0001:TT_CAPSULE_SEALED:',
  'roster: DELETE of a member of a sealed group capsule is rejected by the sealed guard'
);

-- 18. The members trigger re-runs the check: the clone token lets a member (u3) past the sealed guard, and the commit check then finds a member without a snapshot.
call pg_temp.tt_login('f5121000-0000-0000-0000-000000000001');
call pg_temp.tt_enable('sandbox_clone', 'b5121000-0000-0000-0000-000000000001');
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000009', 'a5121000-0000-0000-0000-000000000003', 1, '2030-03-01 12:00:00+00', false, 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$
  ]),
  'P0001:TT_FORBIDDEN:roster_snapshot_missing',
  'roster commit check: a member added to a sealed capsule under the clone token has no snapshot and the state is rejected (roster_snapshot_missing)'
);
call pg_temp.tt_disable('sandbox_clone', 'b5121000-0000-0000-0000-000000000001');
call pg_temp.tt_logout();

-- 19. A CANCELLED group capsule (1 member at the deadline) needs no snapshot.
select is(
  pg_temp.tt_commit(array[
    $$update public.capsules set status = 'CANCELLED' where id = 'c5121000-0000-0000-0000-000000000011'$$
  ]),
  'NO ERROR',
  'roster commit check: a group capsule stored CANCELLED with no snapshot row is accepted'
);

-- 20. ... and takes none afterwards: the insert guard rejects a snapshot for a CANCELLED capsule.
select is(
  pg_temp.tt_err($$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
    values ('c5121000-0000-0000-0000-000000000011', 'a5121000-0000-0000-0000-000000000001', '2030-03-01 12:00:00+00', 'sandbox', 'b5121000-0000-0000-0000-000000000001')$$),
  'P0001:TT_FORBIDDEN:roster_not_freezable',
  'roster: a snapshot for a group capsule stored CANCELLED is rejected by the insert guard (roster_not_freezable)'
);

-- Showcase and template group capsules are NOT skipped by the check (demo_seed window, migration role only) ------------------------------------------

call pg_temp.tt_enable('demo_seed');

-- 21. Showcase group capsule stored OPENED with 2 members and no snapshot.
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id, snapshot_label)
      values ('c5121000-0000-0000-0000-000000000021', 'group', 'a5121000-0000-0000-0000-000000000001', 'showcase group opened', 'OPENED', 'GROUP_PRIVATE', 'P7D', 'P30D',
              '2019-12-25 00:00:00+00', '2020-01-01 00:00:00+00', '2020-01-31 00:00:00+00', 1, 'showcase', null, 'fixed snapshot')$$,
    $$insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000021', 'a5121000-0000-0000-0000-000000000001', 1, '2019-12-20 00:00:00+00', true,  'showcase', null),
      ('c5121000-0000-0000-0000-000000000021', 'a5121000-0000-0000-0000-000000000002', 1, '2019-12-21 00:00:00+00', false, 'showcase', null)$$
  ]),
  'P0001:TT_FORBIDDEN:roster_snapshot_missing',
  'roster commit check: a showcase group capsule stored OPENED without snapshots is rejected (no skip for showcase)'
);

-- 22. The same showcase capsule with a complete set (frozen_at = sealed_at).
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id, snapshot_label)
      values ('c5121000-0000-0000-0000-000000000021', 'group', 'a5121000-0000-0000-0000-000000000001', 'showcase group opened', 'OPENED', 'GROUP_PRIVATE', 'P7D', 'P30D',
              '2019-12-25 00:00:00+00', '2020-01-01 00:00:00+00', '2020-01-31 00:00:00+00', 1, 'showcase', null, 'fixed snapshot')$$,
    $$insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000021', 'a5121000-0000-0000-0000-000000000001', 1, '2019-12-20 00:00:00+00', true,  'showcase', null),
      ('c5121000-0000-0000-0000-000000000021', 'a5121000-0000-0000-0000-000000000002', 1, '2019-12-21 00:00:00+00', false, 'showcase', null)$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000021', 'a5121000-0000-0000-0000-000000000001', '2020-01-01 00:00:00+00', 'showcase', null),
      ('c5121000-0000-0000-0000-000000000021', 'a5121000-0000-0000-0000-000000000002', '2020-01-01 00:00:00+00', 'showcase', null)$$
  ]),
  'NO ERROR',
  'roster commit check: a showcase group capsule stored OPENED with a complete snapshot set is accepted'
);

-- 23. Template group capsule stored SEALED with 2 members and only one snapshot.
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000022', 'group', 'a5121000-0000-0000-0000-000000000001', 'template group sealed', 'SEALED', 'GROUP_PRIVATE', 'P7D', 'P30D',
              '2019-12-25 00:00:00+00', '2020-01-01 00:00:00+00', '2020-01-31 00:00:00+00', 1, 'template', null)$$,
    $$insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000022', 'a5121000-0000-0000-0000-000000000001', 1, '2019-12-20 00:00:00+00', true,  'template', null),
      ('c5121000-0000-0000-0000-000000000022', 'a5121000-0000-0000-0000-000000000002', 1, '2019-12-21 00:00:00+00', false, 'template', null)$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000022', 'a5121000-0000-0000-0000-000000000001', '2020-01-01 00:00:00+00', 'template', null)$$
  ]),
  'P0001:TT_FORBIDDEN:roster_snapshot_missing',
  'roster commit check: a template group capsule stored SEALED with an incomplete snapshot set is rejected (no skip for template)'
);

-- 24. The same template capsule with a complete set.
select is(
  pg_temp.tt_commit(array[
    $$insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id)
      values ('c5121000-0000-0000-0000-000000000022', 'group', 'a5121000-0000-0000-0000-000000000001', 'template group sealed', 'SEALED', 'GROUP_PRIVATE', 'P7D', 'P30D',
              '2019-12-25 00:00:00+00', '2020-01-01 00:00:00+00', '2020-01-31 00:00:00+00', 1, 'template', null)$$,
    $$insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000022', 'a5121000-0000-0000-0000-000000000001', 1, '2019-12-20 00:00:00+00', true,  'template', null),
      ('c5121000-0000-0000-0000-000000000022', 'a5121000-0000-0000-0000-000000000002', 1, '2019-12-21 00:00:00+00', false, 'template', null)$$,
    $$insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id) values
      ('c5121000-0000-0000-0000-000000000022', 'a5121000-0000-0000-0000-000000000001', '2020-01-01 00:00:00+00', 'template', null),
      ('c5121000-0000-0000-0000-000000000022', 'a5121000-0000-0000-0000-000000000002', '2020-01-01 00:00:00+00', 'template', null)$$
  ]),
  'NO ERROR',
  'roster commit check: a template group capsule stored SEALED with a complete snapshot set is accepted'
);

call pg_temp.tt_disable('demo_seed');

select * from finish();
rollback;
