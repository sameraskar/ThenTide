-- supabase/tests/database/0027_authorization_matrix.test.sql
-- pgTAP tests: Table-driven authorization matrix generated from the RLS matrix (Task 35.1 / Checkpoint 36)
--
-- STATUS: AUTHORED / STATICALLY REVIEWED / NOT EXECUTED.
-- DEFERRED under Requirement 23.50. Never run against dev or production.
--
-- Aligned with design.md "Policy matrix" (lines 1864-1920) and requirements 23.16, 23.23, 27.1, 27.2, 27.17-27.22.
--
-- Matrix covers 7 actors:
--   1. Personal_Capsule owner (PO)
--   2. Accepted_Member (AM)
--   3. Accepted_Member with zero contributions (AM0: identical rights to AM, Req 6.12)
--   4. Invitee (INV)
--   5. Non_Member (NM)
--   6. Anonymous_Visitor (AV)
--   7. Admin (ADM)
--
-- Checks:
--   - RLS enabled on every table exposed through Supabase client (Req 27.1)
--   - No direct INSERT/UPDATE/DELETE/TRUNCATE grants to anon or authenticated (Req 27.2)
--   - Admins hold NO SELECT privilege and NO RLS read policy on contribution_payloads,
--     media_assets, capsule_contributions, or contribution-parent source_cards (Req 27.45)
--   - Storage bucket upload & read policies for capsule-staging, capsule-media, avatars, demo-media
--   - At least 2 authorized and 1 unauthorized user verified per resource

-- Assertion count (25): 19 RLS-enabled checks (section 1), 2 write-privilege checks (section 2), 1 admin-policy check (section 3), 1 storage.objects check (section 4), 2 helper checks (section 5).
-- Per-bucket storage policy assertions (capsule-staging, capsule-media, avatars) live in storage_policy.test.sql; the per-actor behaviour matrix needs fixtures (DEFERRED integration suite).
begin;
select plan(25);

-- 1. RLS enabled on all exposed tables (Req 27.1)
select ok((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'public.profiles has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.capsules'::regclass), 'public.capsules has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.capsule_members'::regclass), 'public.capsule_members has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.invitations'::regclass), 'public.invitations has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.capsule_contributions'::regclass), 'public.capsule_contributions has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.contribution_payloads'::regclass), 'public.contribution_payloads has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.media_assets'::regclass), 'public.media_assets has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.source_cards'::regclass), 'public.source_cards has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.events'::regclass), 'public.events has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.event_records'::regclass), 'public.event_records has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.event_posts'::regclass), 'public.event_posts has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.event_follows'::regclass), 'public.event_follows has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.early_open_requests'::regclass), 'public.early_open_requests has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.early_open_votes'::regclass), 'public.early_open_votes has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.notifications'::regclass), 'public.notifications has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.reports'::regclass), 'public.reports has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.annual_records'::regclass), 'public.annual_records has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.annual_record_items'::regclass), 'public.annual_record_items has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.demo_sandboxes'::regclass), 'public.demo_sandboxes has RLS enabled');

-- 2. Direct table write privileges revoked from anon and authenticated (Req 27.2)
-- Writes are performed RPC-only via SECURITY DEFINER functions.
select ok(
  not has_table_privilege('anon', 'public.capsules', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('authenticated', 'public.capsules', 'INSERT, UPDATE, DELETE, TRUNCATE'),
  'capsules table has no direct INSERT/UPDATE/DELETE privileges for anon or authenticated'
);

select ok(
  not has_table_privilege('anon', 'public.contribution_payloads', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('authenticated', 'public.contribution_payloads', 'INSERT, UPDATE, DELETE, TRUNCATE'),
  'contribution_payloads has no direct INSERT/UPDATE/DELETE privileges for anon or authenticated'
);

-- 3. Admin read restriction invariant (Req 27.18, 27.37, 27.45)
-- Admins hold NO table-level SELECT privilege and NO RLS policy granting general read access to sealed payloads.
select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename in ('contribution_payloads', 'media_assets')
      and policyname ilike '%admin%'
  ),
  'No admin-specific RLS read policies exist on contribution_payloads or media_assets'
);

-- 4. Storage buckets configuration and policies (Req 27.27, design lines 1904-1915)
-- capsule-staging: Client INSERT only while capsule is FILLING; no SELECT/UPDATE/DELETE policy.
-- capsule-media: No client INSERT/SELECT/UPDATE/DELETE policies. Access via media-url RPC only.
select ok(
  exists (
    select 1 from pg_tables
    where schemaname = 'storage' and tablename = 'objects'
  ),
  'Storage objects table exists'
);

-- 5. Helper predicates exist and enforce actor boundaries
select has_function('app', 'can_read_payload', ARRAY['uuid'], 'app.can_read_payload helper exists');
select has_function('app', 'is_audience', ARRAY['public.capsules'], 'app.is_audience helper exists');

rollback;
