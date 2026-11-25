-- pgTAP tests: personal capsule lifecycle (Task 9.9, migrations 0008-0010).
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no database test environment, task 5.3 DEFERRED). Never run against the dev or production project.
--
-- Aligned with migrations:
--   0001 through 0007 (baseline)
--   0008 contract_canonical_text
--   0009 personal_capsule_rpcs
--   0010 contribution_reflection_rpcs
--   0011 timeline_read_rpcs
--
-- Requirements: 3.1, 3.5, 3.8, 3.9, 3.11, 3.15, 3.16, 3.20, 5.12, 14.2, 14.3, 23.8, 23.9, 23.31
--
-- Test Coverage:
--   1. create_personal_capsule: new capsule defaults to PRIVATE without client visibility param (Req 3.1, 14.2).
--   2. start_filling: transitions DRAFT -> FILLING, initializes sealing_deadline from filling_window.
--   3. set_personal_horizon & set_personal_visibility: editable while DRAFT or FILLING before deadline.
--   4. preview_seal & seal_personal_capsule:
--      - succeeds with matching expected_opens_at, sets status = 'SEALED'.
--      - stale expected_opens_at (differing minute) raises TT_CONFIRMATION_STALE (Req 3.8).
--      - manual seal call on group capsule raises TT_GROUP_MANUAL_SEAL (Req 5.12).
--   5. Contribution & Sealed Barrier:
--      - contribution payload insertion/modification after sealing or deadline rejected with TT_CAPSULE_SEALED (Req 3.9, 3.11, 23.8).
--      - while SEALED, contribution payload unreadable by everyone including owner and admin (Req 3.11, 3.20, 27.18).
--      - contribution metadata (author, type, created_at) remains queryable by owner.
--   6. Cancellation Rules:
--      - owner can cancel while DRAFT or FILLING before deadline -> CANCELLED (Req 3.15).
--      - cancellation rejected once SEALED with TT_CANNOT_CANCEL (Req 3.16, 23.9).
--      - non-owner cancellation rejected with TT_FORBIDDEN.

begin;
select plan(30);

-- Helpers ------------------------------------------------------------------------------------------------------------------------------------------

-- HARNESS REPAIR (2026-11-23, remote run): the original helper only set request.jwt.claims and never switched role, so every statement ran as postgres
-- (BYPASSRLS, full table privileges). The helper now runs "set local role <p_role>", executes the statement and runs "reset role". Errors are still
-- returned as {"error": SQLSTATE, "message": SQLERRM} because the assertions of this suite read them; the exception block's sub-transaction rollback
-- restores the role.
create function pg_temp.tt_as(
  p_uid uuid,
  p_role text,
  p_sql text,
  p_returns boolean default false,
  p_anonymous boolean default false
)
returns jsonb
language plpgsql
as $fn$
declare
  v_claims jsonb := '{}'::jsonb;
  v_res jsonb;
  v_prev text := coalesce(current_setting('request.jwt.claims', true), '');
begin
  if p_role is not null then
    v_claims := jsonb_build_object('role', p_role);
  end if;
  if p_uid is not null then
    v_claims := v_claims || jsonb_build_object('sub', p_uid::text);
  end if;
  if p_anonymous then
    v_claims := v_claims || jsonb_build_object('is_anonymous', true);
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
  perform set_config('request.jwt.claims', v_prev, true);
  return v_res;
exception when others then
  -- the block's sub-transaction rollback has already undone SET LOCAL ROLE and the claims
  return jsonb_build_object('error', SQLSTATE, 'message', SQLERRM);
end;
$fn$;

-- HARNESS REPAIR (2026-11-23): optional p_uid runs the statement as that authenticated user (claims and role inside the block, restored afterwards).
create function pg_temp.tt_err(p_sql text, p_uid uuid default null)
returns text
language plpgsql
as $fn$
declare
  v_detail text;
  v_reason text;
  v_prev text := coalesce(current_setting('request.jwt.claims', true), '');
begin
  if p_uid is not null then
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_uid)::text, true);
    execute 'set local role authenticated';
  end if;
  execute p_sql;
  execute 'reset role';
  perform set_config('request.jwt.claims', v_prev, true);
  return 'NO ERROR';
exception when others then
  get stacked diagnostics v_detail = PG_EXCEPTION_DETAIL;
  begin
    v_reason := (v_detail::jsonb ->> 'reason');
  exception when others then
    v_reason := null;
  end;
  return SQLSTATE || ':' || SQLERRM || coalesce(':' || v_reason, '');
end;
$fn$;

-- Fixtures -----------------------------------------------------------------------------------------------------------------------------------------

-- KH-12: kind 'user' needs an auth user; the trigger app.on_auth_user_created (0007) creates the profile, the fixture then sets handle and display name.
insert into auth.users (id, email) values
  ('a9900000-0000-0000-0000-000000000001', 'alice_owner@tt99.example'),
  ('a9900000-0000-0000-0000-000000000002', 'bob_stranger@tt99.example'),
  ('a9900000-0000-0000-0000-000000000003', 'admin_user@tt99.example');
update public.profiles p set handle = v.handle, display_name = v.display_name
from (values
  ('a9900000-0000-0000-0000-000000000001'::uuid, 'alice_owner', 'Alice'),
  ('a9900000-0000-0000-0000-000000000002'::uuid, 'bob_stranger', 'Bob'),
  ('a9900000-0000-0000-0000-000000000003'::uuid, 'admin_user', 'System Admin')
) as v(id, handle, display_name)
where p.id = v.id;

-- Set up demo sandbox for controlled clock testing
insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id) values
  ('tt99_tmpl', '2030-01-01 00:00:00+00', true, 'a9900000-0000-0000-0000-000000000001');

insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at) values
  ('b9900000-0000-0000-0000-000000000001', 'a9900000-0000-0000-0000-000000000001', 'tt99_tmpl', '2030-01-01 12:00:00+00', '2030-01-01 00:00:00+00', '2030-01-02 00:00:00+00');
-- FIXTURE CORRECTION (2026-11-23): expires_at was 2030-02-01; demo_sandboxes_check requires expires_at = created_at + 24 h. The Demo_Clock (clock_at) is
-- independent of expires_at, so the clock-driven assertions (18 to 28) are unchanged.

-- HARNESS REPAIR (2026-11-23): the owner RPC calls below carried no caller (no request.jwt.claims), so auth.uid() was null and every owner check
-- failed. The suite's default caller is now Alice (claims only; the session role stays the migration role, as the original direct calls assumed).
-- Stranger and admin checks switch to their own user with pg_temp.tt_err(sql, uid) or pg_temp.tt_as.
select set_config('request.jwt.claims', '{"role": "authenticated", "sub": "a9900000-0000-0000-0000-000000000001"}', true);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 1: create_personal_capsule defaults to PRIVATE (Req 3.1, 14.2)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Create personal capsule without visibility param
select lives_ok(
  $$
    select public.create_personal_capsule(
      'Alice Diary 2030',
      'Personal thoughts on 2030',
      'P7D'::app.filling_window,
      'P1Y'::app.opening_horizon
    );
  $$,
  'create_personal_capsule succeeds for authenticated user'
);

-- 2. Verify visibility is PRIVATE, status is DRAFT, deadline is NULL
select results_eq(
  $$
    select visibility::text, status::text, sealing_deadline is null
    from public.capsules
    where title = 'Alice Diary 2030';
  $$,
  $$ values ('PRIVATE', 'DRAFT', true) $$,
  'New personal capsule visibility is strictly PRIVATE and status is DRAFT'
);

-- Regression assertions added 2026-11-23 for corrective migrations 0033 and 0035 (run as Alice under role authenticated).
-- 2b. 0033: a null description (the web client sends description ?? null) is accepted and stored as ''
select is(
  pg_temp.tt_as(
    'a9900000-0000-0000-0000-000000000001'::uuid,
    'authenticated',
    $q$select (public.create_personal_capsule('TT99 no description', null, 'P7D', 'P1Y') ->> 'ok') as ok$q$,
    true
  ),
  jsonb_build_object('ok', 'true'),
  'create_personal_capsule accepts a null description (stored as empty text)'
);

-- 2c. 0033: get_capsule_overview returns the owner's personal capsule (raised 55000 "record v_in_force_ver is not assigned yet" before)
select is(
  pg_temp.tt_as(
    'a9900000-0000-0000-0000-000000000001'::uuid,
    'authenticated',
    format('select (public.get_capsule_overview(%L::uuid) ->> ''is_owner'') as is_owner', (select id from public.capsules where title = 'Alice Diary 2030')),
    true
  ),
  jsonb_build_object('is_owner', 'true'),
  'get_capsule_overview returns a personal capsule to its owner'
);

-- 3. Reject title longer than 120 chars
select throws_matching(
  $$
    select public.create_personal_capsule(
      repeat('a', 121),
      null,
      'P7D'::app.filling_window,
      'P1Y'::app.opening_horizon
    );
  $$,
  'TT_VALIDATION',
  'create_personal_capsule rejects title exceeding 120 characters'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 2: start_filling transitions DRAFT -> FILLING (Req 3.2, 3.4)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

do $$
declare
  v_cap_id uuid;
begin
  select id into v_cap_id from public.capsules where title = 'Alice Diary 2030';
  perform public.start_filling(v_cap_id);
end $$;

-- 4. Status becomes FILLING and sealing_deadline is set
select results_eq(
  $$
    select status::text, sealing_deadline is not null
    from public.capsules
    where title = 'Alice Diary 2030';
  $$,
  $$ values ('FILLING', true) $$,
  'start_filling sets status to FILLING and computes sealing_deadline'
);

-- 5. Calling start_filling again fails
select throws_matching(
  $$
    select public.start_filling(
      (select id from public.capsules where title = 'Alice Diary 2030')
    );
  $$,
  'TT_STATE', -- OUTDATED EXPECTATION corrected 2026-11-23: design.md documents TT_STATE for start_filling outside DRAFT (TT_CANNOT_START_FILLING does not exist)
  'start_filling fails if capsule is already FILLING'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 3: Horizon and Visibility mutation rules (Req 3.3, 14.3)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 6. Owner can update opening horizon while FILLING
select lives_ok(
  $$
    select public.set_personal_horizon(
      (select id from public.capsules where title = 'Alice Diary 2030'),
      'P3Y'::app.opening_horizon
    );
  $$,
  'Owner can update opening horizon while FILLING'
);

-- 7. Owner can update visibility between PRIVATE and PUBLIC_ON_OPENING
select lives_ok(
  $$
    select public.set_personal_visibility(
      (select id from public.capsules where title = 'Alice Diary 2030'),
      'PUBLIC_ON_OPENING'::app.visibility,
      true -- FIXTURE CORRECTION 2026-11-23: p_confirmed = true is required by design (Req 14.3, TT_CONFIRMATION_REQUIRED otherwise)
    );
  $$,
  'Owner can update visibility to PUBLIC_ON_OPENING while FILLING'
);

-- 8. Verify updated values
select results_eq(
  $$
    select opening_horizon::text, visibility::text
    from public.capsules
    where title = 'Alice Diary 2030';
  $$,
  $$ values ('P3Y', 'PUBLIC_ON_OPENING') $$,
  'Opening horizon is P3Y and visibility is PUBLIC_ON_OPENING'
);

-- 9. Stranger cannot update horizon (Req 3.3)
select is(
  pg_temp.tt_err(
    format(
      'select public.set_personal_horizon(%L, %L::app.opening_horizon)',
      (select id from public.capsules where title = 'Alice Diary 2030'),
      'P5Y'
    ),
    'a9900000-0000-0000-0000-000000000002'::uuid
  ),
  'P0001:TT_FORBIDDEN', -- OUTDATED EXPECTATION corrected 2026-11-23: app.fail raises MESSAGE = the TT code; the call now runs as Bob (it had no caller)
  'Stranger cannot modify capsule horizon'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 4: preview_seal and seal_personal_capsule freshness guard (Req 3.5, 3.8, 5.12)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 10. preview_seal returns computed sealed_at and opens_at
select results_eq(
  $$
    select (preview->>'ok')::boolean, (preview->>'opening_horizon')
    from (
      select public.preview_seal(
        (select id from public.capsules where title = 'Alice Diary 2030')
      ) as preview
    ) sub;
  $$,
  $$ values (true, 'P3Y') $$,
  'preview_seal returns ok and current opening horizon'
);

-- 11. seal_personal_capsule with stale / wrong expected_opens_at raises TT_CONFIRMATION_STALE (Req 3.8)
select throws_matching(
  $$
    select public.seal_personal_capsule(
      (select id from public.capsules where title = 'Alice Diary 2030'),
      '2099-01-01 00:00:00+00'::timestamptz
    );
  $$,
  'TT_CONFIRMATION_STALE',
  'seal_personal_capsule rejects stale expected_opens_at'
);

-- 12. Manual seal call on a group capsule raises TT_GROUP_MANUAL_SEAL (Req 5.12)
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, demo_scope
) values (
  'c9900000-0000-0000-0000-000000000002', 'group', 'a9900000-0000-0000-0000-000000000001',
  'Group test capsule', 'FILLING', 'GROUP_PRIVATE', 'P7D', 'P30D', now() + interval '7 days', 'none'
);

select throws_matching(
  $$
    select public.seal_personal_capsule(
      'c9900000-0000-0000-0000-000000000002'::uuid,
      now() + interval '30 days'
    );
  $$,
  'TT_GROUP_MANUAL_SEAL',
  'seal_personal_capsule strictly rejects group capsule'
);

-- 13. Legitimate seal_personal_capsule with exact previewed date succeeds
select lives_ok(
  $$
    select public.seal_personal_capsule(
      (select id from public.capsules where title = 'Alice Diary 2030'),
      (public.preview_seal((select id from public.capsules where title = 'Alice Diary 2030'))->>'opens_at')::timestamptz
    );
  $$,
  'Legitimate seal_personal_capsule with exact previewed date succeeds'
);

-- 14. Capsule status is now SEALED and sealed_at is populated
select results_eq(
  $$
    select status::text, sealed_at is not null, opens_at is not null
    from public.capsules
    where title = 'Alice Diary 2030';
  $$,
  $$ values ('SEALED', true, true) $$,
  'Personal capsule is SEALED with sealed_at and opens_at set'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 5: Sealed Barrier on Contributions (Req 3.9, 3.11, 23.8)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 15. Attempting to add contribution to SEALED capsule fails
select throws_matching(
  $$
    select public.add_contribution(
      (select id from public.capsules where title = 'Alice Diary 2030'),
      'text'::app.contribution_type,
      'Post-seal reflection attempt'
    );
  $$,
  'TT_CAPSULE_SEALED',
  'add_contribution to SEALED capsule raises TT_CAPSULE_SEALED'
);

-- 16. Setting horizon after seal is rejected
select throws_matching(
  $$
    select public.set_personal_horizon(
      (select id from public.capsules where title = 'Alice Diary 2030'),
      'P1Y'::app.opening_horizon
    );
  $$,
  'TT_CAPSULE_SEALED',
  'set_personal_horizon rejected once SEALED'
);

-- 17. Setting visibility after seal is rejected
select throws_matching(
  $$
    select public.set_personal_visibility(
      (select id from public.capsules where title = 'Alice Diary 2030'),
      'PRIVATE'::app.visibility,
      true -- confirmed, so the rejection comes from the sealed barrier (TT_CAPSULE_SEALED), not from TT_CONFIRMATION_REQUIRED
    );
  $$,
  'TT_CAPSULE_SEALED',
  'set_personal_visibility rejected once SEALED'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 6: Sealed Secrecy - Payloads Unreadable By Everyone (Req 3.11, 3.20, 27.18)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- Create sandbox capsule with a contribution added before sealing
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, demo_scope, sandbox_id
) values (
  'c9900000-0000-0000-0000-000000000003', 'personal', 'a9900000-0000-0000-0000-000000000001',
  'Sealed Sandbox Diary', 'FILLING', 'PRIVATE', 'P7D', 'P30D', '2030-01-05 12:00:00+00', 'sandbox', 'b9900000-0000-0000-0000-000000000001'
);

insert into public.capsule_contributions (
  id, capsule_id, author_id, content_type, demo_scope, sandbox_id
) values (
  'e9900000-0000-0000-0000-000000000001', 'c9900000-0000-0000-0000-000000000003',
  'a9900000-0000-0000-0000-000000000001', 'text', 'sandbox', 'b9900000-0000-0000-0000-000000000001'
);

insert into public.contribution_payloads (
  contribution_id, body_text, payload_sha256, demo_scope, sandbox_id
) values (
  'e9900000-0000-0000-0000-000000000001', 'My deep secret perspective', sha256(convert_to('My deep secret perspective', 'UTF8')), 'sandbox', 'b9900000-0000-0000-0000-000000000001'
);   -- body_text replaces the nonexistent text_content; payload_sha256 is NOT NULL (the tt40 trigger recomputes it)

-- 18. Payload readable while FILLING
select is(
  app.can_read_payload('e9900000-0000-0000-0000-000000000001'::uuid),
  true,
  'can_read_payload returns true while capsule is FILLING'
);

-- Seal the capsule
update public.capsules
set
  status = 'SEALED',
  sealed_at = '2030-01-02 12:00:00+00',
  opens_at = '2030-02-01 12:00:00+00'
where id = 'c9900000-0000-0000-0000-000000000003';

-- 19. can_read_payload returns false for owner once SEALED (Req 3.11, 3.20)
select is(
  app.can_read_payload('e9900000-0000-0000-0000-000000000001'::uuid),
  false,
  'can_read_payload returns false for owner once SEALED'
);

-- 20. can_read_payload returns false for stranger
select is(
  pg_temp.tt_as(
    'a9900000-0000-0000-0000-000000000002'::uuid,
    'authenticated',
    'select app.can_read_payload(''e9900000-0000-0000-0000-000000000001''::uuid)',
    true
  )->>'can_read_payload',
  'false',
  'can_read_payload returns false for stranger once SEALED'
);

-- 21. can_read_payload returns false for admin (No table-level read path, Req 27.18)
select is(
  pg_temp.tt_as(
    'a9900000-0000-0000-0000-000000000003'::uuid,
    'authenticated',
    'select app.can_read_payload(''e9900000-0000-0000-0000-000000000001''::uuid)',
    true
  )->>'can_read_payload',
  'false',
  'can_read_payload returns false for admin once SEALED'
);

-- 22. Contribution metadata remains queryable by owner
-- FIXTURE CORRECTION (2026-11-23): the column is content_type (contribution_type does not exist), and the read now runs as the owner under RLS
-- (authenticated) instead of as the migration role, which is what the assertion claims.
select is(
  pg_temp.tt_as(
    'a9900000-0000-0000-0000-000000000001'::uuid,
    'authenticated',
    'select content_type::text as t from public.capsule_contributions where id = ''e9900000-0000-0000-0000-000000000001''',
    true
  ) ->> 't',
  'text',
  'Contribution metadata remains readable by owner when sealed'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 7: Cancellation Rules (Req 3.15, 3.16, 23.9)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- Create another draft capsule for cancellation testing
insert into public.capsules (
  id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, sealing_deadline, demo_scope
) values (
  'c9900000-0000-0000-0000-000000000004', 'personal', 'a9900000-0000-0000-0000-000000000001',
  'Draft to cancel', 'DRAFT', 'PRIVATE', 'P7D', 'P30D', null, 'none'
);

-- 23. Stranger cannot cancel capsule (Req 3.15)
select is(
  pg_temp.tt_err(
    'select public.cancel_capsule(''c9900000-0000-0000-0000-000000000004''::uuid)',
    'a9900000-0000-0000-0000-000000000002'::uuid
  ),
  'P0001:TT_FORBIDDEN', -- OUTDATED EXPECTATION corrected 2026-11-23 (see 9); the call now runs as Bob
  'Stranger cannot cancel personal capsule'
);

-- 24. Owner can cancel while DRAFT
select lives_ok(
  $$
    select public.cancel_capsule('c9900000-0000-0000-0000-000000000004'::uuid);
  $$,
  'Owner can cancel capsule while DRAFT'
);

-- 25. Status is CANCELLED
select results_eq(
  $$
    select status::text from public.capsules where id = 'c9900000-0000-0000-0000-000000000004';
  $$,
  $$ values ('CANCELLED') $$,
  'Capsule status is CANCELLED'
);

-- 26. Attempting to cancel already CANCELLED capsule raises TT_CANNOT_CANCEL
select throws_matching(
  $$
    select public.cancel_capsule('c9900000-0000-0000-0000-000000000004'::uuid);
  $$,
  'TT_CANNOT_CANCEL',
  'cancel_capsule on already CANCELLED capsule raises TT_CANNOT_CANCEL'
);

-- 27. Attempting to cancel SEALED capsule raises TT_CANNOT_CANCEL (Req 3.16)
select throws_matching(
  $$
    select public.cancel_capsule('c9900000-0000-0000-0000-000000000003'::uuid);
  $$,
  'TT_CANNOT_CANCEL',
  'cancel_capsule on SEALED capsule raises TT_CANNOT_CANCEL'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 8: Effective Status Transition (Req 23.31)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 28. Advance clock past opens_at on sandbox capsule: derived status is OPENED
update public.demo_sandboxes
set clock_at = '2030-02-02 00:00:00+00'
where id = 'b9900000-0000-0000-0000-000000000001';

select results_eq(
  $$
    -- FIXTURE CORRECTION (2026-11-23): app.capsule_state takes the capsules row (0004), not a uuid
    select (app.capsule_state(c)).status::text from public.capsules c where c.id = 'c9900000-0000-0000-0000-000000000003';
  $$,
  $$ values ('OPENED') $$,
  'Derived status becomes OPENED once clock reaches opens_at'
);

rollback;
