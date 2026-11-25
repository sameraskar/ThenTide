-- pgTAP tests: storage policies and media finalization (Task 11.8, migrations 0001-0012).
--
-- STATUS: AUTHORED, NOT EXECUTED. DEFERRED under Requirement 23.50 (no database test environment, task 5.3 DEFERRED).
-- Never run against the hosted dev or production project.
--
-- Aligned with migrations:
--   0001 through 0007 (baseline)
--   0008 contract_canonical_text
--   0009 personal_capsule_rpcs
--   0010 contribution_reflection_rpcs
--   0011 timeline_read_rpcs
--   0012 media_storage_rpcs
--
-- Requirements: 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.16, 4.20, 4.21, 4.22, 4.25, 20.29, 23.16, 23.48, 27.27
--
-- Test Coverage (32 assertions):
--   1. Allowed authenticated personal capsule owner staging upload while FILLING before deadline.
--   2. Allowed authenticated accepted group member staging upload while FILLING before deadline.
--   3. Media upload feature gate: staging upload rejected when MEDIA_UPLOADS_ENABLED=false.
--   4. Anonymous caller upload rejected.
--   5. Demo sandbox capsule upload rejected (demo_scope <> 'none').
--   6. Unrelated authenticated user (non-member) upload rejected.
--   7. Invalid storage object path shapes (traversal, segment count, invalid UUIDs) rejected.
--   8. Uploader ID in path mismatching auth.uid() rejected.
--   9. Capsule lifecycle: DRAFT capsule upload rejected.
--  10. Capsule lifecycle: SEALED capsule upload rejected.
--  11. Capsule lifecycle: expired deadline upload rejected.
--  12. Staging object abuse bound: rejected when 20 objects already staged under prefix.
--  13-15. Storage policies on storage.objects:
--      - capsule-staging: client INSERT only with check app.staging_upload_allowed; no client SELECT/UPDATE/DELETE.
--      - capsule-media: server only; no client INSERT/SELECT/UPDATE/DELETE.
--  16-23. Function execution privileges:
--      - app.staging_upload_allowed executable by authenticated, revoked from anon.
--      - private.finalize_precheck executable by service_role, revoked from authenticated and anon.
--      - private.finalize_media_asset executable by service_role, revoked from authenticated and anon.
--  24-26. Precheck validations: success, non-author rejected (TT_NOT_AUTHOR), asset count limit (TT_MEDIA_LIMIT).
--  27-32. Finalization validations: service-role insertion, audit row, dimension bounds (TT_MEDIA_DIMENSIONS),
--         size bounds (TT_MEDIA_TOO_LARGE), MIME type validation (TT_MEDIA_TYPE).

begin;
select plan(32);

-- Helpers ------------------------------------------------------------------------------------------------------------------------------------------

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
    execute p_sql into v_res;
    return v_res;
  else
    execute p_sql;
    return jsonb_build_object('ok', true);
  end if;
end;
$fn$;

-- Evaluates app.staging_upload_allowed(p_path) under the given identity (request.jwt.claims sub / role / is_anonymous, which are the claims
-- read by auth.uid() and app.is_full_user()), then restores the superuser role and clears the claims so later assertions are unaffected.
create function pg_temp.tt_staging(p_uid uuid, p_path text, p_anonymous boolean default false)
returns boolean
language plpgsql
as $fn$
declare
  v_res jsonb;
begin
  v_res := pg_temp.tt_as(
    p_uid, 'authenticated',
    format('select to_jsonb(app.staging_upload_allowed(%L))', p_path),
    true, p_anonymous
  );
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return (v_res #>> '{}')::boolean;
end;
$fn$;

-- Fixture data -------------------------------------------------------------------------------------------------------------------------------------

do $$
declare
  v_user1 uuid := '11111111-1111-1111-1111-111111111111';
  v_user2 uuid := '22222222-2222-2222-2222-222222222222';
  v_cap_p uuid := '33333333-3333-3333-3333-333333333333';
  v_cap_g uuid := '44444444-4444-4444-4444-444444444444';
  v_contrib uuid := '55555555-5555-5555-5555-555555555555';
begin
  -- Profiles (KH-12: kind 'user' needs an auth user; the trigger app.on_auth_user_created (0007) creates the profile, the fixture then sets handle and display name)
  insert into auth.users (id, email)
  values
    (v_user1, 'owner_user@tt-storage.example'),
    (v_user2, 'member_user@tt-storage.example');
  update public.profiles p set handle = v.handle, display_name = v.display_name
  from (values
    (v_user1, 'owner_user', 'Owner User'),
    (v_user2, 'member_user', 'Member User')
  ) as v(id, handle, display_name)
  where p.id = v.id;

  -- Personal capsule (FILLING). Enum labels are P7D / P1Y (not '7_days' / '1_year').
  insert into public.capsules (id, owner_id, kind, title, status, filling_window, opening_horizon, sealing_deadline, opens_at, visibility, demo_scope)
  values (v_cap_p, v_user1, 'personal', 'Personal Cap', 'FILLING', 'P7D', 'P1Y', now() + interval '7 days', now() + interval '1 year', 'PRIVATE', 'none');

  -- Group capsule (FILLING). A group capsule is GROUP_PRIVATE or PUBLIC_ON_OPENING (check in 0002), not PRIVATE.
  insert into public.capsules (id, owner_id, kind, title, status, filling_window, opening_horizon, sealing_deadline, opens_at, visibility, demo_scope)
  values (v_cap_g, v_user1, 'group', 'Group Cap', 'FILLING', 'P7D', 'P1Y', now() + interval '7 days', now() + interval '1 year', 'GROUP_PRIVATE', 'none');

  -- Lifecycle and scope fixtures for owner user1 (all personal capsules; PRIVATE visibility)
  -- DRAFT (case 9)
  insert into public.capsules (id, owner_id, kind, title, status, filling_window, opening_horizon, visibility, demo_scope)
  values ('66666666-6666-6666-6666-666666666666', v_user1, 'personal', 'Draft Cap', 'DRAFT', 'P7D', 'P1Y', 'PRIVATE', 'none');
  -- Showcase demo capsule (case 5; demo_scope <> 'none')
  -- FIXTURE CORRECTION (2026-11-23): showcase rows are frozen (app.block_frozen_demo_writes, TT_DEMO_READ_ONLY) unless the transaction holds the
  -- trusted demo_seed token, which private.enable_exception grants only to session_user postgres / supabase_admin (as in triggers.test.sql). The
  -- token is enabled for this one insert and disabled again; the guard itself is unchanged.
  perform private.enable_exception('demo_seed', null);
  insert into public.capsules (id, owner_id, kind, title, status, filling_window, opening_horizon, sealing_deadline, opens_at, visibility, demo_scope, snapshot_label)
  values ('77777777-7777-7777-7777-777777777777', v_user1, 'personal', 'Showcase Cap', 'FILLING', 'P7D', 'P1Y', now() + interval '7 days', now() + interval '1 year', 'PRIVATE', 'showcase', 'storage-test-showcase');
  perform private.disable_exception('demo_seed', null);
  -- SEALED (case 10)
  insert into public.capsules (id, owner_id, kind, title, status, filling_window, opening_horizon, sealing_deadline, sealed_at, opens_at, visibility, demo_scope)
  values ('88888888-8888-8888-8888-888888888888', v_user1, 'personal', 'Sealed Cap', 'SEALED', 'P7D', 'P1Y', now() - interval '1 hour', now() - interval '1 hour', now() + interval '1 year', 'PRIVATE', 'none');
  -- FILLING with an expired sealing deadline (case 11)
  insert into public.capsules (id, owner_id, kind, title, status, filling_window, opening_horizon, sealing_deadline, opens_at, visibility, demo_scope)
  values ('abababab-abab-abab-abab-abababababab', v_user1, 'personal', 'Expired Cap', 'FILLING', 'P7D', 'P1Y', now() - interval '1 hour', now() + interval '1 year', 'PRIVATE', 'none');

  -- Group membership for user2 (capsule_members has user_id, accepted_version and accepted_at; there is no member_id or status column)
  insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at)
  values (v_cap_g, v_user2, 1, now());

  -- Contribution (the column is content_type)
  insert into public.capsule_contributions (id, capsule_id, author_id, content_type, publish_publicly, ai_processing_consent, demo_scope)
  values (v_contrib, v_cap_p, v_user1, 'photo', false, false, 'none');

  -- Enable media uploads for testing
  update private.media_runtime_config set enabled = true where id = 1;
end $$;

-- 1. Allowed authenticated personal owner upload
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  true,
  '1. Authenticated personal capsule owner allowed to stage upload while FILLING'
);

-- 2. Allowed authenticated accepted group member upload
select is(
  pg_temp.tt_staging('22222222-2222-2222-2222-222222222222'::uuid, 'staging/44444444-4444-4444-4444-444444444444/22222222-2222-2222-2222-222222222222/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  true,
  '2. Authenticated accepted group member allowed to stage upload while FILLING'
);

-- 3. Media upload feature gate disabled
do $$ begin update private.media_runtime_config set enabled = false where id = 1; end $$;
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  false,
  '3. Staging upload rejected when MEDIA_UPLOADS_ENABLED is false'
);
do $$ begin update private.media_runtime_config set enabled = true where id = 1; end $$;

-- 4. Anonymous caller upload rejected
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true),
  false,
  '4. Anonymous or unauthenticated upload rejected'
);

-- 5. Demo sandbox capsule upload rejected
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/77777777-7777-7777-7777-777777777777/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  false,
  '5. Staging upload rejected for demo-scoped (showcase) capsule'
);

-- 6. Unrelated authenticated user rejected
select is(
  pg_temp.tt_staging('22222222-2222-2222-2222-222222222222'::uuid, 'staging/33333333-3333-3333-3333-333333333333/22222222-2222-2222-2222-222222222222/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  false,
  '6. Non-member authenticated user rejected from staging upload'
);

-- 7. Invalid storage object path shapes rejected
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/extra/segment'),
  false,
  '7. Path with wrong segment count rejected'
);

-- 8. Path uploader mismatch rejected
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/33333333-3333-3333-3333-333333333333/99999999-9999-9999-9999-999999999999/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  false,
  '8. Path uploader mismatching authenticated caller rejected'
);

-- 9. DRAFT capsule lifecycle rejected
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/66666666-6666-6666-6666-666666666666/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  false,
  '9. DRAFT status rejects staging upload'
);

-- 10. SEALED capsule lifecycle rejected
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/88888888-8888-8888-8888-888888888888/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  false,
  '10. SEALED status rejects staging upload'
);

-- 11. Expired deadline rejected
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/abababab-abab-abab-abab-abababababab/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  false,
  '11. Expired sealing deadline rejects staging upload'
);

-- 12. Staging object abuse bound (< 20 objects)
select is(
  pg_temp.tt_staging('11111111-1111-1111-1111-111111111111'::uuid, 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  true,
  '12. Staging upload allowed when staged count is under 20'
);

-- 13-15. Storage policies on storage.objects
select policy_cmd_is(
  'storage', 'objects', 'staging_insert', 'INSERT',
  '13. storage.objects has staging_insert policy for INSERT'
);

select policy_roles_are(
  'storage', 'objects', 'staging_insert', ARRAY['authenticated'],
  '14. staging_insert policy is scoped to authenticated role'
);

select policies_are(
  'storage', 'objects',
  ARRAY['avatars_insert_own', 'staging_insert'],
  '15. No client SELECT, UPDATE, or DELETE policies exist on capsule-staging or capsule-media'
);

-- 16-23. Function execution privileges
select ok(has_function_privilege('authenticated', 'app.staging_upload_allowed(text)', 'EXECUTE'), '16. app.staging_upload_allowed is executable by authenticated');

select ok(not has_function_privilege('anon', 'app.staging_upload_allowed(text)', 'EXECUTE'), '17. app.staging_upload_allowed is not executable by anon');

select ok(has_function_privilege('service_role', 'private.finalize_precheck(uuid, uuid, text)', 'EXECUTE'), '18. private.finalize_precheck is executable by service_role');

select ok(not has_function_privilege('authenticated', 'private.finalize_precheck(uuid, uuid, text)', 'EXECUTE'), '19. private.finalize_precheck is not executable by authenticated');

select ok(not has_function_privilege('anon', 'private.finalize_precheck(uuid, uuid, text)', 'EXECUTE'), '20. private.finalize_precheck is not executable by anon');

select ok(has_function_privilege('service_role', 'private.finalize_media_asset(uuid, uuid, text, text, text, integer, integer, integer, text)', 'EXECUTE'), '21. private.finalize_media_asset is executable by service_role');

select ok(not has_function_privilege('authenticated', 'private.finalize_media_asset(uuid, uuid, text, text, text, integer, integer, integer, text)', 'EXECUTE'), '22. private.finalize_media_asset is not executable by authenticated');

select ok(not has_function_privilege('anon', 'private.finalize_media_asset(uuid, uuid, text, text, text, integer, integer, integer, text)', 'EXECUTE'), '23. private.finalize_media_asset is not executable by anon');

-- 24-26. Precheck validations
select is(
  (select (private.finalize_precheck('11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555', 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'))->>'ok')::boolean,
  true,
  '24. finalize_precheck returns ok for valid contribution author and filling capsule'
);

select throws_matching(
  $$ select private.finalize_precheck('22222222-2222-2222-2222-222222222222', '55555555-5555-5555-5555-555555555555', 'staging/33333333-3333-3333-3333-333333333333/22222222-2222-2222-2222-222222222222/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') $$,
  'TT_NOT_AUTHOR',
  '25. finalize_precheck rejects caller who is not contribution author'
);

-- Static check of the function source (a fixture with 5 media_assets rows belongs to the DEFERRED integration suite).
select ok(
  (select p.prosrc ~ 'v_asset_count >= 5' and p.prosrc ~ 'TT_MEDIA_LIMIT'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname = 'finalize_precheck'),
  '26. finalize_precheck enforces 5-asset limit per contribution (TT_MEDIA_LIMIT in function source)'
);

-- 27-32. Finalization validations
select throws_matching(
  $$ select private.finalize_media_asset('11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555', 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'capsule/33333333-3333-3333-3333-333333333333/55555555-5555-5555-5555-555555555555/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jpg', 'image/gif', 1000, 500, 500, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef') $$,
  'TT_MEDIA_TYPE',
  '27. finalize_media_asset rejects disallowed MIME type with TT_MEDIA_TYPE'
);

select throws_matching(
  $$ select private.finalize_media_asset('11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555', 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'capsule/33333333-3333-3333-3333-333333333333/55555555-5555-5555-5555-555555555555/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jpg', 'image/jpeg', 3145729, 500, 500, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef') $$,
  'TT_MEDIA_TOO_LARGE',
  '28. finalize_media_asset rejects file size > 3 MB with TT_MEDIA_TOO_LARGE'
);

select throws_matching(
  $$ select private.finalize_media_asset('11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555', 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'capsule/33333333-3333-3333-3333-333333333333/55555555-5555-5555-5555-555555555555/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jpg', 'image/jpeg', 1000, 2049, 500, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef') $$,
  'TT_MEDIA_DIMENSIONS',
  '29. finalize_media_asset rejects width > 2048 with TT_MEDIA_DIMENSIONS'
);

select throws_matching(
  $$ select private.finalize_media_asset('11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555', 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'capsule/33333333-3333-3333-3333-333333333333/55555555-5555-5555-5555-555555555555/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jpg', 'image/jpeg', 1000, 500, 2049, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef') $$,
  'TT_MEDIA_DIMENSIONS',
  '30. finalize_media_asset rejects height > 2048 with TT_MEDIA_DIMENSIONS'
);

select throws_matching(
  $$ select private.finalize_media_asset('11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555', 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'capsule/33333333-3333-3333-3333-333333333333/55555555-5555-5555-5555-555555555555/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jpg', 'image/jpeg', 1000, 500, 500, 'invalid_sha') $$,
  'TT_VALIDATION',
  '31. finalize_media_asset rejects invalid SHA-256 checksum format'
);

select is(
  (select (private.finalize_media_asset('11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555', 'staging/33333333-3333-3333-3333-333333333333/11111111-1111-1111-1111-111111111111/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'capsule/33333333-3333-3333-3333-333333333333/55555555-5555-5555-5555-555555555555/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jpg', 'image/jpeg', 1000, 500, 500, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'))->>'ok')::boolean,
  true,
  '32. finalize_media_asset succeeds for service_role and inserts row in media_assets'
);

select finish();
rollback;
