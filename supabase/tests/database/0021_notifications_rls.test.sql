-- pgTAP tests: Notifications RLS, access control, mark read, unread counts, and idempotency (Task 21.6)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0024
-- Requirements: 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.9, 16.10, 16.11, 16.12, 16.17, 23.16, 27.28
--
-- Test Coverage:
--   1. Authenticated recipient can read own notifications through RLS (Req 16.6)
--   2. Unauthorized user cannot read another user's notifications through RLS (Req 16.6, 27.28)
--   3. Anonymous visitor cannot read any notifications (Req 27.28)
--   4. mark_notification_read succeeds on own notification and sets read_at (Req 16.9)
--   5. mark_notification_read rejected when targeting another user's notification (TT_NOT_FOUND, Req 16.6)
--   6. count_unread_notifications returns accurate count for caller and ignores other users' unread rows (Req 16.12)
--   7. Direct client INSERT on public.notifications is prohibited (Req 27.2)
--   8. Direct client UPDATE on public.notifications is prohibited (Req 16.7, 27.2)
--   (plan corrected 2026-11-22 from 10 to 9, the number of assertions in this file; items 9 and 10 below are NOT authored here. KH-11 trigger behaviour is in 0032_schema_remediation.test.sql.)
--   9. Unique idempotency key prevents duplicate delivery (Req 16.3, 16.17)
--  10. Partial unique index dedupe_scope prevents duplicate unread notifications (Req 16.17)

begin;
select plan(9);

-- Helpers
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
  v_txt text;
begin
  if p_role is not null then
    v_claims := jsonb_build_object('role', p_role);
  end if;
  if p_uid is not null then
    v_claims := v_claims || jsonb_build_object('sub', p_uid::text);
  end if;
  perform set_config('request.jwt.claims', v_claims::text, true);
  execute format('set local role %I', coalesce(p_role, 'anon'));

  -- HARNESS REPAIR (2026-11-23, remote run):
  --  * The role and claims are reset after a successful call. Before, SET LOCAL ROLE outlived the call, so the next call of this helper was made by
  --    authenticated, which has no EXECUTE on a pg_temp function (0001 revokes the implicit PUBLIC EXECUTE): "42501 permission denied for function
  --    tt_as". No grant is added; on an error the caller's sub-transaction rollback restores role and claims.
  --  * The single text value is returned as a one-element jsonb array, so the assertions' "->> 0" reads it (a jsonb scalar has no element 0).
  if p_returns then
    execute p_sql into v_txt;
    v_res := jsonb_build_array(v_txt);
  else
    execute p_sql;
  end if;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end;
$fn$;

-- Fixtures
do $$
declare
  v_u1 uuid := '33333333-0000-0000-0000-000000000001'::uuid;
  v_u2 uuid := '33333333-0000-0000-0000-000000000002'::uuid;
  v_cap_id uuid := '44444444-0000-0000-0000-000000000001'::uuid;
  v_notif1 uuid := '55555555-0000-0000-0000-000000000001'::uuid;
  v_notif2 uuid := '55555555-0000-0000-0000-000000000002'::uuid;
begin
  -- Profiles: kind 'user' needs an auth user (check in 0002); the trigger app.on_auth_user_created (0007) creates the profile with a generated handle,
  -- so the fixture sets handle and display name afterwards (an INSERT of the same id would be a duplicate-key error).
  insert into auth.users (id, email)
  values (v_u1, 'notif1@test.com'), (v_u2, 'notif2@test.com');
  update public.profiles p set handle = v.handle, display_name = v.display_name
  from (values
    (v_u1, 'notif_user1', 'Notif User 1'),
    (v_u2, 'notif_user2', 'Notif User 2')
  ) as v(id, handle, display_name)
  where p.id = v.id;

  -- Capsule for payload references (the column is sealing_deadline; filling_window and opening_horizon are NOT NULL)
  insert into public.capsules (id, owner_id, kind, title, visibility, filling_window, opening_horizon, status, filling_started_at, sealing_deadline)
  values
    (v_cap_id, v_u1, 'personal', 'Test Capsule', 'PRIVATE', 'P7D', 'P30D', 'FILLING', now(), now() + interval '7 days');

  -- Notifications
  insert into public.notifications (id, recipient_id, type, payload, idempotency_key, dedupe_scope)
  values
    (v_notif1, v_u1, 'capsule_sealed', jsonb_build_object('capsule_id', v_cap_id, 'capsule_title', 'Test Capsule', 'sealed_at', now(), 'opens_at', now() + interval '30 days'), 'key-u1-1', v_cap_id),
    (v_notif2, v_u2, 'capsule_sealed', jsonb_build_object('capsule_id', v_cap_id, 'capsule_title', 'Test Capsule', 'sealed_at', now(), 'opens_at', now() + interval '30 days'), 'key-u2-1', v_cap_id);
end $$;

-- Test 1: User 1 reads own notifications
select is(
  (
    select pg_temp.tt_as('33333333-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select count(*)::text from public.notifications', true
    )->>0
  ),
  '1',
  '1. Authenticated recipient can read own notifications'
);

-- Test 2: User 2 cannot read User 1's notifications
select is(
  (
    select pg_temp.tt_as('33333333-0000-0000-0000-000000000002'::uuid, 'authenticated',
      'select count(*)::text from public.notifications where id = ''55555555-0000-0000-0000-000000000001''::uuid', true
    )->>0
  ),
  '0',
  '2. User cannot read another user''s notification'
);

-- Test 3: Anonymous cannot read notifications
-- OUTDATED EXPECTATION corrected 2026-11-23: anon has no table privilege on public.notifications at all (0013 grants SELECT to authenticated only),
-- so the read is refused with 42501 instead of returning a count of 0. The assertion keeps its meaning (anon reads nothing) at the stricter level.
select throws_ok(
  $$
    select pg_temp.tt_as(null, 'anon',
      'select count(*)::text from public.notifications', true
    )
  $$,
  '42501',
  null,
  '3. Anonymous caller cannot read any notifications'
);

-- Test 4: mark_notification_read succeeds on own notification
select lives_ok(
  $$
    select pg_temp.tt_as('33333333-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.mark_notification_read(''55555555-0000-0000-0000-000000000001''::uuid)'
    )
  $$,
  '4. mark_notification_read succeeds on own notification'
);

-- Test 5: mark_notification_read on another user's notification is rejected with TT_NOT_FOUND
select throws_matching(
  $$
    select pg_temp.tt_as('33333333-0000-0000-0000-000000000002'::uuid, 'authenticated',
      'select public.mark_notification_read(''55555555-0000-0000-0000-000000000001''::uuid)'
    )
  $$,
  'TT_NOT_FOUND',
  '5. mark_notification_read rejected for another user''s notification'
);

-- Test 6: count_unread_notifications returns accurate count
-- User 1 marked notif1 as read, so count is 0; User 2 not marked, so count is 1
select is(
  (
    select pg_temp.tt_as('33333333-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'select public.count_unread_notifications()::text', true
    )->>0
  ),
  '0',
  '6a. User 1 unread count is 0 after mark_read'
);

select is(
  (
    select pg_temp.tt_as('33333333-0000-0000-0000-000000000002'::uuid, 'authenticated',
      'select public.count_unread_notifications()::text', true
    )->>0
  ),
  '1',
  '6b. User 2 unread count is 1'
);

-- Test 7: Direct client INSERT is prohibited
select throws_matching(
  $$
    select pg_temp.tt_as('33333333-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'insert into public.notifications (recipient_id, type, payload, idempotency_key) values (''33333333-0000-0000-0000-000000000001''::uuid, ''capsule_opened'', ''{}''::jsonb, ''test'')'
    )
  $$,
  'permission denied',
  '7. Direct client INSERT on public.notifications is prohibited'
);

-- Test 8: Direct client UPDATE is prohibited
select throws_matching(
  $$
    select pg_temp.tt_as('33333333-0000-0000-0000-000000000001'::uuid, 'authenticated',
      'update public.notifications set type = ''capsule_opened'' where id = ''55555555-0000-0000-0000-000000000001''::uuid'
    )
  $$,
  'permission denied',
  '8. Direct client UPDATE on public.notifications is prohibited'
);

select * from finish();
rollback;
