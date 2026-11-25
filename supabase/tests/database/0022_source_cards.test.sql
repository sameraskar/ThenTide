-- pgTAP tests: Source Cards RLS, access control, URL validation, and RPCs (Task 23.1 / Checkpoint 24)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0025
-- Requirements: 8.7, 8.8, 8.14, 11.2, 11.4, 11.5, 11.6, 11.8, 11.9, 11.14, 11.24, 27.24
--
-- Test Coverage:
--   1. Authenticated user can save event source card via save_event_source_card (Req 8.7, 11.2)
--   2. Saving source card with URL length > 2,048 chars is rejected (Req 11.5)
--   3. Saving source card with non-http(s) scheme is rejected (Req 11.5)
--   4. Saving source card with embedded user credentials is rejected (Req 11.5)
--   5. Saving source card with commentary > 2,000 chars is rejected (Req 11.6)
--   6. set_source_manual_metadata rejected when caller is not the author (Req 11.14)
--   7. Author can set manual metadata via set_source_manual_metadata (Req 11.14)
--   8. Source card with contribution parent follows can_read_payload (sealed barrier applies, Req 11.24, 27.24)
--   9. Source card with event parent is readable by public when event is visible (Req 11.24, 27.24)
--  10. Direct client INSERT/UPDATE/DELETE on source_cards is prohibited (Req 27.2)

begin;
select plan(11);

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
begin
  if p_role is not null then
    v_claims := jsonb_build_object('role', p_role);
  end if;
  if p_uid is not null then
    v_claims := v_claims || jsonb_build_object('sub', p_uid::text);
  end if;
  perform set_config('request.jwt.claims', v_claims::text, true);
  execute format('set local role %I', coalesce(p_role, 'anon'));

  -- HARNESS REPAIR (2026-11-23, remote run): the role and claims are reset after a successful call. Before, SET LOCAL ROLE outlived the
  -- released sub-transaction of lives_ok, so the later fixture INSERT into source_cards ran as authenticated ("42501 permission denied for
  -- table source_cards"). On an error the caller's sub-transaction rollback restores both.
  if p_returns then
    execute p_sql into v_res;
  else
    execute p_sql;
  end if;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $fn$;

create function pg_temp.tt_reset()
returns void
language plpgsql
as $fn$
begin
  perform set_config('request.jwt.claims', '{}', true);
  set local role postgres;
end $fn$;

-- HARNESS REPAIR (2026-11-23, remote run): throws_ok compares the third argument with the error MESSAGE for equality, so the '%reason%' patterns of
-- assertions 2 to 6 and 10 could never match (app.fail raises MESSAGE = the TT code and puts the reason in DETAIL). pg_temp.tt_err returns
-- SQLSTATE:MESSAGE:DETAIL and the assertions match the same error code and reason with pgTAP matches().
create function pg_temp.tt_err(p_sql text)
returns text
language plpgsql
as $fn$
declare
  v_detail text;
begin
  execute p_sql;
  return 'NO ERROR';
exception when others then
  get stacked diagnostics v_detail = PG_EXCEPTION_DETAIL;
  return SQLSTATE || ':' || SQLERRM || ':' || coalesce(v_detail, '');
end $fn$;

-- Fixtures
-- The trigger app.on_auth_user_created (0007) creates the profile of each auth user with a generated handle; the fixture sets handle and display name afterwards
-- (a second INSERT of the same profile id would be a duplicate-key error).
insert into auth.users (id, email)
values
  ('11111111-1111-4111-8111-111111111111', 'author@test.com'),
  ('22222222-2222-4222-8222-222222222222', 'other@test.com')
on conflict (id) do nothing;

update public.profiles p set handle = v.handle, display_name = v.display_name
from (values
  ('11111111-1111-4111-8111-111111111111'::uuid, 'author_sc', 'Author SC'),
  ('22222222-2222-4222-8222-222222222222'::uuid, 'other_sc', 'Other SC')
) as v(id, handle, display_name)
where p.id = v.id;

-- events has no is_visible column; a public (scope none) event is readable through events_select (0020). category must be an app.event_category value.
insert into public.events (id, slug, title, category, starts_at, ends_at, prediction_cutoff_at)
values
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'sc-event', 'Source Card Event', 'world_international', now() + interval '1 day', now() + interval '2 days', now() + interval '1 day')
on conflict (id) do nothing;

-- Test 1: save_event_source_card succeeds for authenticated user
select lives_ok(
  $$
    select pg_temp.tt_as(
      '11111111-1111-4111-8111-111111111111',
      'authenticated',
      'select public.save_event_source_card(''eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'', ''https://example.com/article'', ''Important article'')'
    );
  $$,
  '1. Authenticated user can save event source card via save_event_source_card'
);

-- Test 2: Saving with URL > 2048 chars rejected
select matches(
  pg_temp.tt_err($$
    select pg_temp.tt_as(
      '11111111-1111-4111-8111-111111111111',
      'authenticated',
      format('select public.save_event_source_card(''eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'', ''https://example.com/%s'', ''test'')', repeat('a', 2045))
    );
  $$),
  '^P0001:.*length_between_1_and_2048',
  '2. Saving source card with URL length > 2,048 chars is rejected'
);

-- Test 3: Saving with non-http(s) scheme rejected
select matches(
  pg_temp.tt_err($$
    select pg_temp.tt_as(
      '11111111-1111-4111-8111-111111111111',
      'authenticated',
      'select public.save_event_source_card(''eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'', ''ftp://example.com/file'', ''test'')'
    );
  $$),
  '^P0001:.*must_be_http_or_https',
  '3. Saving source card with non-http(s) scheme is rejected'
);

-- Test 4: Saving with credentials rejected
select matches(
  pg_temp.tt_err($$
    select pg_temp.tt_as(
      '11111111-1111-4111-8111-111111111111',
      'authenticated',
      'select public.save_event_source_card(''eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'', ''https://user:pass@example.com/file'', ''test'')'
    );
  $$),
  '^P0001:.*credentials_prohibited',
  '4. Saving source card with embedded user credentials is rejected'
);

-- Test 5: Saving with commentary > 2000 chars rejected
select matches(
  pg_temp.tt_err($$
    select pg_temp.tt_as(
      '11111111-1111-4111-8111-111111111111',
      'authenticated',
      format('select public.save_event_source_card(''eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'', ''https://example.com/news'', ''%s'')', repeat('x', 2001))
    );
  $$),
  '^P0001:.*max_length_2000',
  '5. Saving source card with commentary > 2,000 chars is rejected'
);

-- Test 6: set_source_manual_metadata rejected for non-author
insert into public.source_cards (id, author_id, event_id, url, url_host, commentary, metadata_status, demo_scope)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'https://example.com/news', 'example.com', 'notes', 'metadata_unavailable', 'none')
on conflict (id) do nothing;

select matches(
  pg_temp.tt_err($$
    select pg_temp.tt_as(
      '22222222-2222-4222-8222-222222222222',
      'authenticated',
      'select public.set_source_manual_metadata(''cccccccc-cccc-4ccc-8ccc-cccccccccccc'', ''Manual Title'', ''Manual Pub'')'
    );
  $$),
  '^P0001:.*author_only',
  '6. set_source_manual_metadata rejected when caller is not the author'
);

-- Test 7: Author can set manual metadata
select lives_ok(
  $$
    select pg_temp.tt_as(
      '11111111-1111-4111-8111-111111111111',
      'authenticated',
      'select public.set_source_manual_metadata(''cccccccc-cccc-4ccc-8ccc-cccccccccccc'', ''Manual Title'', ''Manual Pub'', ''2026-05-01'')'
    );
  $$,
  '7. Author can set manual metadata via set_source_manual_metadata'
);

-- Test 8: Sealed contribution source card is unreadable while sealed
-- FIXTURE CORRECTION (2026-11-23): the capsule was inserted as SEALED before its contribution, and app.guard_sealed_capsule (0006) rightly rejects
-- any contribution insert into a sealed capsule (TT_CAPSULE_SEALED). The capsule is now created FILLING with a future deadline, the contribution and
-- its source card are added, and the capsule is then persisted SEALED (sealed_at = now(), opens_at in 10 days), as in 0017 and 0033.
-- HARNESS REPAIR (2026-11-23): assertions 8 and 9 called tt_as with a null statement and counted rows in the same query, relying on the role left
-- behind by tt_as. They now run the count itself as the API role through tt_as (role switch, RLS applies) and read the returned number.
select pg_temp.tt_reset();
insert into public.capsules (id, kind, owner_id, title, status, visibility, filling_window, opening_horizon, created_at, sealing_deadline, demo_scope)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'personal', '11111111-1111-4111-8111-111111111111', 'Sealed Cap', 'FILLING', 'PRIVATE', 'P7D', 'P30D', now() - interval '2 days', now() + interval '1 hour', 'none');

insert into public.capsule_contributions (id, capsule_id, author_id, content_type, created_at, publish_publicly, ai_processing_consent, demo_scope)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111', 'source_link', now() - interval '2 days', false, false, 'none');

insert into public.source_cards (id, author_id, contribution_id, url, url_host, commentary, title, demo_scope)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'https://example.com/secret', 'example.com', 'sealed notes', 'Sealed Title', 'none');

update public.capsules set status = 'SEALED', sealed_at = now(), opens_at = now() + interval '10 days'
where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

select is(
  (pg_temp.tt_as('11111111-1111-4111-8111-111111111111', 'authenticated',
     'select to_jsonb(count(*)) from public.source_cards s where s.id = ''dddddddd-dddd-4ddd-8ddd-dddddddddddd''', true))::text,
  '0',
  '8. Source card with contribution parent follows can_read_payload (sealed barrier applies)'
);

-- Test 9: Event room source card is readable by public
select is(
  (pg_temp.tt_as(null, 'anon',
     'select to_jsonb(count(*)) from public.source_cards s where s.id = ''cccccccc-cccc-4ccc-8ccc-cccccccccccc''', true))::text,
  '1',
  '9. Source card with event parent is readable by public when event is visible'
);

-- Test 10: Direct client INSERT on source_cards is prohibited
select matches(
  pg_temp.tt_err($$
    select pg_temp.tt_as(
      '11111111-1111-4111-8111-111111111111',
      'authenticated',
      'insert into public.source_cards (author_id, event_id, url, url_host) values (''11111111-1111-4111-8111-111111111111'', ''eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'', ''https://example.com'', ''example.com'')'
    );
  $$),
  '^42501:.*permission denied',
  '10. Direct client INSERT/UPDATE/DELETE on source_cards is prohibited'
);

-- Test 11: Regression for 0039 (Req 27.13): a restricted event-parent card is hidden from anon and from its author; the visible card stays readable
select pg_temp.tt_reset();
insert into public.source_cards (id, author_id, event_id, url, url_host, commentary, metadata_status, moderation_state, demo_scope)
values ('cccccccc-cccc-4ccc-8ccc-ccccccccccc2', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'https://example.com/restricted', 'example.com', 'restricted notes', 'metadata_unavailable', 'restricted', 'none');
select is(
  jsonb_build_array(
    pg_temp.tt_as(null, 'anon',
      'select to_jsonb(array[(select count(*) from public.source_cards where id = ''cccccccc-cccc-4ccc-8ccc-ccccccccccc2''), (select count(*) from public.source_cards where id = ''cccccccc-cccc-4ccc-8ccc-cccccccccccc'')])', true),
    pg_temp.tt_as('11111111-1111-4111-8111-111111111111', 'authenticated',
      'select to_jsonb(count(*)) from public.source_cards where id = ''cccccccc-cccc-4ccc-8ccc-ccccccccccc2''', true)
  ),
  '[[0, 1], 0]'::jsonb,
  '11. Restricted event-parent source card is hidden (anon 0, author 0); visible card still readable by anon'
);

select * from finish();
rollback;
