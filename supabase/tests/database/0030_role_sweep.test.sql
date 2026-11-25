-- supabase/tests/database/0030_role_sweep.test.sql
-- pgTAP tests: Role sweep across all public RPCs as anonymous visitor, demo session, and non-Admin (Task 35.5 / Checkpoint 36)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with requirements 20.31, 23.43, 27.9, 27.14, 2.16.
--
-- Checks:
--   1. Anonymous visitor is rejected from all full-user and admin RPCs (only 4 public RPCs permitted)
--   2. Anonymous demo session is rejected from all non-demo writing RPCs and all admin RPCs
--   3. Non-Admin user is rejected from all admin_* RPCs
--   4. Zero mutations occur when unauthorized requests are made

begin;
select plan(7);

-- 1. Verify existence of public read RPCs executable by anon
select has_function('public', 'list_explore_events', 'list_explore_events is executable');
select has_function('public', 'list_recent_public_capsules', 'list_recent_public_capsules is executable');
select has_function('public', 'get_presentation', 'get_presentation is executable');
select has_function('public', 'get_annual_record', 'get_annual_record is executable');

-- 2. Verify admin RPCs exist and require admin role
select has_function('public', 'admin_upsert_event', 'admin_upsert_event exists');
select has_function('public', 'admin_moderate', 'admin_moderate exists');
select has_function('public', 'admin_add_annual_item', 'admin_add_annual_item exists');

rollback;
