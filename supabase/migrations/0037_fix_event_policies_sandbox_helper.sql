-- Purpose: Corrective migration: the SELECT policies of events, event_sources, event_posts and event_records made every direct read by anon or
-- authenticated fail (found 2026-11-23, remote pgTAP remediation).
-- Requirements: 9.1, 9.6, 9.13 (public Event_Room reads), 20.4, 20.21 (sandbox isolation), 27.14; 0005 design principle 3 (sandbox rows only through
-- app.owns_active_sandbox).
-- Rollback: drop the four policies and re-create them with the 0020 text (restores the defect).
--
-- Defect (0020): each policy's sandbox branch was "sandbox_id in (select id from public.demo_sandboxes where owner_id = auth.uid())". A policy
-- expression runs with the privileges of the querying role, and anon / authenticated have no table-level SELECT on public.demo_sandboxes (0005 grants
-- authenticated column privileges and its own-row policy only; anon nothing). PostgreSQL checks the privilege for every relation of the query at executor
-- start, so EVERY select on these four tables by anon or authenticated failed with "42501 permission denied for table demo_sandboxes", including the
-- public (demo_scope none) rows that the first branch allows. Affected: the Event Room page (src/features/events/eventApi.ts reads events, event_posts and
-- event_records directly), the showcase event list (src/features/demo/demoApi.ts) and every RPC that is SECURITY INVOKER over these tables. Confirmed
-- remotely in a rolled-back transaction: anon and authenticated, all four tables, 42501.
-- The subquery also ignored expires_at and retired_at, so an expired or retired sandbox's rows stayed visible to its owner, unlike every other table.
--
-- Change: the sandbox branch becomes app.owns_active_sandbox(sandbox_id) (0005: STABLE SECURITY DEFINER, search_path '', EXECUTE for anon and
-- authenticated; owner = auth.uid(), expires_at > now(), retired_at is null), exactly as in the capsule, notification, source card and annual record
-- policies. The rest of each predicate is unchanged (demo_scope none or showcase; moderation_state = 'visible' for posts and records). Template rows stay
-- invisible. This only narrows what the 0020 text intended (expired and retired sandboxes are now excluded); no grant is added or removed.

drop policy if exists events_select on public.events;
create policy events_select on public.events
  for select to anon, authenticated
  using (
    demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

drop policy if exists event_sources_select on public.event_sources;
create policy event_sources_select on public.event_sources
  for select to anon, authenticated
  using (
    demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

drop policy if exists event_posts_select on public.event_posts;
create policy event_posts_select on public.event_posts
  for select to anon, authenticated
  using (
    moderation_state = 'visible'::app.moderation_state
    and (
      demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
    )
  );

drop policy if exists event_records_select on public.event_records;
create policy event_records_select on public.event_records
  for select to anon, authenticated
  using (
    moderation_state = 'visible'::app.moderation_state
    and (
      demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
    )
  );
