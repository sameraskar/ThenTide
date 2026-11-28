-- pgTAP tests: due-worker invitation expiry on group seal, cancel, and deadline expiry (migration 0050; Req 6.14, 5.19, 6.10, 21.5).
--
-- Validates that private.process_due_transitions successfully seals (and cancels) group capsules that
-- have pending invitations without raising TT_CAPSULE_SEALED, and expires standalone invitations via
-- status-only updates matching app.guard_sealed_capsule's whitelist (status only on INVITED -> EXPIRED).
--
-- Preconditions: migrations through 0050 applied. Runs as the migration role (postgres) in one
-- transaction that is rolled back. Uses the Demo_Sandbox clock-advance pattern (matching 0016) so
-- fixtures can be seeded before sealing_deadline passes.

begin;
select plan(9);

-- Fixtures -----------------------------------------------------------------------------------------------------------------------------------------

-- Three auth users: owner, member, invitee (pending)
insert into auth.users (id, email) values
  ('d1500000-0000-0000-0000-000000000001', 'tt50_owner@tt50.example'),
  ('d2500000-0000-0000-0000-000000000002', 'tt50_member@tt50.example'),
  ('d3500000-0000-0000-0000-000000000003', 'tt50_invitee@tt50.example');

-- Sandbox template + sandbox with clock_at 2 hours before now() so all deadline-in-1-hour fixtures are fillable during setup
insert into public.profiles (id, kind, handle, display_name) values
  ('d1500000-0000-0000-0000-0000000000f0', 'demo_persona', 'tt50_operator', 'TT50 Operator Placeholder');
insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('tt50', now() - interval '2 hours', true, 'd1500000-0000-0000-0000-0000000000f0');
insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at) values
  ('b5000000-0000-0000-0000-000000000001', 'd1500000-0000-0000-0000-000000000001', 'tt50', now() - interval '2 hours', now(), now() + interval '24 hours');

-- 1. Primary defect scenario: Group capsule (2 members, 1 pending invitation) whose deadline is now() - 1 hour
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, created_at, demo_scope, sandbox_id
) values (
  'c5000000-0000-0000-0000-000000000001', 'group', 'd1500000-0000-0000-0000-000000000001',
  'TT50 group seal with pending invite', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', now() - interval '1 hour', 1, now() - interval '8 days',
  'sandbox', 'b5000000-0000-0000-0000-000000000001'
);
insert into public.capsule_contract_versions (
  capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, created_at, demo_scope, sandbox_id
) values (
  'c5000000-0000-0000-0000-000000000001', 1,
  app.contract_canonical_text(1, 'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], null),
  extensions.digest(app.contract_canonical_text(1, 'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], null), 'sha256'),
  'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], 'd1500000-0000-0000-0000-000000000001', now() - interval '8 days',
  'sandbox', 'b5000000-0000-0000-0000-000000000001'
);
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
  ('c5000000-0000-0000-0000-000000000001', 'd1500000-0000-0000-0000-000000000001', 1, now() - interval '8 days', true, 'sandbox', 'b5000000-0000-0000-0000-000000000001'),
  ('c5000000-0000-0000-0000-000000000001', 'd2500000-0000-0000-0000-000000000002', 1, now() - interval '5 days', false, 'sandbox', 'b5000000-0000-0000-0000-000000000001');
insert into public.invitations (
  id, capsule_id, inviter_id, invitee_id, status, created_at, expires_at, demo_scope, sandbox_id
) values (
  'e5000000-0000-0000-0000-000000000001', 'c5000000-0000-0000-0000-000000000001', 'd1500000-0000-0000-0000-000000000001', 'd3500000-0000-0000-0000-000000000003',
  'INVITED', now() - interval '2 days', now() + interval '5 days', 'sandbox', 'b5000000-0000-0000-0000-000000000001'
);

-- 2. Control scenario: Group capsule (2 members, NO pending invitations) past deadline
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, created_at, demo_scope, sandbox_id
) values (
  'c5000000-0000-0000-0000-000000000002', 'group', 'd1500000-0000-0000-0000-000000000001',
  'TT50 control group seal', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', now() - interval '1 hour', 1, now() - interval '8 days',
  'sandbox', 'b5000000-0000-0000-0000-000000000001'
);
insert into public.capsule_contract_versions (
  capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, created_at, demo_scope, sandbox_id
) values (
  'c5000000-0000-0000-0000-000000000002', 1,
  app.contract_canonical_text(1, 'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], null),
  extensions.digest(app.contract_canonical_text(1, 'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], null), 'sha256'),
  'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], 'd1500000-0000-0000-0000-000000000001', now() - interval '8 days',
  'sandbox', 'b5000000-0000-0000-0000-000000000001'
);
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
  ('c5000000-0000-0000-0000-000000000002', 'd1500000-0000-0000-0000-000000000001', 1, now() - interval '8 days', true, 'sandbox', 'b5000000-0000-0000-0000-000000000001'),
  ('c5000000-0000-0000-0000-000000000002', 'd2500000-0000-0000-0000-000000000002', 1, now() - interval '5 days', false, 'sandbox', 'b5000000-0000-0000-0000-000000000001');

-- 3. Cancellation scenario (Step b): Group capsule (< 2 members, 1 pending invitation) past deadline
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, created_at, demo_scope, sandbox_id
) values (
  'c5000000-0000-0000-0000-000000000003', 'group', 'd1500000-0000-0000-0000-000000000001',
  'TT50 under-minimum cancel', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', now() - interval '1 hour', 1, now() - interval '8 days',
  'sandbox', 'b5000000-0000-0000-0000-000000000001'
);
insert into public.capsule_contract_versions (
  capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, created_at, demo_scope, sandbox_id
) values (
  'c5000000-0000-0000-0000-000000000003', 1,
  app.contract_canonical_text(1, 'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], null),
  extensions.digest(app.contract_canonical_text(1, 'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], null), 'sha256'),
  'P7D', now() - interval '1 hour', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], 'd1500000-0000-0000-0000-000000000001', now() - interval '8 days',
  'sandbox', 'b5000000-0000-0000-0000-000000000001'
);
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
  ('c5000000-0000-0000-0000-000000000003', 'd1500000-0000-0000-0000-000000000001', 1, now() - interval '8 days', true, 'sandbox', 'b5000000-0000-0000-0000-000000000001');
insert into public.invitations (
  id, capsule_id, inviter_id, invitee_id, status, created_at, expires_at, demo_scope, sandbox_id
) values (
  'e5000000-0000-0000-0000-000000000003', 'c5000000-0000-0000-0000-000000000003', 'd1500000-0000-0000-0000-000000000001', 'd3500000-0000-0000-0000-000000000003',
  'INVITED', now() - interval '2 days', now() + interval '5 days', 'sandbox', 'b5000000-0000-0000-0000-000000000001'
);

-- 4. Standalone invitation expiry scenario (Step c): Invitation expires BEFORE capsule sealing_deadline
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, created_at, demo_scope, sandbox_id
) values (
  'c5000000-0000-0000-0000-000000000004', 'group', 'd1500000-0000-0000-0000-000000000001',
  'TT50 still filling', 'FILLING', 'GROUP_PRIVATE', 'P14D', 'P30D', now() + interval '5 days', 1, now() - interval '15 days',
  'sandbox', 'b5000000-0000-0000-0000-000000000001'
);
insert into public.capsule_contract_versions (
  capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, created_at, demo_scope, sandbox_id
) values (
  'c5000000-0000-0000-0000-000000000004', 1,
  app.contract_canonical_text(1, 'P14D', now() + interval '5 days', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], null),
  extensions.digest(app.contract_canonical_text(1, 'P14D', now() + interval '5 days', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], null), 'sha256'),
  'P14D', now() + interval '5 days', 'P30D', 'GROUP_PRIVATE', array['text'::app.contribution_type], 'd1500000-0000-0000-0000-000000000001', now() - interval '15 days',
  'sandbox', 'b5000000-0000-0000-0000-000000000001'
);
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope, sandbox_id) values
  ('c5000000-0000-0000-0000-000000000004', 'd1500000-0000-0000-0000-000000000001', 1, now() - interval '15 days', true, 'sandbox', 'b5000000-0000-0000-0000-000000000001');
insert into public.invitations (
  id, capsule_id, inviter_id, invitee_id, status, created_at, expires_at, demo_scope, sandbox_id
) values (
  'e5000000-0000-0000-0000-000000000004', 'c5000000-0000-0000-0000-000000000004', 'd1500000-0000-0000-0000-000000000001', 'd3500000-0000-0000-0000-000000000003',
  'INVITED', now() - interval '15 days', now() - interval '1 hour', 'sandbox', 'b5000000-0000-0000-0000-000000000001'
);

-- Advance the Demo_Clock to now() (1 hour past the deadlines for 1, 2, 3 and invite 4; 5 days before capsule 4's deadline)
update public.demo_sandboxes set clock_at = now() where id = 'b5000000-0000-0000-0000-000000000001';

-- Execute deferred roster constraint triggers immediately so COMMIT-time checks run inside this transaction
set constraints all immediate;

-- Run the due-worker
create temp table tt50_result (k text primary key, v jsonb);
insert into tt50_result values ('result', private.process_due_transitions(500));

-- Tests --------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Group capsule with pending invitation seals successfully
select is(
  (select status::text from public.capsules where id = 'c5000000-0000-0000-0000-000000000001'),
  'SEALED',
  '1. group capsule with pending invitation seals successfully'
);

-- 2. Roster snapshots are created for both accepted members with frozen_at = sealed_at
select is(
  (select count(*)::int from public.capsule_roster_snapshots s join public.capsules c on c.id = s.capsule_id where s.capsule_id = 'c5000000-0000-0000-0000-000000000001' and s.frozen_at = c.sealed_at),
  2,
  '2. roster snapshots created for both accepted members with frozen_at = sealed_at'
);

-- 3. The pending invitation becomes EXPIRED with responded_at NULL
select is(
  (select status::text || '|' || coalesce(responded_at::text, 'null') from public.invitations where id = 'e5000000-0000-0000-0000-000000000001'),
  'EXPIRED|null',
  '3. pending invitation expires at seal without writing responded_at'
);

-- 4. No worker error is logged for the group seal
select is(
  (select count(*)::int from private.worker_errors where item_id in ('c5000000-0000-0000-0000-000000000001', 'c5000000-0000-0000-0000-000000000002', 'c5000000-0000-0000-0000-000000000003', 'e5000000-0000-0000-0000-000000000004')),
  0,
  '4. no worker error logged for any of the test items'
);

-- 5. Control: group capsule without pending invitations still seals
select is(
  (select status::text from public.capsules where id = 'c5000000-0000-0000-0000-000000000002'),
  'SEALED',
  '5. control group capsule without pending invitations seals normally'
);

-- 6. Standalone invitation expiring before capsule deadline expires (Step c) while capsule stays FILLING
select is(
  (select i.status::text || '|' || c.status::text from public.invitations i join public.capsules c on c.id = i.capsule_id where i.id = 'e5000000-0000-0000-0000-000000000004'),
  'EXPIRED|FILLING',
  '6. standalone invitation past expires_at becomes EXPIRED while FILLING capsule remains FILLING'
);

-- 7. Cancellation path (Step b): under-minimum group capsule transitions to CANCELLED and expires pending invitation
select is(
  (select c.status::text || '|' || i.status::text || '|' || coalesce(i.responded_at::text, 'null')
   from public.capsules c join public.invitations i on i.capsule_id = c.id
   where c.id = 'c5000000-0000-0000-0000-000000000003' and i.id = 'e5000000-0000-0000-0000-000000000003'),
  'CANCELLED|EXPIRED|null',
  '7. under-minimum group capsule cancels and expires pending invitation without responded_at'
);

-- 8. No roster snapshots created for cancelled group capsule
select is(
  (select count(*)::int from public.capsule_roster_snapshots where capsule_id = 'c5000000-0000-0000-0000-000000000003'),
  0,
  '8. no roster snapshots created for cancelled group capsule'
);

-- 9. Due-worker reports zero errors overall
select is(
  (select (v ->> 'errors')::int from tt50_result where k = 'result'),
  0,
  '9. due-worker reports zero errors'
);

select * from finish();
rollback;
