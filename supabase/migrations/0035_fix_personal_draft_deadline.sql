-- Purpose: Corrective migration: a personal capsule created by create_personal_capsule could never start filling (found 2026-11-23, remote pgTAP remediation).
-- Requirements: 3.1, 3.4 (create a DRAFT, then start_filling sets sealing_deadline = now + filling window), 5.16 (the deadline cannot change once set).
-- Rollback: re-run the 0033 definition of public.create_personal_capsule (restores the defect).
--
-- Defect (0009, carried into 0033): create_personal_capsule inserts the DRAFT with sealing_deadline = v_now ("Set to now during draft, computed at
-- start_filling"). public.start_filling then updates sealing_deadline to now + window, and app.guard_capsule_lifecycle (0006) rejects every change of
-- a deadline that is already set (TT_DEADLINE_IMMUTABLE, Req 5.16). Result: start_filling failed for every personal capsule created through the RPC,
-- so no personal capsule could reach FILLING. Confirmed remotely in a rolled-back transaction as role authenticated (create, then start_filling:
-- P0001 TT_DEADLINE_IMMUTABLE). design.md (personal capsule RPC table) gives the DRAFT no deadline and sets it in start_filling; triggers.test.sql
-- already seeds DRAFT capsules with a null deadline, and personal_capsules.test.sql assertion 2 expects it.
--
-- Change: the DRAFT is inserted with sealing_deadline null. Everything else is the 0033 body verbatim (0033 = 0009 plus coalesce(p_description, '')).
-- The guard is unchanged: a deadline, once set by start_filling, still cannot change. CREATE OR REPLACE keeps owner and ACL; the revoke/grant pair
-- restates 0009 exactly (EXECUTE for authenticated only). No existing row is changed (the dev project holds no personal capsules).

create or replace function public.create_personal_capsule(
  p_title text,
  p_description text default null,
  p_filling_window app.filling_window default 'P7D',
  p_opening_horizon app.opening_horizon default 'P1Y',
  p_event_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cap_id uuid;
  v_now timestamptz;
  v_sandbox_id uuid;
  v_scope app.demo_scope;
begin
  perform app.require_full_user();
  v_now := app.clock_for(null);
  v_scope := 'none';

  -- Validation: title length 1..120
  if p_title is null or length(trim(p_title)) < 1 or length(p_title) > 120 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'title', 'reason', 'length_between_1_and_120'));
  end if;

  -- Validation: description <= 2000
  if p_description is not null and length(p_description) > 2000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'description', 'reason', 'max_length_2000'));
  end if;

  insert into public.capsules (
    kind,
    status,
    visibility,
    owner_id,
    title,
    description,
    filling_window,
    opening_horizon,
    draft_event_id,
    sealing_deadline,
    demo_scope,
    sandbox_id
  ) values (
    'personal',
    'DRAFT',
    'PRIVATE', -- Starts strictly private (Req 3.1, 14.2)
    v_uid,
    trim(p_title),
    coalesce(p_description, ''), -- 0033: capsules.description is NOT NULL; a null description is stored as '' (as create_group_capsule does)
    p_filling_window,
    p_opening_horizon,
    p_event_id,
    null, -- 0035: a DRAFT has no sealing deadline; start_filling sets it once (guard_capsule_lifecycle forbids any later change, Req 5.16)
    v_scope,
    null
  ) returning id into v_cap_id;

  perform app.audit('capsule.create', 'capsules', v_cap_id, jsonb_build_object('kind', 'personal', 'title', p_title));

  return jsonb_build_object('ok', true, 'capsule_id', v_cap_id);
end $$;

revoke all on function public.create_personal_capsule(text, text, app.filling_window, app.opening_horizon, uuid) from public, anon, authenticated;
grant execute on function public.create_personal_capsule(text, text, app.filling_window, app.opening_horizon, uuid) to authenticated;
