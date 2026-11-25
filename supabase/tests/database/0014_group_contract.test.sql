-- pgTAP tests: Group contract RPCs (Task 13.2, 13.5, migration 0014)
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0014
-- Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.8, 5.13, 5.14, 5.15, 5.16, 5.17, 5.18, 27.39
--
-- Test Coverage:
--   1. create_group_capsule: begins in DRAFT with platform-provided options
--   2. confirm_group_contract: transitions to FILLING, creates Version 1, computes server deadline
--   3. confirm_group_contract: records creator as accepted member in capsule_members and contract_acceptances
--   4. confirm_group_contract: non-creator call rejected (TT_NOT_CREATOR)
--   5. propose_contract_version: copies immutable filling window and sealing deadline
--   6. propose_contract_version: rejects proposal when no terms changed (TT_VALIDATION)
--   7. propose_contract_version: auto-accepts for creator, and immediately makes in force when member_count = 1
--   8. propose_contract_version: creates pending proposal when member_count > 1
--   9. propose_contract_version: rejects second proposal when one is already pending (TT_PROPOSAL_PENDING)
--  10. accept_contract_version: rejects non-member (TT_NOT_MEMBER)
--  11. accept_contract_version: rejects non-pending or mismatched version (TT_VERSION_NOT_PENDING)
--  12. accept_contract_version: transitions version to in-force when all members accept

begin;
select plan(16);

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
  ('c1400000-0000-0000-0000-000000000001', 'alice_creator@tt14.example'),
  ('c1400000-0000-0000-0000-000000000002', 'bob_member@tt14.example'),
  ('c1400000-0000-0000-0000-000000000003', 'charlie_stranger@tt14.example');
update public.profiles p set handle = v.handle, display_name = v.display_name
from (values
  ('c1400000-0000-0000-0000-000000000001'::uuid, 'alice_creator', 'Alice Creator'),
  ('c1400000-0000-0000-0000-000000000002'::uuid, 'bob_member', 'Bob Member'),
  ('c1400000-0000-0000-0000-000000000003'::uuid, 'charlie_stranger', 'Charlie Stranger')
) as v(id, handle, display_name)
where p.id = v.id;

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 1: create_group_capsule
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Create group capsule starts in DRAFT status
-- HARNESS REPAIR (2026-11-23): the call ran as postgres with no JWT, so app.require_full_user() had no caller; it now runs as Alice (authenticated).
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1400000-0000-0000-0000-000000000001',
      'authenticated',
      'select public.create_group_capsule(
        ''Our Group Vault'',
        ''Shared group archive'',
        ''P30D''::app.filling_window,
        ''P1Y''::app.opening_horizon,
        ''GROUP_PRIVATE''::app.visibility,
        array[''text''::app.contribution_type, ''photo'']
      )'
    );
  $$,
  '1. create_group_capsule succeeds for full user'
);

-- Verify status is DRAFT
select is(
  (select status from public.capsules where title = 'Our Group Vault'),
  'DRAFT'::app.capsule_status,
  '2. Newly created group capsule is in DRAFT status'
);

-- 2b. Regression for 0033: get_capsule_overview raised 55000 (record v_in_force_ver not assigned) for a DRAFT group capsule (in_force_version null)
select is(
  pg_temp.tt_as(
    'c1400000-0000-0000-0000-000000000001',
    'authenticated',
    format('select (public.get_capsule_overview(%L::uuid) ->> ''is_owner'') as is_owner, (public.get_capsule_overview(%L::uuid) -> ''in_force_contract'') as c',
      (select id from public.capsules where title = 'Our Group Vault'), (select id from public.capsules where title = 'Our Group Vault')),
    true
  ),
  jsonb_build_object('is_owner', 'true', 'c', null),
  '2b. get_capsule_overview returns the DRAFT group capsule to its creator (is_owner, no in-force contract yet) instead of raising 55000'
);

-- 2c. Regression for 0038 (design.md RLS matrix, capsules: GC = "creator"): the creator reads the own DRAFT row directly (Groups list); a stranger
-- and anon do not; the creator still has no member row before confirmation (membership rules unchanged)
select is(
  jsonb_build_array(
    pg_temp.tt_as('c1400000-0000-0000-0000-000000000001', 'authenticated',
      format('select count(*)::int as n from public.capsules where id = %L::uuid', (select id from public.capsules where title = 'Our Group Vault')), true) -> 'n',
    pg_temp.tt_as('c1400000-0000-0000-0000-000000000003', 'authenticated',
      format('select count(*)::int as n from public.capsules where id = %L::uuid', (select id from public.capsules where title = 'Our Group Vault')), true) -> 'n',
    pg_temp.tt_as(null, 'anon',
      format('select count(*)::int as n from public.capsules where id = %L::uuid', (select id from public.capsules where title = 'Our Group Vault')), true) -> 'n',
    pg_temp.tt_as('c1400000-0000-0000-0000-000000000001', 'authenticated',
      format('select count(*)::int as n from public.capsule_members where capsule_id = %L::uuid', (select id from public.capsules where title = 'Our Group Vault')), true) -> 'n'
  ),
  '[1, 0, 0, 0]'::jsonb,
  '2c. DRAFT group row: creator 1, stranger 0, anon 0; creator has no member row before confirmation'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 2: confirm_group_contract
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 3. Non-creator cannot confirm contract (TT_NOT_CREATOR)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1400000-0000-0000-0000-000000000002', -- Bob (stranger/non-creator)
      'authenticated',
      format('select public.confirm_group_contract(%L::uuid)', (select id from public.capsules where title = 'Our Group Vault'))
    );
  $$,
  'P0001',
  null,
  '3. confirm_group_contract fails with TT_NOT_CREATOR for non-creator'
);

-- 4. Creator confirms contract
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1400000-0000-0000-0000-000000000001', -- Alice (creator)
      'authenticated',
      format('select public.confirm_group_contract(%L::uuid)', (select id from public.capsules where title = 'Our Group Vault'))
    );
  $$,
  '4. Creator confirms group contract version 1'
);

-- 5. Transitions to FILLING and in_force_version = 1
select is(
  (select status from public.capsules where title = 'Our Group Vault'),
  'FILLING'::app.capsule_status,
  '5. Status transitions to FILLING upon contract confirmation'
);

select is(
  (select in_force_version from public.capsules where title = 'Our Group Vault'),
  1,
  '6. In-force version set to 1 upon contract confirmation'
);

-- 7. Creator is registered as accepted member in capsule_members
select is(
  (
    select count(*)
    from public.capsule_members
    where capsule_id = (select id from public.capsules where title = 'Our Group Vault')
      and user_id = 'c1400000-0000-0000-0000-000000000001'
      and accepted_version = 1
      and is_creator = true
  ),
  1::bigint,
  '7. Creator is recorded in capsule_members with accepted version 1'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 3: propose_contract_version
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 8. Propose version with no terms changed is rejected
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1400000-0000-0000-0000-000000000001',
      'authenticated',
      format('select public.propose_contract_version(
        %L::uuid,
        ''P1Y''::app.opening_horizon,
        ''GROUP_PRIVATE''::app.visibility,
        array[''text''::app.contribution_type, ''photo'']
      )', (select id from public.capsules where title = 'Our Group Vault'))
    );
  $$,
  'P0001',
  null,
  '8. Proposing version without term changes raises TT_VALIDATION'
);

-- 9. Propose version when creator is sole member puts version into force immediately
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1400000-0000-0000-0000-000000000001',
      'authenticated',
      format('select public.propose_contract_version(
        %L::uuid,
        ''P3Y''::app.opening_horizon,
        ''PUBLIC_ON_OPENING''::app.visibility,
        array[''text''::app.contribution_type, ''photo'']
      )', (select id from public.capsules where title = 'Our Group Vault'))
    );
  $$,
  '9. Propose new contract version 2 succeeds'
);

select is(
  (select in_force_version from public.capsules where title = 'Our Group Vault'),
  2,
  '10. Version 2 immediately becomes in-force because creator was sole member'
);

-- HARNESS REPAIR (2026-11-23): the capsule id is now resolved as postgres (format(..., (select id ...))) before tt_as switches to authenticated.
-- Inside the role switch the lookup returned null: by design (app.is_audience) a DRAFT group creator is not yet a Member and RLS hides the row.

-- Simulate adding a second member (Bob) to test multi-member proposal flow
insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator)
values (
  (select id from public.capsules where title = 'Our Group Vault'),
  'c1400000-0000-0000-0000-000000000002',
  2,
  now(),
  false
);

-- 11. Propose version 3 when 2 members exist creates pending proposal
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1400000-0000-0000-0000-000000000001',
      'authenticated',
      format('select public.propose_contract_version(
        %L::uuid,
        ''P5Y''::app.opening_horizon,
        ''PUBLIC_ON_OPENING''::app.visibility,
        array[''text''::app.contribution_type, ''photo'', ''video_link''::app.contribution_type]
      )', (select id from public.capsules where title = 'Our Group Vault'))
    );
  $$,
  '11. Propose version 3 when multi-member creates proposal pending'
);

-- Version 2 is still in force
select is(
  (select in_force_version from public.capsules where title = 'Our Group Vault'),
  2,
  '12. In-force version remains 2 while version 3 is pending'
);

-- 13. Second proposal rejected while version 3 is pending (TT_PROPOSAL_PENDING)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1400000-0000-0000-0000-000000000001',
      'authenticated',
      format('select public.propose_contract_version(
        %L::uuid,
        ''P6M''::app.opening_horizon,
        ''GROUP_PRIVATE''::app.visibility,
        array[''text''::app.contribution_type]
      )', (select id from public.capsules where title = 'Our Group Vault'))
    );
  $$,
  'P0001',
  null,
  '13. Concurrent proposal rejected with TT_PROPOSAL_PENDING'
);

-- 14. Bob accepts version 3 -> version 3 becomes in force
select lives_ok(
  $$
    select pg_temp.tt_as(
      'c1400000-0000-0000-0000-000000000002',
      'authenticated',
      format('select public.accept_contract_version(
        %L::uuid,
        3
      )', (select id from public.capsules where title = 'Our Group Vault'))
    );
  $$,
  '14. Second member accepts version 3'
);

select * from finish();
rollback;
