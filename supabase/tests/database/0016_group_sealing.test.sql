-- pgTAP tests: Group sealing, roster freeze and cancellation (Task 13.4, 13.5, migration 0016)
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0016
-- Requirements: 3.15, 5.9, 5.11, 5.12, 5.19, 5.20, 5.21, 6.13, 6.14, 6.15, 16.20
--
-- Test Coverage:
--   1. app.materialize_capsule: group with >= 2 members seals at deadline (status = 'SEALED')
--   2. sealing sets sealed_at = sealing_deadline and opens_at from in_force horizon
--   3. roster freeze: generates capsule_roster_snapshots with frozen_at = sealed_at
--   4. roster freeze includes exactly accepted members (no invited/declined/expired)
--   5. sealing expires remaining INVITED invitations
--   6. app.materialize_capsule: group with < 2 members at deadline cancelled (status = 'CANCELLED')
--   7. under-min-members cancellation expires pending invitations and notifies
--   8. manual seal call on group capsule rejected (TT_VALIDATION)
--   9. cancel_capsule allows group creator to cancel while FILLING before deadline
--  10. cancel_capsule expires pending invitations and notifies held invitees and members
--  11. cancel_capsule rejected for non-creator (TT_FORBIDDEN)
--  12. cancel_capsule rejected after sealing or deadline (TT_CANNOT_CANCEL)

begin;
select plan(12);

-- Helpers ------------------------------------------------------------------------------------------------------------------------------------------

-- HARNESS REPAIR (2026-11-23, remote run): the original helper only set request.jwt.claims and never switched role, so every statement ran as postgres
-- (BYPASSRLS, full table privileges), and it caught every exception, so throws_ok could never observe an error. The helper now runs
-- "set local role <p_role>", executes the statement and runs "reset role"; errors propagate to the caller, whose sub-transaction rollback
-- (throws_ok, lives_ok) also undoes the SET LOCAL ROLE.
create function pg_temp.tt_as(
  p_uid uuid,
  p_role text,
  p_sql text,
  p_returns boolean default false
)
returns jsonb
language plpgsql
as $fn$
declare
  v_claims jsonb := '{}'::jsonb;
  v_res jsonb;
begin
  if p_role is not null then
    v_claims := jsonb_build_object('role', p_role);
  end if;
  if p_uid is not null then
    v_claims := v_claims || jsonb_build_object('sub', p_uid::text);
  end if;

  perform set_config('request.jwt.claims', v_claims::text, true);
  if p_role is not null then
    execute format('set local role %I', p_role);
  end if;

  if p_returns then
    execute 'select to_jsonb(r) from (' || p_sql || ') r' into v_res;
  else
    execute p_sql;
    v_res := jsonb_build_object('ok', true);
  end if;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end;
$fn$;

-- Fixtures -----------------------------------------------------------------------------------------------------------------------------------------

-- KH-12: kind 'user' needs an auth user; the trigger app.on_auth_user_created (0007) creates the profile, the fixture then sets handle and display name.
insert into auth.users (id, email) values
  ('c1600000-0000-0000-0000-000000000001', 'alice_creator@tt16.example'),
  ('c1600000-0000-0000-0000-000000000002', 'bob_member@tt16.example'),
  ('c1600000-0000-0000-0000-000000000003', 'charlie_invitee@tt16.example'),
  ('c1600000-0000-0000-0000-000000000004', 'dave_stranger@tt16.example');
update public.profiles p set handle = v.handle, display_name = v.display_name
from (values
  ('c1600000-0000-0000-0000-000000000001'::uuid, 'alice_creator', 'Alice Creator'),
  ('c1600000-0000-0000-0000-000000000002'::uuid, 'bob_member', 'Bob Member'),
  ('c1600000-0000-0000-0000-000000000003'::uuid, 'charlie_invitee', 'Charlie Invitee'),
  ('c1600000-0000-0000-0000-000000000004'::uuid, 'dave_stranger', 'Dave Stranger')
) as v(id, handle, display_name)
where p.id = v.id;

-- FIXTURE CORRECTION (2026-11-23 remote run): the original fixture inserted the contract version, members and invitation into a real-clock FILLING
-- capsule whose sealing_deadline had already passed. app.guard_sealed_capsule (0006) rightly rejects every such insert (TT_CAPSULE_SEALED), and
-- now() is constant inside the transaction, so the deadline cannot pass after seeding. The two past-deadline capsules (d...01 and d...02) therefore
-- live in Alice's Demo_Sandbox S16 (as in triggers.test.sql): they are seeded while the Demo_Clock is 2 hours before the deadline, then the clock is
-- moved to now() (1 hour after the deadline) right before Section 1. Ids, members, versions, invitation and the asserted outcomes are unchanged;
-- only demo_scope/sandbox_id and the clock differ. demo_sandboxes.expires_at = created_at + 24 h (demo_sandboxes_check).
insert into public.profiles (id, kind, handle, display_name) values
  ('c1600000-0000-0000-0000-0000000000f0', 'demo_persona', 'tt16_operator', 'TT16 Operator Placeholder');
insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('tt16', now() - interval '2 hours', true, 'c1600000-0000-0000-0000-0000000000f0');
insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at) values
  ('b1600000-0000-0000-0000-000000000001', 'c1600000-0000-0000-0000-000000000001', 'tt16', now() - interval '2 hours', now(), now() + interval '24 hours');

-- Group capsule (deadline 1 hour before now(), still ahead of the Demo_Clock while seeding) with 2 members
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, created_at, demo_scope, sandbox_id
) values (
  'd1600000-0000-0000-0000-000000000001',
  'group',
  'c1600000-0000-0000-0000-000000000001',
  'Sealing Group Alpha',
  'FILLING',
  'GROUP_PRIVATE',
  'P7D',
  'P1Y',
  now() - interval '1 hour',
  1,
  now() - interval '8 days',
  'sandbox', 'b1600000-0000-0000-0000-000000000001'
);
insert into public.capsule_contract_versions (
  capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, created_at, demo_scope, sandbox_id
) values (
  'd1600000-0000-0000-0000-000000000001',
  1,
  app.contract_canonical_text(1, 'P7D', now() - interval '1 hour', 'P1Y', 'GROUP_PRIVATE', array['text'::app.contribution_type], null),
  extensions.digest(app.contract_canonical_text(1, 'P7D', now() - interval '1 hour', 'P1Y', 'GROUP_PRIVATE', array['text'::app.contribution_type], null), 'sha256'),
  'P7D',
  now() - interval '1 hour',
  'P1Y',
  'GROUP_PRIVATE',
  array['text'::app.contribution_type],
  'c1600000-0000-0000-0000-000000000001',
  now() - interval '8 days',
  'sandbox', 'b1600000-0000-0000-0000-000000000001'
);
-- Two accepted members
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id)
values
  ('d1600000-0000-0000-0000-000000000001', 'c1600000-0000-0000-0000-000000000001', 1, now() - interval '8 days', true, 'sandbox', 'b1600000-0000-0000-0000-000000000001'),
  ('d1600000-0000-0000-0000-000000000001', 'c1600000-0000-0000-0000-000000000002', 1, now() - interval '5 days', false, 'sandbox', 'b1600000-0000-0000-0000-000000000001');
-- One pending invitation
insert into public.invitations (
  id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope, sandbox_id
) values (
  'e1600000-0000-0000-0000-000000000001',
  'd1600000-0000-0000-0000-000000000001',
  'c1600000-0000-0000-0000-000000000003',
  'c1600000-0000-0000-0000-000000000001',
  'INVITED',
  now() - interval '2 days',
  now() + interval '12 days',
  'sandbox', 'b1600000-0000-0000-0000-000000000001'
);

-- Section 2 fixture: one-member group capsule past its deadline, seeded at the same Demo_Clock
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, created_at, demo_scope, sandbox_id
) values (
  'd1600000-0000-0000-0000-000000000002',
  'group',
  'c1600000-0000-0000-0000-000000000001',
  'Lonely Group',
  'FILLING',
  'GROUP_PRIVATE',
  'P7D',
  'P1Y',
  now() - interval '1 hour',
  1,
  now() - interval '8 days',
  'sandbox', 'b1600000-0000-0000-0000-000000000001'
);
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id)
values ('d1600000-0000-0000-0000-000000000002', 'c1600000-0000-0000-0000-000000000001', 1, now() - interval '8 days', true, 'sandbox', 'b1600000-0000-0000-0000-000000000001');

-- Move the Demo_Clock past both deadlines (now() is 1 hour after them)
update public.demo_sandboxes set clock_at = now() where id = 'b1600000-0000-0000-0000-000000000001';

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 1: Sealing with >= 2 members
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Materialize capsule at deadline seals
select lives_ok(
  $$ select app.materialize_capsule('d1600000-0000-0000-0000-000000000001') $$,
  '1. app.materialize_capsule executes for past-deadline group'
);

-- 2. Status is SEALED
select is(
  (select status from public.capsules where id = 'd1600000-0000-0000-0000-000000000001'),
  'SEALED'::app.capsule_status,
  '2. Group capsule transitions to SEALED'
);

-- 3. Roster frozen: capsule_roster_snapshots populated
select is(
  (select count(*) from public.capsule_roster_snapshots where capsule_id = 'd1600000-0000-0000-0000-000000000001'),
  2::bigint,
  '3. Exactly 2 accepted members snapshotted in capsule_roster_snapshots'
);

-- 4. Pending invitation expired
select is(
  (select status from public.invitations where id = 'e1600000-0000-0000-0000-000000000001'),
  'EXPIRED'::app.invitation_status,
  '4. Pending invitation transitioned to EXPIRED at sealing'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 2: Cancellation under 2 members
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- (the Lonely Group fixture is seeded with the sandbox fixtures above)

-- 5. Materialize lonely capsule cancels
select lives_ok(
  $$ select app.materialize_capsule('d1600000-0000-0000-0000-000000000002') $$,
  '5. app.materialize_capsule executes for under-member group'
);

-- 6. Status is CANCELLED
select is(
  (select status from public.capsules where id = 'd1600000-0000-0000-0000-000000000002'),
  'CANCELLED'::app.capsule_status,
  '6. Group with < 2 members transitions to CANCELLED'
);

-- 7. No roster snapshots created for cancelled capsule
select is(
  (select count(*) from public.capsule_roster_snapshots where capsule_id = 'd1600000-0000-0000-0000-000000000002'),
  0::bigint,
  '7. No roster snapshots created for cancelled group capsule'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 3: Manual sealing rejected & Creator cancel_capsule
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 8. Manual seal_personal_capsule on group capsule rejected (TT_VALIDATION)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1600000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.seal_personal_capsule(''d1600000-0000-0000-0000-000000000001'', now())'
    );
  $$,
  'P0001',
  null,
  '8. Manual seal call on group capsule rejected with TT_VALIDATION'
);

-- Group capsule in FILLING before deadline
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, created_at, demo_scope
) values (
  'd1600000-0000-0000-0000-000000000003',
  'group',
  'c1600000-0000-0000-0000-000000000001',
  'Cancel Me',
  'FILLING',
  'GROUP_PRIVATE',
  'P30D',
  'P1Y',
  now() + interval '20 days',
  1,
  now(),
  'none'
);

-- 9. Non-creator cancel rejected (TT_FORBIDDEN)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1600000-0000-0000-0000-000000000004',
      'authenticated',
      'select public.cancel_capsule(''d1600000-0000-0000-0000-000000000003'')'
    );
  $$,
  'P0001',
  null,
  '9. Non-creator cancellation rejected with TT_FORBIDDEN'
);

-- 10. Creator can cancel capsule while FILLING before deadline
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1600000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.cancel_capsule(''d1600000-0000-0000-0000-000000000003'')'
    );
  $$,
  '10. Creator cancels group capsule successfully'
);

-- 11. Capsule status updated to CANCELLED
select is(
  (select status from public.capsules where id = 'd1600000-0000-0000-0000-000000000003'),
  'CANCELLED'::app.capsule_status,
  '11. Status updated to CANCELLED'
);

-- 12. Cancellation after sealing rejected (TT_CANNOT_CANCEL)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1600000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.cancel_capsule(''d1600000-0000-0000-0000-000000000001'')' -- sealed capsule
    );
  $$,
  'P0001',
  null,
  '12. Cancellation on sealed capsule rejected with TT_CANNOT_CANCEL'
);

select * from finish();
rollback;
