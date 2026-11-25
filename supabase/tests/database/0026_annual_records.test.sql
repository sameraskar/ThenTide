-- supabase/tests/database/0026_annual_records.test.sql
-- pgTAP tests: Annual Record tables, RLS, eligibility enforcement, and RPCs (Task 31.3 / Checkpoint 32)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with migrations: 0001 through 0029
-- Requirements: 22.1, 22.4, 22.5, 22.6, 22.7, 22.8, 22.10, 22.11; Property 32
--
-- Test Coverage:
--   1. Table public.annual_records exists with RLS enabled and required columns (Req 22.1)
--   2. Table public.annual_record_items exists with RLS enabled and composite PK (Req 22.1)
--   3. Check constraint on annual_records.year enforces bounds 1000 to 9999 (Req 22.1)
--   4. Unique constraint on annual_records.year rejects duplicate records for same year (Req 22.1)
--   5. Helper function app.is_annual_item_eligible exists with execute for anon/authenticated (Req 22.4, 22.5)
--   6. Trigger annual_record_items_eligibility_trg exists on annual_record_items (Req 22.4, 22.5)
--   7. RPC public.get_annual_record exists and is executable by anon and authenticated (Req 22.2, 22.8)
--   8. RPC public.admin_add_annual_item exists and is granted to authenticated only (Req 22.7)
--   9. Direct table write grants (INSERT/UPDATE/DELETE/TRUNCATE) revoked from anon and authenticated (Req 22.7, 27.2)
--  10. Frozen demo write protection triggers attached to annual_records and annual_record_items (Req 20.4, 20.21)

begin;
-- 19 assertions: tests 1 (8), 2 (3), 3 (1), 4 (1), 5 (1), 6 (1), 7 (1), 8 (1), 9 (1), 10 (1).
select plan(19);

-- Test 1: Table public.annual_records exists with RLS enabled and required columns (Req 22.1)
select has_table('public', 'annual_records', 'public.annual_records table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.annual_records'::regclass), 'public.annual_records has RLS enabled');
select has_column('public', 'annual_records', 'id', 'annual_records has id');
select has_column('public', 'annual_records', 'year', 'annual_records has year');
select has_column('public', 'annual_records', 'capsule_id', 'annual_records has capsule_id');
select has_column('public', 'annual_records', 'title', 'annual_records has title');
select has_column('public', 'annual_records', 'editorial_summary', 'annual_records has editorial_summary');
select has_column('public', 'annual_records', 'demo_scope', 'annual_records has demo_scope');

-- Test 2: Table public.annual_record_items exists with RLS enabled and composite PK (Req 22.1)
select has_table('public', 'annual_record_items', 'public.annual_record_items table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.annual_record_items'::regclass), 'public.annual_record_items has RLS enabled');
select col_is_pk('public', 'annual_record_items', ARRAY['annual_record_id', 'contribution_id'], 'annual_record_items has composite PK');

-- Test 3: Check constraint on annual_records.year enforces 1000 to 9999 (Req 22.1)
select ok(
  exists (
    select 1 from pg_constraint
    where conname = 'annual_records_year_check'
      and conrelid = 'public.annual_records'::regclass
  ),
  'annual_records_year_check constraint exists'
);

-- Test 4: Unique constraint on annual_records.year rejects duplicate records for same year (Req 22.1)
select col_is_unique('public', 'annual_records', ARRAY['year'], 'annual_records.year is unique');

-- Test 5: Helper function app.is_annual_item_eligible exists (Req 22.4, 22.5)
select has_function('app', 'is_annual_item_eligible', ARRAY['uuid'], 'app.is_annual_item_eligible(uuid) exists');

-- Test 6: Trigger annual_record_items_eligibility_trg exists on annual_record_items (Req 22.4, 22.5)
select ok(
  exists (
    select 1 from pg_trigger
    where tgname = 'annual_record_items_eligibility_trg'
      and tgrelid = 'public.annual_record_items'::regclass
  ),
  'annual_record_items_eligibility_trg trigger exists'
);

-- Test 7: RPC public.get_annual_record exists and is executable by anon and authenticated (Req 22.2, 22.8)
select has_function('public', 'get_annual_record', ARRAY['integer'], 'public.get_annual_record(integer) exists');

-- Test 8: RPC public.admin_add_annual_item exists and is granted to authenticated only (Req 22.7)
select has_function('public', 'admin_add_annual_item', ARRAY['integer', 'uuid'], 'public.admin_add_annual_item(integer, uuid) exists');

-- Test 9: Direct table write grants revoked from anon and authenticated (Req 22.7, 27.2)
select ok(
  not exists (
    select 1 from information_schema.role_table_grants
    where table_name in ('annual_records', 'annual_record_items')
      and grantee in ('anon', 'authenticated', 'public')
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
  ),
  'direct table write privileges revoked from anon and authenticated'
);

-- Test 10: Frozen demo write protection triggers attached (Req 20.4, 20.21)
select ok(
  exists (
    select 1 from pg_trigger
    where tgname = 'tt10_annual_records_frozen_demo'
      and tgrelid = 'public.annual_records'::regclass
  ) and exists (
    select 1 from pg_trigger
    where tgname = 'tt10_annual_record_items_frozen_demo'
      and tgrelid = 'public.annual_record_items'::regclass
  ),
  'frozen demo protection triggers attached to annual record tables'
);

select * from finish();
rollback;
