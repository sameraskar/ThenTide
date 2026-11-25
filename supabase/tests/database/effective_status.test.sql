-- pgTAP tests: Effective_Status derivation and opening-horizon date arithmetic.
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no database test environment, task 5.3 DEFERRED). Never run against the dev or production project.
--
-- Aligned with migrations: 0005 24312d589869adfc0b8bfc4db4a272d382c90ec0820da1959cc03c038f138548 / 0006 c338b69233ea3e018e83d1555b361656f8fb1b909ad8542c577bb4f25bfb440b / 0007 c804794f84a48c6feccd2abf7c930ca110693e637e08e378b52ed7a5626281a5
--
-- Purpose: checks the pure and derived functions of migration 0004_helpers_effective_status.sql:
--   app.add_horizon, app.clock_for, app.capsule_state, app.invitation_state, app.eor_state.
-- Requirements: 3.6, 3.13, 5.11, 5.19, 6.10, 7.23, 23.8, 23.31, 23.35, 25.9, 25.10, 25.11, 25.12 (tasks.md 5.8).
--
-- Clock control (read before changing anything):
--   * The functions have no injectable clock. app.capsule_state, app.invitation_state and app.eor_state call app.clock_for(sandbox_id), which is now()
--     for rows that are not in a sandbox and demo_sandboxes.clock_at for rows with demo_scope = 'sandbox'.
--   * Every boundary test (exact deadline, exact opens_at, exact expires_at, one second before) therefore uses SANDBOX rows and moves the Demo_Clock
--     with an UPDATE of demo_sandboxes.clock_at inside the test transaction. These tests do not depend on the real date.
--   * Rows without a sandbox are tested only with deadlines far in the past (2020) or far in the future (2090), so the result is stable for any
--     real date between 2026 and 2089. The exact boundary against the real now() cannot be tested without a clock hook (listed as a gap in tasks.md).
--   * The suite is self-contained: no _helpers.sql, no tests.as(...). Everything runs as the migration role (postgres), which bypasses RLS on the
--     tables seeded here. Seed rows live only inside the transaction and are rolled back. The 0006 triggers (fire for postgres too) are honoured by the seed block (see "SEED ALIGNED").
--   * Personas (kind 'demo_persona') are used for profiles so that no auth.users rows are needed.
--
--
-- SEED ALIGNED WITH 0006 / 0007 (Pass 2, static review only; the former "CONFLICTS WITH 0006" list is resolved below):
--   Assumption (demo_seed token): the suite must run as the migration role. private.enable_exception('demo_seed', null) accepts only session_user in
--   (postgres, supabase_admin), so the showcase and template fixtures are seeded inside a demo_seed window; any other session user stops the seed with TT_FORBIDDEN.
--   1. Showcase and template rows (capsules c...11 and c...12, invitation d...08, early-open request e...04) are inserted inside the demo_seed window
--      (do-blocks call private.enable_exception / private.disable_exception, so no result row is printed). Invitation d...08 is parented on the showcase capsule
--      c...11 (the same-scope trigger would reject a showcase child of the scope-none capsule c...09).
--   2. Capsule c...04 (sandbox S1, persisted SEALED) is inserted FILLING (sealed_at and opens_at null), receives invitation d...03 while the Demo_Clock is
--      still before the deadline, and is then updated to SEALED with sealed_at and opens_at (legal: FILLING to SEALED, opens_at from null, effective status
--      FILLING at that clock).
--   3. Capsules c...07 and c...08 (real clock, stored FILLING, deadline 2020) have contract versions and members. A past-deadline capsule rejects such rows
--      (tt30_*_sealed), and sealing_deadline cannot change once set (TT_DEADLINE_IMMUTABLE), but it CAN be set once when it is null (guard_capsule_lifecycle checks
--      only "old deadline is not null"; 0002 allows a null deadline on a DRAFT capsule). So they are inserted DRAFT with a null deadline, receive their versions
--      and members, and are then updated DRAFT to FILLING with sealing_deadline = 2020-01-01 (legal transition). No trigger is disabled. This ordering is a fixture
--      device: production never sets a past deadline.
--   4. Roster completeness (tt50, deferred constraint triggers): every group capsule of this file is stored FILLING (c...02, 03, 05, 07, 08), c...04 is a personal
--      capsule and c...11 a personal showcase capsule, so no capsule needs a roster snapshot set (no capsule is a group capsule stored SEALED or OPENED).
--      The seed ends with "set constraints all immediate" so that every queued tt50 check runs now: the fixtures are verified as valid production states, and a
--      failure here is a seed defect, not a result. The setting stays immediate for the rest of the transaction; the remaining statements touch no tt50 table.
--   DELIBERATE SHORTCUTS: none. No trigger is disabled, no setting is used as a bypass, the only token is demo_seed (as designed for seed migrations).
--   Other fixtures are unaffected: profiles, demo_templates, demo_sandboxes, the sandbox capsules and their children before the deadline (clock 2030-03-01
--   05:59:59 < deadline), invitations d...01, 02, 04 to 07, requests e...01 to e...03 and e...05, the clock UPDATEs (no trigger on demo_sandboxes) and the final
--   CHECK-violation assertion (the lifecycle trigger accepts that row and the CHECK fires).

begin;
select plan(68);

-- Seed ---------------------------------------------------------------------------------------------------------------------------------------

insert into public.profiles (id, kind, handle, display_name) values
  ('a0000000-0000-0000-0000-000000000001', 'demo_persona', 'tt58_a', 'A'),
  ('a0000000-0000-0000-0000-000000000002', 'demo_persona', 'tt58_b', 'B'),
  ('a0000000-0000-0000-0000-000000000003', 'demo_persona', 'tt58_c', 'C'),
  ('a0000000-0000-0000-0000-000000000004', 'demo_persona', 'tt58_d', 'D'),
  ('a0000000-0000-0000-0000-000000000005', 'demo_persona', 'tt58_e', 'E');

insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('tt58', '2030-01-01 00:00:00+00', true, 'a0000000-0000-0000-0000-000000000001');

-- S1: clock moved during the test. S2: fixed clock in 2090.
insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at) values
  ('b0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', 'tt58', '2030-03-01 05:59:59+00', '2030-02-28 12:00:00+00', '2030-03-01 12:00:00+00'),
  ('b0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000002', 'tt58', '2090-01-01 12:00:00+00', '2090-01-01 00:00:00+00', '2090-01-02 00:00:00+00');

-- Capsules. D = 2030-03-01 12:00:00+00 is the sealing deadline of the sandbox capsules.
-- c...04 starts FILLING (made SEALED below, after its invitation). c...07 and c...08 start DRAFT without a deadline (see header, point 3).
-- c...11 and c...12 (showcase and template) are inserted in the demo_seed window below.
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id, snapshot_label) values
  -- sandbox S1
  ('c0000000-0000-0000-0000-000000000001', 'personal', 'a0000000-0000-0000-0000-000000000001', 'sandbox personal P6M',  'FILLING', 'PRIVATE',       'P7D', 'P6M',  '2030-03-01 12:00:00+00', null, null, null, 'sandbox', 'b0000000-0000-0000-0000-000000000001', null),
  ('c0000000-0000-0000-0000-000000000002', 'group',    'a0000000-0000-0000-0000-000000000001', 'sandbox group 2 members', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b0000000-0000-0000-0000-000000000001', null),
  ('c0000000-0000-0000-0000-000000000003', 'group',    'a0000000-0000-0000-0000-000000000001', 'sandbox group 1 member',  'FILLING', 'GROUP_PRIVATE', 'P7D', 'P6M',  '2030-03-01 12:00:00+00', null, null, 1,    'sandbox', 'b0000000-0000-0000-0000-000000000001', null),
  ('c0000000-0000-0000-0000-000000000004', 'personal', 'a0000000-0000-0000-0000-000000000001', 'sandbox persisted SEALED', 'FILLING', 'PRIVATE',     'P7D', 'P6M',  '2030-03-01 12:00:00+00', null, null, null, 'sandbox', 'b0000000-0000-0000-0000-000000000001', null),
  ('c0000000-0000-0000-0000-000000000005', 'group',    'a0000000-0000-0000-0000-000000000001', 'sandbox group far deadline', 'FILLING', 'GROUP_PRIVATE', 'P30D', 'P30D', '2030-06-01 12:00:00+00', null, null, 1,   'sandbox', 'b0000000-0000-0000-0000-000000000001', null),
  -- real clock, far past (2020): c...06 has no children; c...07 and c...08 are DRAFT without a deadline for now
  ('c0000000-0000-0000-0000-000000000006', 'personal', 'a0000000-0000-0000-0000-000000000001', 'real personal past',  'FILLING', 'PRIVATE',       'P7D', 'P30D', '2020-01-01 00:00:00+00', null, null, null, 'none', null, null),
  ('c0000000-0000-0000-0000-000000000007', 'group',    'a0000000-0000-0000-0000-000000000001', 'real group 1 member past', 'DRAFT', 'GROUP_PRIVATE', 'P7D', 'P30D', null, null, null, 1,   'none', null, null),
  ('c0000000-0000-0000-0000-000000000008', 'group',    'a0000000-0000-0000-0000-000000000001', 'real group 2 members past', 'DRAFT', 'GROUP_PRIVATE', 'P7D', 'P30D', null, null, null, 1, 'none', null, null),
  -- real clock, far future (2090)
  ('c0000000-0000-0000-0000-000000000009', 'personal', 'a0000000-0000-0000-0000-000000000001', 'real personal future', 'FILLING', 'PRIVATE',       'P7D', 'P30D', '2090-01-01 00:00:00+00', null, null, null, 'none', null, null),
  -- sandbox S2 with the same deadline as capsule 09
  ('c0000000-0000-0000-0000-000000000010', 'personal', 'a0000000-0000-0000-0000-000000000001', 'sandbox future deadline', 'FILLING', 'PRIVATE',    'P7D', 'P30D', '2090-01-01 00:00:00+00', null, null, null, 'sandbox', 'b0000000-0000-0000-0000-000000000002', null);

-- In-force contract versions. Capsule 02 deliberately differs from capsules.opening_horizon (P30D) to prove that the version row (P1Y) is used.
-- c...07 and c...08 are still DRAFT here, so their versions pass the sealed barrier.
-- FIXTURE CORRECTION (2026-11-23 remote run): the literal canonical_text 'x' / canonical_sha256 '\x00' predate 0008 (tt10_contract_canonical_guard), which
-- rejects any row whose text differs from app.contract_canonical_text(terms). The rows are now built from their own terms with that function and
-- extensions.digest(text, 'sha256'); the guard still validates every row. Terms, ids and scopes are unchanged.
insert into public.capsule_contract_versions (capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, demo_scope, sandbox_id)
  select v.capsule_id::uuid, v.version_no, t.txt, extensions.digest(t.txt, 'sha256'), v.fw::app.filling_window, v.sd::timestamptz, v.oh::app.opening_horizon, v.vis::app.visibility,
         v.types::app.contribution_type[], v.proposed_by::uuid, v.demo_scope::app.demo_scope, v.sandbox_id::uuid
  from (values
  ('c0000000-0000-0000-0000-000000000002', 1, 'P7D',  '2030-03-01 12:00:00+00', 'P1Y',  'GROUP_PRIVATE', '{text}', 'a0000000-0000-0000-0000-000000000001', 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-000000000003', 1, 'P7D',  '2030-03-01 12:00:00+00', 'P6M',  'GROUP_PRIVATE', '{text}', 'a0000000-0000-0000-0000-000000000001', 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-000000000005', 1, 'P30D', '2030-06-01 12:00:00+00', 'P30D', 'GROUP_PRIVATE', '{text}', 'a0000000-0000-0000-0000-000000000001', 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-000000000007', 1, 'P7D',  '2020-01-01 00:00:00+00', 'P30D', 'GROUP_PRIVATE', '{text}', 'a0000000-0000-0000-0000-000000000001', 'none', null),
  ('c0000000-0000-0000-0000-000000000008', 1, 'P7D',  '2020-01-01 00:00:00+00', 'P30D', 'GROUP_PRIVATE', '{text}', 'a0000000-0000-0000-0000-000000000001', 'none', null)
  ) v(capsule_id, version_no, fw, sd, oh, vis, types, proposed_by, demo_scope, sandbox_id)
  cross join lateral (select app.contract_canonical_text(v.version_no, v.fw::app.filling_window, v.sd::timestamptz, v.oh::app.opening_horizon, v.vis::app.visibility, v.types::app.contribution_type[], null) as txt) t;

-- Members: capsule 02 has 2, 03 has 1, 07 has 1, 08 has 2.
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
  ('c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 1, '2030-02-20 00:00:00+00', true,  'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 1, '2030-02-21 00:00:00+00', false, 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 1, '2030-02-20 00:00:00+00', true,  'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000001', 1, '2019-12-20 00:00:00+00', true,  'none', null),
  ('c0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000001', 1, '2019-12-20 00:00:00+00', true,  'none', null),
  ('c0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000002', 1, '2019-12-21 00:00:00+00', false, 'none', null);

-- Invitations (invitee, capsule pairs are distinct because of the partial unique index on open invitations). d...08 (showcase) is inserted in the demo_seed window.
insert into public.invitations (id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope, sandbox_id) values
  -- iA: expires exactly at the deadline of capsule 02
  ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'INVITED',  '2030-02-20 00:00:00+00', '2030-03-01 12:00:00+00', 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  -- iB: ACCEPTED, must never be changed
  ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'ACCEPTED', '2030-02-20 00:00:00+00', '2030-03-01 12:00:00+00', 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  -- iC: not yet at expires_at, but its capsule 04 becomes persisted SEALED (not effectively FILLING); inserted while c...04 is still FILLING
  ('d0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'INVITED',  '2030-02-20 00:00:00+00', '2030-03-05 00:00:00+00', 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  -- iD: pure expiry boundary at 06:00:00 on a capsule that stays FILLING (capsule 05)
  ('d0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'INVITED',  '2030-02-20 00:00:00+00', '2030-03-01 06:00:00+00', 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  -- iE: positive control, capsule 05 stays FILLING and expires_at is later
  ('d0000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'INVITED',  '2030-02-20 00:00:00+00', '2030-03-05 00:00:00+00', 'sandbox', 'b0000000-0000-0000-0000-000000000001'),
  -- real-clock rows on capsule 09 (FILLING until 2090)
  ('d0000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'INVITED',  '2020-01-01 00:00:00+00', '2020-01-10 00:00:00+00', 'none', null),
  ('d0000000-0000-0000-0000-000000000007', 'c0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'INVITED',  '2090-01-01 00:00:00+00', '2090-01-10 00:00:00+00', 'none', null);

-- Early-open requests (e...04, the showcase request, is inserted in the demo_seed window).
insert into public.early_open_requests (id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, demo_scope, sandbox_id, snapshot_label) values
  -- eA: PENDING, expires 2030-03-01 06:00:00
  ('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '2030-03-01 06:00:00+00', 'PENDING',  '2030-03-01 00:00:00+00', '2030-03-01 06:00:00+00', 'sandbox', 'b0000000-0000-0000-0000-000000000001', null),
  -- eB: APPROVED, same expiry, never changed
  ('e0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', '2030-03-01 06:00:00+00', 'APPROVED', '2030-03-01 00:00:00+00', '2030-03-01 06:00:00+00', 'sandbox', 'b0000000-0000-0000-0000-000000000001', null),
  -- real-clock and future rows
  ('e0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', '2020-01-20 00:00:00+00', 'PENDING',  '2020-01-01 00:00:00+00', '2020-01-08 00:00:00+00', 'none', null, null),
  ('e0000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', '2090-01-20 00:00:00+00', 'PENDING',  '2090-01-01 00:00:00+00', '2090-01-08 00:00:00+00', 'none', null, null);

-- demo_seed window: showcase and template rows (migration role only, see header). The token is removed right after the inserts.
do $$ begin perform private.enable_exception('demo_seed', null); end $$;
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, in_force_version, demo_scope, sandbox_id, snapshot_label) values
  ('c0000000-0000-0000-0000-000000000011', 'personal', 'a0000000-0000-0000-0000-000000000001', 'showcase sealed', 'SEALED', 'PRIVATE', 'P7D', 'P6M', '2020-01-01 00:00:00+00', '2020-01-01 00:00:00+00', '2020-06-01 00:00:00+00', null, 'showcase', null, 'fixed snapshot'),
  ('c0000000-0000-0000-0000-000000000012', 'personal', 'a0000000-0000-0000-0000-000000000001', 'template filling', 'FILLING', 'PRIVATE', 'P7D', 'P6M', '2020-01-01 00:00:00+00', null, null, null, 'template', null, null);
insert into public.invitations (id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope, sandbox_id) values
  ('d0000000-0000-0000-0000-000000000008', 'c0000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'INVITED',  '2020-01-01 00:00:00+00', '2020-01-10 00:00:00+00', 'showcase', null);
insert into public.early_open_requests (id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, demo_scope, sandbox_id, snapshot_label) values
  ('e0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000001', '2020-01-20 00:00:00+00', 'PENDING',  '2020-01-01 00:00:00+00', '2020-01-08 00:00:00+00', 'showcase', null, 'fixed snapshot');
do $$ begin perform private.disable_exception('demo_seed', null); end $$;

-- Persist the seal of c...04 (legal: FILLING to SEALED, opens_at from null, effective status FILLING at the seed clock 05:59:59).
update public.capsules set status = 'SEALED', sealed_at = '2030-03-01 12:00:00+00', opens_at = '2030-09-01 12:00:00+00'
 where id = 'c0000000-0000-0000-0000-000000000004';

-- c...07 and c...08: DRAFT to FILLING with the 2020 deadline set once (old deadline null, so TT_DEADLINE_IMMUTABLE does not apply).
update public.capsules set status = 'FILLING', sealing_deadline = '2020-01-01 00:00:00+00'
 where id in ('c0000000-0000-0000-0000-000000000007', 'c0000000-0000-0000-0000-000000000008');

-- Verify the fixtures as production states: run every queued roster-completeness check now (see header, point 4).
set constraints all immediate;

-- A. app.add_horizon: pure date arithmetic (Req 25.9 to 25.12) -------------------------------------------------------------------------------

-- 1. 31 Jan + P6M lands on 31 Jul (July has 31 days).
select is(app.add_horizon('2025-01-31 00:00:00+00', 'P6M'), '2025-07-31 00:00:00+00'::timestamptz, 'add_horizon: 31 Jan 2025 + P6M = 31 Jul 2025');
-- 2. 31 Aug + P6M clamps to 28 Feb (non-leap target) and keeps the UTC time of day.
select is(app.add_horizon('2025-08-31 12:34:56+00', 'P6M'), '2026-02-28 12:34:56+00'::timestamptz, 'add_horizon: 31 Aug 2025 12:34:56 + P6M = 28 Feb 2026 12:34:56 (clamped, time kept)');
-- 3. 31 Aug + P6M clamps to 29 Feb when the target year is a leap year.
select is(app.add_horizon('2027-08-31 00:00:00+00', 'P6M'), '2028-02-29 00:00:00+00'::timestamptz, 'add_horizon: 31 Aug 2027 + P6M = 29 Feb 2028 (leap year)');
-- 4. 29 Feb + P1Y clamps to 28 Feb.
select is(app.add_horizon('2024-02-29 00:00:00+00', 'P1Y'), '2025-02-28 00:00:00+00'::timestamptz, 'add_horizon: 29 Feb 2024 + P1Y = 28 Feb 2025');
-- 5. 29 Feb + P3Y clamps to 28 Feb (2027 is not a leap year).
select is(app.add_horizon('2024-02-29 00:00:00+00', 'P3Y'), '2027-02-28 00:00:00+00'::timestamptz, 'add_horizon: 29 Feb 2024 + P3Y = 28 Feb 2027');
-- 6. 29 Feb + P5Y clamps to 28 Feb (2029 is not a leap year).
select is(app.add_horizon('2024-02-29 00:00:00+00', 'P5Y'), '2029-02-28 00:00:00+00'::timestamptz, 'add_horizon: 29 Feb 2024 + P5Y = 28 Feb 2029');
-- 7. 31 Aug + P1Y keeps the day (31 Aug exists in the target month).
select is(app.add_horizon('2025-08-31 00:00:00+00', 'P1Y'), '2026-08-31 00:00:00+00'::timestamptz, 'add_horizon: 31 Aug 2025 + P1Y = 31 Aug 2026');
-- 8. 28 Feb + P1Y into a leap year stays on 28 Feb (no jump to 29 Feb).
select is(app.add_horizon('2023-02-28 00:00:00+00', 'P1Y'), '2024-02-28 00:00:00+00'::timestamptz, 'add_horizon: 28 Feb 2023 + P1Y = 28 Feb 2024');
-- 9. P3Y keeps day and month when they exist.
select is(app.add_horizon('2025-08-31 00:00:00+00', 'P3Y'), '2028-08-31 00:00:00+00'::timestamptz, 'add_horizon: 31 Aug 2025 + P3Y = 31 Aug 2028');
-- 10. P5Y keeps day and month when they exist.
select is(app.add_horizon('2025-03-15 08:00:00+00', 'P5Y'), '2030-03-15 08:00:00+00'::timestamptz, 'add_horizon: 15 Mar 2025 + P5Y = 15 Mar 2030');
-- 11. P30D is exactly 720 hours.
select is(app.add_horizon('2025-01-31 12:00:00+00', 'P30D'), '2025-01-31 12:00:00+00'::timestamptz + interval '720 hours', 'add_horizon: P30D equals 720 hours');
-- 12. P30D from 31 Jan 2025 (non-leap February) is 2 Mar, not 28 Feb or 3 Mar.
select is(app.add_horizon('2025-01-31 12:00:00+00', 'P30D'), '2025-03-02 12:00:00+00'::timestamptz, 'add_horizon: 31 Jan 2025 + P30D = 2 Mar 2025');
-- 13. P30D from 31 Jan 2024 (leap February) is 1 Mar.
select is(app.add_horizon('2024-01-31 12:00:00+00', 'P30D'), '2024-03-01 12:00:00+00'::timestamptz, 'add_horizon: 31 Jan 2024 + P30D = 1 Mar 2024');

-- 14. P30D is independent of the session time zone and of a DST change (US DST starts 9 Mar 2025).
set local time zone 'America/New_York';
select is(app.add_horizon('2025-03-01 12:00:00+00', 'P30D'), '2025-03-31 12:00:00+00'::timestamptz, 'add_horizon: P30D is 720 absolute hours under America/New_York across a DST change');
-- 15. P6M uses UTC calendar arithmetic under a non-UTC session time zone.
select is(app.add_horizon('2025-01-15 12:00:00+00', 'P6M'), '2025-07-15 12:00:00+00'::timestamptz, 'add_horizon: P6M keeps the UTC time of day under America/New_York across a DST change');
reset time zone;

-- B. Sandbox clock: boundaries (the Demo_Clock is moved with UPDATE) -----------------------------------------------------------------------------

-- Stage 0: clock = 2030-03-01 05:59:59, one second before iD and eA expire.
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000004'), 'INVITED', 'invitation_state: INVITED one second before expires_at');
select is((select app.eor_state(r)::text from public.early_open_requests r where r.id = 'e0000000-0000-0000-0000-000000000001'), 'PENDING', 'eor_state: PENDING one second before expires_at');

-- Stage 1: clock = 2030-03-01 06:00:00 (exactly expires_at).
update public.demo_sandboxes set clock_at = '2030-03-01 06:00:00+00' where id = 'b0000000-0000-0000-0000-000000000001';
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000004'), 'EXPIRED', 'invitation_state: INVITED becomes EXPIRED exactly at expires_at (Req 6.10)');
select is((select app.eor_state(r)::text from public.early_open_requests r where r.id = 'e0000000-0000-0000-0000-000000000001'), 'EXPIRED', 'eor_state: PENDING becomes EXPIRED exactly at expires_at (Req 7.23)');
select is((select app.eor_state(r)::text from public.early_open_requests r where r.id = 'e0000000-0000-0000-0000-000000000002'), 'APPROVED', 'eor_state: APPROVED request past expires_at is unchanged');

-- Stage 2: clock = D - 1 second.
update public.demo_sandboxes set clock_at = '2030-03-01 11:59:59+00' where id = 'b0000000-0000-0000-0000-000000000001';
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000001'), 'FILLING', 'capsule_state: personal capsule is FILLING one second before the deadline');
select is((select (app.capsule_state(c)).sealed_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000001'), null::timestamptz, 'capsule_state: sealed_at is null before the deadline');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000003'), 'FILLING', 'capsule_state: group with 1 member is still FILLING before the deadline');
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000001'), 'INVITED', 'invitation_state: INVITED one second before the deadline on a FILLING capsule');

-- Stage 3: clock = D (exactly the sealing deadline).
update public.demo_sandboxes set clock_at = '2030-03-01 12:00:00+00' where id = 'b0000000-0000-0000-0000-000000000001';
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000001'), 'SEALED', 'capsule_state: personal capsule is SEALED at the deadline (Req 3.6)');
select is((select (app.capsule_state(c)).sealed_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000001'), '2030-03-01 12:00:00+00'::timestamptz, 'capsule_state: personal sealed_at equals the deadline');
select is((select (app.capsule_state(c)).opens_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000001'), '2030-09-01 12:00:00+00'::timestamptz, 'capsule_state: personal opens_at = deadline + P6M');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000002'), 'SEALED', 'capsule_state: group with 2 members is SEALED at the deadline (Req 5.11)');
select is((select (app.capsule_state(c)).sealed_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000002'), '2030-03-01 12:00:00+00'::timestamptz, 'capsule_state: group sealed_at equals the deadline');
select is((select (app.capsule_state(c)).opens_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000002'), '2031-03-01 12:00:00+00'::timestamptz, 'capsule_state: group opens_at uses the in-force version horizon (P1Y, not the capsule column P30D)');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000003'), 'CANCELLED', 'capsule_state: group with fewer than 2 members is CANCELLED at the deadline (Req 5.19)');
select is((select (app.capsule_state(c)).sealed_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000003'), null::timestamptz, 'capsule_state: CANCELLED group has no sealed_at');
select is((select (app.capsule_state(c)).opens_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000003'), null::timestamptz, 'capsule_state: CANCELLED group has no opens_at');
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000001'), 'EXPIRED', 'invitation_state: INVITED is EXPIRED at the sealing deadline');
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000002'), 'ACCEPTED', 'invitation_state: ACCEPTED invitation is unchanged');
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000003'), 'EXPIRED', 'invitation_state: INVITED is EXPIRED when its capsule is not effectively FILLING, before expires_at (Req 6.14)');
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000005'), 'INVITED', 'invitation_state: INVITED stays INVITED before expires_at on a FILLING capsule');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000004'), 'SEALED', 'capsule_state: persisted SEALED stays SEALED before opens_at');
select is((select (app.capsule_state(c)).clock from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000001'), '2030-03-01 12:00:00+00'::timestamptz, 'capsule_state: a sandbox row reports the Demo_Clock as its clock');
select is(app.clock_for('b0000000-0000-0000-0000-000000000001'), '2030-03-01 12:00:00+00'::timestamptz, 'clock_for: returns demo_sandboxes.clock_at for a sandbox id');

-- Stage 5: clock = opens_at - 1 second (2030-09-01 11:59:59).
update public.demo_sandboxes set clock_at = '2030-09-01 11:59:59+00' where id = 'b0000000-0000-0000-0000-000000000001';
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000001'), 'SEALED', 'capsule_state: derived SEALED one second before opens_at');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000004'), 'SEALED', 'capsule_state: persisted SEALED one second before opens_at');

-- Stage 6: clock = opens_at (2030-09-01 12:00:00).
update public.demo_sandboxes set clock_at = '2030-09-01 12:00:00+00' where id = 'b0000000-0000-0000-0000-000000000001';
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000001'), 'OPENED', 'capsule_state: derived status is OPENED exactly at opens_at');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000004'), 'OPENED', 'capsule_state: persisted SEALED becomes OPENED exactly at opens_at (Req 3.13)');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000002'), 'SEALED', 'capsule_state: group with a later opens_at is still SEALED');

-- C. Real clock (rows without a sandbox) and Demo_Clock isolation ---------------------------------------------------------------------------------

-- Deadline in 2020: sealed at the deadline, opens_at = deadline + 720 h, already past.
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000006'), 'OPENED', 'capsule_state: real-clock personal capsule with a 2020 deadline and P30D is OPENED');
select is((select (app.capsule_state(c)).sealed_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000006'), '2020-01-01 00:00:00+00'::timestamptz, 'capsule_state: real-clock sealed_at equals the deadline');
select is((select (app.capsule_state(c)).opens_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000006'), '2020-01-31 00:00:00+00'::timestamptz, 'capsule_state: real-clock opens_at = deadline + 30 days');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000007'), 'CANCELLED', 'capsule_state: real-clock group with 1 member past its deadline is CANCELLED');
select is((select (app.capsule_state(c)).sealed_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000008'), '2020-01-01 00:00:00+00'::timestamptz, 'capsule_state: real-clock group with 2 members has sealed_at equal to the deadline');

-- Deadline in 2090: still FILLING on the real clock.
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000009'), 'FILLING', 'capsule_state: real-clock capsule with a 2090 deadline is FILLING');
select is((select (app.capsule_state(c)).sealed_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000009'), null::timestamptz, 'capsule_state: FILLING real-clock capsule has no sealed_at');
select is((select (app.capsule_state(c)).clock from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000009'), now(), 'capsule_state: a row without a sandbox uses now() as its clock');
select is(app.clock_for(null), now(), 'clock_for: null sandbox id returns now()');
select is(app.clock_for('b0000000-0000-0000-0000-0000000000ff'), null::timestamptz, 'clock_for: unknown sandbox id returns null');

-- Sandbox S2 (clock 2090-01-01 12:00) with the same deadline as capsule 09: only the sandbox row is sealed.
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000010'), 'SEALED', 'capsule_state: sandbox row is SEALED by its Demo_Clock while the same deadline is FILLING on the real clock');
select is((select (app.capsule_state(c)).sealed_at from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000010'), '2090-01-01 00:00:00+00'::timestamptz, 'capsule_state: sandbox sealed_at equals the deadline');
select is((select (app.capsule_state(c)).clock from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000010'), '2090-01-01 12:00:00+00'::timestamptz, 'capsule_state: sandbox S2 reports its own Demo_Clock');

-- Showcase and template rows: persisted values, no clock evaluated.
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000011'), 'SEALED', 'capsule_state: showcase row keeps its persisted SEALED status although opens_at is in the past');
select is((select (app.capsule_state(c)).clock from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000011'), null::timestamptz, 'capsule_state: showcase row has a null clock');
select is((select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c0000000-0000-0000-0000-000000000012'), 'FILLING', 'capsule_state: template row keeps its persisted FILLING status although the deadline is in the past');

-- Invitations on the real clock and for showcase rows.
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000006'), 'EXPIRED', 'invitation_state: real-clock INVITED with a 2020 expires_at is EXPIRED');
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000007'), 'INVITED', 'invitation_state: real-clock INVITED with a 2090 expires_at on a FILLING capsule is INVITED');
select is((select app.invitation_state(i)::text from public.invitations i where i.id = 'd0000000-0000-0000-0000-000000000008'), 'INVITED', 'invitation_state: showcase invitation keeps its persisted INVITED status');

-- Early-open requests on the real clock and for showcase rows.
select is((select app.eor_state(r)::text from public.early_open_requests r where r.id = 'e0000000-0000-0000-0000-000000000003'), 'EXPIRED', 'eor_state: real-clock PENDING with a 2020 expires_at is EXPIRED');
select is((select app.eor_state(r)::text from public.early_open_requests r where r.id = 'e0000000-0000-0000-0000-000000000004'), 'PENDING', 'eor_state: showcase request keeps its persisted PENDING status');
select is((select app.eor_state(r)::text from public.early_open_requests r where r.id = 'e0000000-0000-0000-0000-000000000005'), 'PENDING', 'eor_state: real-clock PENDING with a 2090 expires_at is PENDING');

-- A row that is not in a sandbox cannot carry a sandbox_id, so it can never reach a Demo_Clock.
select throws_ok(
  $$insert into public.capsules (kind, owner_id, title, visibility, filling_window, opening_horizon, demo_scope, sandbox_id)
    values ('personal', 'a0000000-0000-0000-0000-000000000001', 'x', 'PRIVATE', 'P7D', 'P30D', 'none', 'b0000000-0000-0000-0000-000000000001')$$,
  '23514', null::text,
  'capsules: demo_scope none with a sandbox_id is rejected (check_violation), so only sandbox rows can use a Demo_Clock'
);

select * from finish();
rollback;
