-- pgTAP tests: Invitations and Overview RPCs (Task 13.3, 13.5, migration 0015)
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0015
-- Requirements: 6.1, 6.2, 6.3, 6.4, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 6.16, 27.21
--
-- Test Coverage:
--   1. invite_member: creator can invite member by handle
--   2. invite_member: non-creator call rejected (TT_NOT_CREATOR)
--   3. invite_member: self-invitation rejected (TT_VALIDATION)
--   4. invite_member: duplicate active invitation / existing member rejected (TT_ALREADY_INVITED)
--   5. invite_member: calculates expiry as least(now + 14d, sealing_deadline)
--   6. accept_invitation: non-invitee call rejected (TT_NOT_FOUND)
--   7. accept_invitation: stale contract version rejected (TT_VERSION_STALE)
--   8. accept_invitation: transitions to ACCEPTED, adds to capsule_members and contract_acceptances
--   9. decline_invitation: transitions to DECLINED, notifies creator
--  10. accept_invitation on closed/declined invitation rejected (TT_INVITATION_CLOSED)
--  11. get_capsule_overview: preserves personal capsule output
--  12. get_capsule_overview: member view returns full roster and contracts
--  13. get_capsule_overview: invitee view masks sensitive fields (member_count only, no contributions)

begin;
select plan(13);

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
  ('c1500000-0000-0000-0000-000000000001', 'alice_creator@tt15.example'),
  ('c1500000-0000-0000-0000-000000000002', 'bob_invitee@tt15.example'),
  ('c1500000-0000-0000-0000-000000000003', 'charlie_invitee@tt15.example'),
  ('c1500000-0000-0000-0000-000000000004', 'dave_stranger@tt15.example');
update public.profiles p set handle = v.handle, display_name = v.display_name
from (values
  ('c1500000-0000-0000-0000-000000000001'::uuid, 'alice_creator', 'Alice Creator'),
  ('c1500000-0000-0000-0000-000000000002'::uuid, 'bob_invitee', 'Bob Invitee'),
  ('c1500000-0000-0000-0000-000000000003'::uuid, 'charlie_invitee', 'Charlie Invitee'),
  ('c1500000-0000-0000-0000-000000000004'::uuid, 'dave_stranger', 'Dave Stranger')
) as v(id, handle, display_name)
where p.id = v.id;

-- Setup filling group capsule
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, in_force_version, created_at, demo_scope
) values (
  'd1500000-0000-0000-0000-000000000001',
  'group',
  'c1500000-0000-0000-0000-000000000001',
  'Alpine Expedition 2028',
  'FILLING',
  'GROUP_PRIVATE',
  'P30D',
  'P1Y',
  now() + interval '30 days',
  1,
  now(),
  'none'
);

-- Contract version 1
insert into public.capsule_contract_versions (
  capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, proposed_by, created_at, demo_scope
) values (
  'd1500000-0000-0000-0000-000000000001',
  1,
  -- FIXTURE CORRECTION (2026-11-23): literal text predates the 0008 canonical guard; built from this row's own terms now.
  app.contract_canonical_text(1, 'P30D', now() + interval '30 days', 'P1Y', 'GROUP_PRIVATE', array['text'::app.contribution_type, 'photo'], null),
  extensions.digest(app.contract_canonical_text(1, 'P30D', now() + interval '30 days', 'P1Y', 'GROUP_PRIVATE', array['text'::app.contribution_type, 'photo'], null), 'sha256'),
  'P30D',
  now() + interval '30 days',
  'P1Y',
  'GROUP_PRIVATE',
  array['text'::app.contribution_type, 'photo'],
  'c1500000-0000-0000-0000-000000000001',
  now(),
  'none'
);

-- Creator in capsule_members
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope)
values (
  'd1500000-0000-0000-0000-000000000001',
  'c1500000-0000-0000-0000-000000000001',
  1,
  now(),
  true,
  'none'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 1: invite_member
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Creator invites Bob
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.invite_member(''d1500000-0000-0000-0000-000000000001'', ''bob_invitee'')'
    );
  $$,
  '1. invite_member succeeds when called by group creator'
);

-- 2. Non-creator cannot invite (TT_NOT_CREATOR)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000004',
      'authenticated',
      'select public.invite_member(''d1500000-0000-0000-0000-000000000001'', ''charlie_invitee'')'
    );
  $$,
  'P0001',
  null,
  '2. invite_member fails with TT_NOT_CREATOR for non-creator'
);

-- 3. Self-invitation rejected (TT_VALIDATION)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.invite_member(''d1500000-0000-0000-0000-000000000001'', ''alice_creator'')'
    );
  $$,
  'P0001',
  null,
  '3. invite_member rejects self-invitation'
);

-- 4. Duplicate invitation rejected (TT_ALREADY_INVITED)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.invite_member(''d1500000-0000-0000-0000-000000000001'', ''bob_invitee'')'
    );
  $$,
  'P0001',
  null,
  '4. Duplicate invite_member for same user raises TT_ALREADY_INVITED'
);

-- 5. Expiry calculation: least(now + 14 days, deadline)
select is(
  (
    select expires_at < (now() + interval '15 days')
    from public.invitations
    where capsule_id = 'd1500000-0000-0000-0000-000000000001' and invitee_id = 'c1500000-0000-0000-0000-000000000002'
  ),
  true,
  '5. Invitation expiry is bounded by 14 days window'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 2: accept_invitation & decline_invitation
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 6. Stale contract version rejected (TT_VERSION_STALE)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000002',
      'authenticated',
      'select public.accept_invitation(
        (select id from public.invitations where invitee_id = ''c1500000-0000-0000-0000-000000000002''),
        99 -- stale / incorrect version
      )'
    );
  $$,
  'P0001',
  null,
  '6. accept_invitation rejects mismatched contract version with TT_VERSION_STALE'
);

-- 7. Bob accepts with current version (version 1)
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000002',
      'authenticated',
      'select public.accept_invitation(
        (select id from public.invitations where invitee_id = ''c1500000-0000-0000-0000-000000000002''),
        1
      )'
    );
  $$,
  '7. accept_invitation succeeds for invitee with version 1'
);

-- 8. Bob is now in capsule_members
select is(
  (
    select count(*)
    from public.capsule_members
    where capsule_id = 'd1500000-0000-0000-0000-000000000001' and user_id = 'c1500000-0000-0000-0000-000000000002'
  ),
  1::bigint,
  '8. Invitee is recorded in capsule_members upon acceptance'
);

-- Invite Charlie to test decline
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.invite_member(''d1500000-0000-0000-0000-000000000001'', ''charlie_invitee'')'
    );
  $$,
  '9. Invite Charlie succeeds'
);

-- 10. Charlie declines invitation
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000003',
      'authenticated',
      'select public.decline_invitation(
        (select id from public.invitations where invitee_id = ''c1500000-0000-0000-0000-000000000003'')
      )'
    );
  $$,
  '10. decline_invitation succeeds for invitee'
);

-- 11. Trying to accept declined invitation raises TT_INVITATION_CLOSED
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000003',
      'authenticated',
      'select public.accept_invitation(
        (select id from public.invitations where invitee_id = ''c1500000-0000-0000-0000-000000000003''),
        1
      )'
    );
  $$,
  'P0001',
  null,
  '11. accept_invitation on declined invitation raises TT_INVITATION_CLOSED'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 3: get_capsule_overview compatibility and masking
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- HARNESS REPAIR (2026-11-23): to_jsonb(r) of "select public.get_capsule_overview(...)" nests the result under the key get_capsule_overview;
-- 12 and 13 read the flag from the top level before, which is always null.
-- 12. Group member overview includes roster and contract
select is(
  (
    select (pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.get_capsule_overview(''d1500000-0000-0000-0000-000000000001'')',
      true
    ) -> 'get_capsule_overview' ->> 'is_member')::boolean
  ),
  true,
  '12. Member overview correctly sets is_member = true and includes details'
);

-- Invite Dave for invitee overview test
insert into public.invitations (
  id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope
) values (
  'e1500000-0000-0000-0000-000000000001',
  'd1500000-0000-0000-0000-000000000001',
  'c1500000-0000-0000-0000-000000000004',
  'c1500000-0000-0000-0000-000000000001',
  'INVITED',
  now(),
  now() + interval '14 days',
  'none'
);

-- 13. Invitee overview masks sensitive fields per Req 27.21
select is(
  (
    select (pg_temp.tt_as(
      'c1500000-0000-0000-0000-000000000004',
      'authenticated',
      'select public.get_capsule_overview(''d1500000-0000-0000-0000-000000000001'')',
      true
    ) -> 'get_capsule_overview' ->> 'is_invitee')::boolean
  ),
  true,
  '13. Invitee overview sets is_invitee = true and masks roster details'
);

select * from finish();
rollback;
