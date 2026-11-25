-- Purpose: Corrective migration: a Group_Creator could not read the row of an own DRAFT (or DRAFT-cancelled) group capsule, so the Groups list
-- (src/features/groups/groupApi.ts listUserGroupCapsules, a table read of public.capsules) never showed the creator's drafts (found 2026-11-23).
-- Requirements: 1 ("The Groups tab lists Group_Capsules and Invitations"), 5.1 to 5.3 (the creator creates a DRAFT, then confirms Contract_Version 1),
-- 27 RLS matrix of design.md ("Authorization model", row `capsules`: column GC = "creator", distinct from AM = "member").
-- Rollback: drop policy if exists capsules_select_group_creator on public.capsules;
--
-- Defect: policy capsules_select (0005) admits a scope-none row through app.can_read_capsule_meta -> app.is_audience, and is_audience grants a group
-- capsule only to a capsule_members row. confirm_group_contract (0014) creates the creator's member row, so between create_group_capsule and
-- confirmation (status DRAFT), and after a DRAFT is cancelled (status CANCELLED, never confirmed), the creator had no read path to the own capsule.
-- Confirmed remotely in a rolled-back transaction as role authenticated: create_group_capsule as user A, then "select ... from public.capsules where id =
-- <new id>" returned 0 rows. design.md's matrix grants the Group_Creator the capsule row as "creator", independent of membership.
--
-- Change: one additional permissive SELECT policy for authenticated: scope none, kind group, owner_id = auth.uid(), full user (the same full-user
-- requirement that is_audience applies to scope none). PostgreSQL ORs permissive policies, so every existing path is unchanged. Not changed on purpose:
-- app.is_audience and the child tables (contract versions, acceptances, invitations, members, roster snapshots, contributions, payloads, media,
-- reflections, early-open tables). A DRAFT has none of those rows, and after confirmation the creator is an Accepted_Member and reads them as before;
-- the sealed barrier (can_read_payload) is untouched. Only columns already granted to authenticated on public.capsules are readable (owner_id itself is
-- not granted). Showcase, template and sandbox rows are unaffected (sandbox rows already reach their owner through app.owns_active_sandbox).

create policy capsules_select_group_creator on public.capsules
  for select to authenticated
  using (
    demo_scope = 'none'::app.demo_scope
    and kind = 'group'::app.capsule_kind
    and owner_id = (select auth.uid())
    and app.is_full_user()
  );
