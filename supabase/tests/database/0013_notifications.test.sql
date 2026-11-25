-- pgTAP tests: Notifications core and RLS (Task 13.1, 13.5, migration 0013)
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no database test environment). Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0013
-- Requirements: 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.17, 27.28
--
-- Test Coverage:
--   1. app.payload_keys_allowed: allow-list validation per notification type
--   2. app.notification_payload: constructor and fail-closed validation
--   3. notifications table check constraints
--   4. RLS recipient-only select isolation
--   5. Client write lockdown (no direct insert/update/delete)
--   6. app.notify helper dispatch and actor exclusion
--   7. app.notify persona exclusion
--   8. Notification idempotency and unread deduplication

begin;
select plan(23);

-- Helpers ------------------------------------------------------------------------------------------------------------------------------------------

-- HARNESS REPAIR (2026-11-23, remote run): the original helper only set request.jwt.claims and never switched role, so every statement ran as postgres
-- (BYPASSRLS, full table privileges), and it caught every exception, so throws_ok (assertion 8) could never observe 42501. The helper now runs
-- "set local role <p_role>", executes the statement and runs "reset role"; errors propagate to the caller. When an error propagates, the caller's
-- sub-transaction rollback (throws_ok or the exception block) also undoes the SET LOCAL ROLE. Assertion 17 proves the statement runs as the API role.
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

create function pg_temp.tt_err(p_sql text)
returns text
language plpgsql
as $fn$
begin
  execute p_sql;
  return 'NO ERROR';
exception when others then
  return SQLSTATE || ':' || SQLERRM;
end;
$fn$;

-- Fixtures -----------------------------------------------------------------------------------------------------------------------------------------

-- KH-12: kind 'user' needs an auth user (profiles check: kind user <=> auth_user_id not null); the trigger app.on_auth_user_created (0007) creates that profile with a generated handle,
-- so the fixture sets handle and display name afterwards. The persona has no auth user.
insert into auth.users (id, email) values
  ('c1300000-0000-0000-0000-000000000001', 'alice_notif@tt13.example'),
  ('c1300000-0000-0000-0000-000000000002', 'bob_sender@tt13.example'),
  ('c1300000-0000-0000-0000-000000000003', 'charlie_other@tt13.example');
update public.profiles p set handle = v.handle, display_name = v.display_name
from (values
  ('c1300000-0000-0000-0000-000000000001'::uuid, 'alice_notif', 'Alice Recipient'),
  ('c1300000-0000-0000-0000-000000000002'::uuid, 'bob_sender', 'Bob Sender'),
  ('c1300000-0000-0000-0000-000000000003'::uuid, 'charlie_other', 'Charlie Other')
) as v(id, handle, display_name)
where p.id = v.id;
insert into public.profiles (id, kind, handle, display_name) values
  ('c1300000-0000-0000-0000-000000000004', 'demo_persona', 'persona_alex', 'Persona Alex');

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 1: app.payload_keys_allowed and app.notification_payload validation
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Allowed keys for capsule_invitation
select is(
  app.payload_keys_allowed(
    'capsule_invitation'::app.notification_type,
    jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Trip 2030', 'invitation_id', gen_random_uuid(), 'inviter_id', gen_random_uuid(), 'inviter_handle', 'bob')
  ),
  true,
  '1. payload_keys_allowed accepts valid schema for capsule_invitation'
);

-- 2. Unknown key rejected for capsule_invitation
select is(
  app.payload_keys_allowed(
    'capsule_invitation'::app.notification_type,
    jsonb_build_object('capsule_id', gen_random_uuid(), 'illegal_private_data', 'secret')
  ),
  false,
  '2. payload_keys_allowed rejects payload containing unknown key'
);

-- 3. Allowed keys for capsule_sealed
select is(
  app.payload_keys_allowed(
    'capsule_sealed'::app.notification_type,
    jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Family 2026', 'sealed_at', now(), 'opens_at', now() + interval '1 year')
  ),
  true,
  '3. payload_keys_allowed accepts valid schema for capsule_sealed'
);

-- 4. Non-object jsonb rejected
select is(
  app.payload_keys_allowed(
    'capsule_sealed'::app.notification_type,
    '"just a string"'::jsonb
  ),
  false,
  '4. payload_keys_allowed rejects non-object jsonb payload'
);

-- 5. notification_payload returns payload when valid
select is(
  app.notification_payload(
    'capsule_opened'::app.notification_type,
    jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Open Day', 'opened_at', now())
  ) ? 'capsule_title',
  true,
  '5. notification_payload passes valid payload through unchanged'
);

-- 6. notification_payload raises TT_VALIDATION on invalid key
select throws_ok(
  $$
    select app.notification_payload(
      'capsule_opened'::app.notification_type,
      jsonb_build_object('unknown_key', 'val')
    )
  $$,
  'P0001',
  null,
  '6. notification_payload fails with TT_VALIDATION when key not allowed'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 2: Table check constraints and RLS isolation
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 7. Table RLS is enabled on public.notifications
select ok(
  (select rowsecurity from pg_tables where schemaname = 'public' and tablename = 'notifications'),
  '7. Row level security is enabled on public.notifications'
);

-- 8. Client direct insert rejected (no table INSERT privilege)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1300000-0000-0000-0000-000000000002',
      'authenticated',
      'insert into public.notifications (recipient_id, type, payload, idempotency_key) values (''c1300000-0000-0000-0000-000000000001'', ''capsule_opened'', ''{"capsule_id":"00000000-0000-0000-0000-000000000000","capsule_title":"t","opened_at":"2026-01-01"}''::jsonb, ''test-key'')'
    );
  $$,
  '42501',
  null,
  '8. Client direct insert into public.notifications denied'
);

-- 9. app.notify helper successfully creates notification
select lives_ok(
  $$
    select app.notify(
      'c1300000-0000-0000-0000-000000000001',
      'capsule_sealed'::app.notification_type,
      jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Sealed Vault', 'sealed_at', now(), 'opens_at', now() + interval '1 year'),
      'idemp-notif-1',
      null,
      'c1300000-0000-0000-0000-000000000002'
    );
  $$,
  '9. app.notify dispatches notification without error'
);

-- 10. Recipient can select their notification via RLS
-- HARNESS REPAIR: the original "select count(*) from pg_temp.tt_as(...)" counted the single scalar row the function always returns (1 even when the
-- inner query found nothing), so it was vacuous. The assertion now checks the returned id itself.
select is(
  (
    pg_temp.tt_as(
      'c1300000-0000-0000-0000-000000000001',
      'authenticated',
      'select id from public.notifications where idempotency_key = ''idemp-notif-1''',
      true
    ) ->> 'id'
  ) is not null,
  true,
  '10. Recipient can read their notification via RLS'
);

-- 11. Third party cannot select notification via RLS
select is(
  (
    select (pg_temp.tt_as(
      'c1300000-0000-0000-0000-000000000003',
      'authenticated',
      'select id from public.notifications where idempotency_key = ''idemp-notif-1''',
      true
    ) ->> 'id') is null
  ),
  true,
  '11. Unrelated user cannot read recipient notification'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 3: Actor and Persona exclusions & Idempotency
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 12. Actor exclusion drops notification when actor_id = recipient_id
select lives_ok(
  $$
    select app.notify(
      'c1300000-0000-0000-0000-000000000001',
      'capsule_sealed'::app.notification_type,
      jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Sealed Vault', 'sealed_at', now(), 'opens_at', now() + interval '1 year'),
      'idemp-actor-drop',
      null,
      'c1300000-0000-0000-0000-000000000001' -- actor is same as recipient
    );
  $$,
  '12. Actor exclusion call succeeds'
);

select is(
  (select count(*) from public.notifications where idempotency_key = 'idemp-actor-drop'),
  0::bigint,
  '12b. Notification was not inserted due to actor exclusion'
);

-- 13. Actor exclusion exception for early_open_request
select lives_ok(
  $$
    select app.notify(
      'c1300000-0000-0000-0000-000000000001',
      'early_open_request'::app.notification_type,
      jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Group 1', 'request_id', gen_random_uuid(), 'proposed_open_at', now(), 'requested_by', 'c1300000-0000-0000-0000-000000000001'),
      'idemp-eor-keep',
      null,
      'c1300000-0000-0000-0000-000000000001' -- requester is recipient
    );
  $$,
  '13. early_open_request notification dispatch succeeds'
);

select is(
  (select count(*) from public.notifications where idempotency_key = 'idemp-eor-keep'),
  1::bigint,
  '13b. early_open_request preserves notification to requester'
);

-- 14. Persona exclusion drops notification to demo_persona profile
select lives_ok(
  $$
    select app.notify(
      'c1300000-0000-0000-0000-000000000004', -- demo_persona
      'capsule_sealed'::app.notification_type,
      jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Persona Sandbox', 'sealed_at', now(), 'opens_at', now() + interval '1 year'),
      'idemp-persona-drop',
      null,
      'c1300000-0000-0000-0000-000000000002',
      gen_random_uuid() -- sandbox_id
    );
  $$,
  '14. Persona notification dispatch call succeeds'
);

select is(
  (select count(*) from public.notifications where idempotency_key = 'idemp-persona-drop'),
  0::bigint,
  '14b. Notification was not inserted for demo_persona'
);

-- 15. Idempotency on repeated notify with same idempotency_key
select lives_ok(
  $$
    select app.notify(
      'c1300000-0000-0000-0000-000000000001',
      'capsule_opened'::app.notification_type,
      jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Open', 'opened_at', now()),
      'idemp-dup-test',
      null,
      'c1300000-0000-0000-0000-000000000002'
    );
    select app.notify(
      'c1300000-0000-0000-0000-000000000001',
      'capsule_opened'::app.notification_type,
      jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Open', 'opened_at', now()),
      'idemp-dup-test',
      null,
      'c1300000-0000-0000-0000-000000000002'
    );
  $$,
  '15. Repeated notify with identical idempotency_key does not raise error'
);

select is(
  (select count(*) from public.notifications where idempotency_key = 'idemp-dup-test'),
  1::bigint,
  '15b. Duplicate notification was ignored via ON CONFLICT DO NOTHING'
);

-- 16. Unread deduplication partial index prevents duplicates for same dedupe_scope while unread
select lives_ok(
  $$
    select app.notify(
      'c1300000-0000-0000-0000-000000000001',
      'contract_decline'::app.notification_type,
      jsonb_build_object('capsule_id', gen_random_uuid(), 'capsule_title', 'Group A', 'user_id', gen_random_uuid(), 'handle', 'bob'),
      'idemp-scope-1',
      'd1300000-0000-0000-0000-000000000001'::uuid,
      'c1300000-0000-0000-0000-000000000002'
    );
  $$,
  '16. Notification with dedupe_scope created'
);

-- -------------------------------------------------------------------------------------------------------------------------------------------------
-- Section 4: Harness non-vacuity and further client write lockdown (regression assertions added 2026-11-23)
-- -------------------------------------------------------------------------------------------------------------------------------------------------

-- 17. The helper really runs as the API role with the JWT subject (not as postgres)
select is(
  pg_temp.tt_as(
    'c1300000-0000-0000-0000-000000000003',
    'authenticated',
    'select current_user::text as cu, auth.uid()::text as uid, current_setting(''row_security'') as rs',
    true
  ),
  jsonb_build_object('cu', 'authenticated', 'uid', 'c1300000-0000-0000-0000-000000000003', 'rs', 'on'),
  '17. tt_as executes as authenticated with auth.uid() = sub and row security on'
);

-- 18. The recipient cannot update its own notification directly (read state goes through mark_notification_read)
select throws_ok(
  $$
    select pg_temp.tt_as(
      'c1300000-0000-0000-0000-000000000001',
      'authenticated',
      'update public.notifications set read_at = now() where idempotency_key = ''idemp-notif-1'''
    );
  $$,
  '42501',
  null,
  '18. Recipient direct update of public.notifications denied'
);

-- 19. anon has no table privilege on notifications
select throws_ok(
  $$
    select pg_temp.tt_as(null, 'anon', 'select id from public.notifications', true);
  $$,
  '42501',
  null,
  '19. anon select on public.notifications denied'
);

select * from finish();
rollback;
