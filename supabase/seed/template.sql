-- Seed: Demo_Template (Task 29.2, Req 20.6, 20.7, 20.8)
-- NOT APPLIED. Applying seeds to the hosted dev project is part of gate 29.7 and needs the owner's explicit approval; no local database is used.
--
-- Follow-up 2026-11-22 (KH-9): rewritten against the real schema (0002, 0003, 0020, 0026). Every row carries demo_scope = 'template' and sandbox_id = null; the rows are
-- written under the demo_seed token (migration role) and are copied into a sandbox by app.clone_template_into_sandbox (0028). Constraints the rows satisfy:
--   * capsules: group capsules; FILLING needs sealing_deadline; SEALED needs sealed_at and opens_at (opens_at > sealed_at); filling_window and opening_horizon are NOT NULL.
--   * capsule_contract_versions: primary key (capsule_id, version_no); canonical_text comes from app.contract_canonical_text and canonical_sha256 is its sha256 (trigger tt10).
--   * commit-time roster check (tt50): the SEALED group capsule has 3 members, 3 snapshot rows (one per member) and frozen_at = sealed_at; the FILLING capsule has none.
--   * profiles: personas are SHARED persona profiles (design: persona IDs unchanged): the same three profiles as showcase.sql (same ids and handles, scope showcase, inserted here
--     with on conflict (id) do nothing so the seed order does not matter) and they are not cloned. The handle is unique across the platform, which is why no per-sandbox copy exists.
--     The placeholder (scope template) is replaced by the operator at clone time and is not cloned.
--   * contribution_payloads.payload_sha256 is recomputed by the tt40 trigger; the value written here is a placeholder digest of the body.
--   * then_now_presentations: unique (contribution_id, prompt_version).

do $$
declare
  v_template_id text := 'thentide-v1';
  v_initial_clock timestamptz := '2026-06-01T12:00:00Z'::timestamptz;
  v_placeholder_id uuid := '00000000-0000-0000-0000-000000000001'::uuid;

  -- Shared personas (the showcase personas of showcase.sql)
  v_p1 uuid := '00000000-0000-0000-0001-000000000001'::uuid;
  v_p2 uuid := '00000000-0000-0000-0001-000000000002'::uuid;
  v_p3 uuid := '00000000-0000-0000-0001-000000000003'::uuid;

  -- Template Capsules
  v_cap_filling_id uuid := 'c0000004-0000-0000-0000-000000000001'::uuid;
  v_cap_sealed_id  uuid := 'c0000004-0000-0000-0000-000000000002'::uuid;

  -- Template Invitation
  v_inv_id uuid := '00000000-0000-0000-0004-000000000001'::uuid;

  -- Template Event and its records
  v_event_id uuid := 'e0000003-0000-0000-0000-000000000001'::uuid;
  v_rec_1 uuid := 'e0000004-0000-0000-0000-000000000001'::uuid;
  v_rec_2 uuid := 'e0000004-0000-0000-0000-000000000002'::uuid;
  v_rec_3 uuid := 'e0000004-0000-0000-0000-000000000003'::uuid;

  -- Template Contributions
  v_contrib_1 uuid := 'c0000006-0000-0000-0000-000000000001'::uuid;
  v_contrib_2 uuid := 'c0000006-0000-0000-0000-000000000002'::uuid;
  v_contrib_3 uuid := 'c0000006-0000-0000-0000-000000000003'::uuid;

  -- Presentation
  v_pres_id uuid := 'a0000002-0000-0000-0000-000000000001'::uuid;

  v_filling_started timestamptz := '2026-05-16T12:00:00Z'::timestamptz;
  v_filling_deadline timestamptz := '2026-06-15T12:00:00Z'::timestamptz;
  v_sealed_time timestamptz := '2026-05-11T12:00:00Z'::timestamptz;
  v_sealed_started timestamptz := '2026-04-11T12:00:00Z'::timestamptz;
  v_opens_time  timestamptz := '2026-06-10T12:00:00Z'::timestamptz;

  v_types app.contribution_type[] := array['text', 'prediction']::app.contribution_type[];
  v_text_filling text;
  v_text_sealed text;
begin
  -- Canonical contract texts (Req 25.1): the same function the trigger tt10_contract_canonical_guard uses to verify them.
  v_text_filling := app.contract_canonical_text(1, 'P30D'::app.filling_window, v_filling_deadline, 'P30D'::app.opening_horizon,
                                                'PUBLIC_ON_OPENING'::app.visibility, v_types, null);
  v_text_sealed := app.contract_canonical_text(1, 'P30D'::app.filling_window, v_sealed_time, 'P30D'::app.opening_horizon,
                                               'PUBLIC_ON_OPENING'::app.visibility, v_types, null);

  -- Enable demo_seed exception to permit template writes through integrity triggers
  perform private.enable_exception('demo_seed');

  -- 1. Demo Template Header Row
  insert into public.demo_templates (id, initial_clock_at, is_active, operator_placeholder_id)
  values (v_template_id, v_initial_clock, true, v_placeholder_id)
  on conflict (id) do update set
    initial_clock_at = excluded.initial_clock_at,
    is_active = excluded.is_active,
    operator_placeholder_id = excluded.operator_placeholder_id;

  -- 2. Placeholder profile (replaced by the session operator at clone) and the shared personas (same rows as showcase.sql; referenced, never cloned)
  insert into public.profiles (id, kind, handle, display_name, bio, demo_scope)
  values
    (v_placeholder_id, 'demo_persona', 'operator_placeholder', 'Demo Operator', 'Placeholder profile replaced by session operator upon cloning.', 'template'),
    (v_p1, 'demo_persona', 'maya_chen', 'Maya Chen', 'Aerospace systems engineer and archival curator.', 'showcase'),
    (v_p2, 'demo_persona', 'liam_ross', 'Liam Ross', 'Mission chronologist tracking sample return flight paths.', 'showcase'),
    (v_p3, 'demo_persona', 'elena_rostova', 'Elena Rostova', 'Planetary geologist and deep-space observer.', 'showcase')
  on conflict (id) do nothing;

  -- 3. Demo Event whose Before, During, and After phases can each be reached by fast-forward (Req 20.6)
  -- starts_at: 2026-06-05; ends_at: 2026-06-15; cutoff: 2026-06-05
  insert into public.events (
    id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, status, demo_scope
  ) values (
    v_event_id, 'demo-orbital-rendezvous', 'Orbital Module Rendezvous 2026', 'science_research'::app.event_category,
    '2026-06-05T00:00:00Z'::timestamptz, '2026-06-15T00:00:00Z'::timestamptz, '2026-06-05T00:00:00Z'::timestamptz,
    'scheduled'::app.event_status, 'template'
  ) on conflict (id) do nothing;

  insert into public.event_records (id, event_id, author_id, kind, prediction_subkind, body, snapshot_phase, demo_scope)
  values
    (v_rec_1, v_event_id, v_p1, 'prediction', 'prediction', 'Predicting primary thruster burn within 3 minutes of scheduled acquisition.', 'BEFORE', 'template'),
    (v_rec_2, v_event_id, v_p2, 'live_experience', null, 'Real-time telemetry stream confirms proximity radar lock.', 'DURING', 'template'),
    (v_rec_3, v_event_id, v_p3, 'event_reflection', null, 'Automated soft capture succeeded on the initial docking pass.', 'AFTER', 'template')
  on conflict (id) do nothing;

  -- 4. FILLING Group Capsule with an INVITED Persona (Req 20.6)
  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, in_force_version, created_at, demo_scope
  ) values (
    v_cap_filling_id, 'group', v_placeholder_id, 'Interactive Team Retrospective', 'Active filling capsule ready for member invitations and contributions.',
    'FILLING', 'PUBLIC_ON_OPENING', 'P30D', 'P30D',
    v_filling_started, v_filling_deadline, 1, v_filling_started, 'template'
  ) on conflict (id) do nothing;

  insert into public.capsule_contract_versions (
    capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types,
    proposed_by, created_at, demo_scope
  ) values (
    v_cap_filling_id, 1, v_text_filling, sha256(convert_to(v_text_filling, 'UTF8')), 'P30D', v_filling_deadline, 'P30D', 'PUBLIC_ON_OPENING', v_types,
    v_placeholder_id, v_filling_started, 'template'
  ) on conflict (capsule_id, version_no) do nothing;

  insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, demo_scope)
  values (v_cap_filling_id, 1, v_placeholder_id, v_filling_started, 'template')
  on conflict (capsule_id, version_no, user_id) do nothing;

  insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope)
  values (v_cap_filling_id, v_placeholder_id, 1, v_filling_started, true, 'template')
  on conflict (capsule_id, user_id) do nothing;

  -- Persona holding INVITED invitation (Req 20.6); expires exactly 14 days after creation (check expires_at <= created_at + 14 days)
  insert into public.invitations (id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope)
  values (v_inv_id, v_cap_filling_id, v_p2, v_placeholder_id, 'INVITED', v_initial_clock, v_filling_deadline, 'template')
  on conflict (id) do nothing;

  -- 5. SEALED Group Capsule whose opening can be reached by fast-forward (Req 20.6)
  -- Dates are consistent with the contract: filling 2026-04-11 + P30D = sealed 2026-05-11; sealed 2026-05-11 + P30D (720 h, app.add_horizon) = opens 2026-06-10.
  -- Initial clock is 2026-06-01; opening is 2026-06-10. Fast-forward past 2026-06-10 unlocks opening.
  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, in_force_version, created_at, demo_scope
  ) values (
    v_cap_sealed_id, 'group', v_placeholder_id, 'Project Milestone Horizons', 'Sealed retrospective capsule containing perspectives and milestone forecasts.',
    'SEALED', 'PUBLIC_ON_OPENING', 'P30D', 'P30D',
    v_sealed_started, v_sealed_time, v_sealed_time, v_opens_time, v_opens_time, 1, v_sealed_started, 'template'
  ) on conflict (id) do nothing;

  insert into public.capsule_contract_versions (
    capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types,
    proposed_by, created_at, demo_scope
  ) values (
    v_cap_sealed_id, 1, v_text_sealed, sha256(convert_to(v_text_sealed, 'UTF8')), 'P30D', v_sealed_time, 'P30D', 'PUBLIC_ON_OPENING', v_types,
    v_placeholder_id, v_sealed_started, 'template'
  ) on conflict (capsule_id, version_no) do nothing;

  insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, demo_scope)
  values
    (v_cap_sealed_id, 1, v_placeholder_id, v_sealed_started, 'template'),
    (v_cap_sealed_id, 1, v_p1, v_sealed_started, 'template'),
    (v_cap_sealed_id, 1, v_p2, v_sealed_started, 'template')
  on conflict (capsule_id, version_no, user_id) do nothing;

  insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope)
  values
    (v_cap_sealed_id, v_placeholder_id, 1, v_sealed_started, true, 'template'),
    (v_cap_sealed_id, v_p1, 1, v_sealed_started, false, 'template'),
    (v_cap_sealed_id, v_p2, 1, v_sealed_started, false, 'template')
  on conflict (capsule_id, user_id) do nothing;

  -- Frozen roster: one snapshot per member, frozen_at = sealed_at (checked at commit by app.assert_roster_complete)
  insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope)
  values
    (v_cap_sealed_id, v_placeholder_id, v_sealed_time, 'template'),
    (v_cap_sealed_id, v_p1, v_sealed_time, 'template'),
    (v_cap_sealed_id, v_p2, v_sealed_time, 'template')
  on conflict (capsule_id, user_id) do nothing;

  -- Contributions for the sealed capsule (pre-cloned so Then-vs-Now is immediately reachable)
  insert into public.capsule_contributions (
    id, capsule_id, author_id, content_type, created_at, publish_publicly, ai_processing_consent,
    content_check_status, moderation_state, demo_scope
  ) values
    (v_contrib_1, v_cap_sealed_id, v_placeholder_id, 'prediction', v_sealed_started, true, true, 'passed', 'visible', 'template'),
    (v_contrib_2, v_cap_sealed_id, v_p1, 'text', v_sealed_started, true, true, 'passed', 'visible', 'template'),
    (v_contrib_3, v_cap_sealed_id, v_p2, 'text', v_sealed_started, true, true, 'passed', 'visible', 'template')
  on conflict (id) do nothing;

  insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope)
  values
    (v_contrib_1, 'Targeting full orbital telemetry capture by early June.', sha256(convert_to('Targeting full orbital telemetry capture by early June.', 'UTF8')), 'template'),
    (v_contrib_2, 'Payload thermal dissipation remained within 5% of laboratory baseline.', sha256(convert_to('Payload thermal dissipation remained within 5% of laboratory baseline.', 'UTF8')), 'template'),
    (v_contrib_3, 'Software ground control protocols synchronized successfully.', sha256(convert_to('Software ground control protocols synchronized successfully.', 'UTF8')), 'template')
  on conflict (contribution_id) do nothing;

  -- Pre-cloned Then_vs_Now presentation with 2 perspectives (Req 20.6)
  insert into public.then_now_presentations (
    id, contribution_id, known_then, happened_later, bigger_picture, perspectives, outcome, status, prompt_version, model, generated_at,
    is_demo_content, demo_scope
  ) values (
    v_pres_id, v_contrib_1,
    jsonb_build_object('title', 'Simulation Horizon Analysis', 'text', 'At sealing, the team forecast measured progress with cautious sensor telemetry assumptions.'),
    jsonb_build_object('text', 'Upon opening, telemetry and system verification demonstrated complete alignment with baseline requirements.'),
    jsonb_build_object('text', 'Demo content: owner-seeded, not generated from any capsule content.'),
    jsonb_build_array(
      jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_2), 'text', 'Telemetry protocols completed without divergence (Maya Chen, Systems Lead). Demo data.', 'citationIds', '[]'::jsonb),
      jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_3), 'text', 'Opening cadence verified across all checkpoints (Liam Ross, Mission Chronologist). Demo data.', 'citationIds', '[]'::jsonb)
    ),
    'measurable', 'ready', 'demo-v1', 'demo-seed', v_initial_clock,
    true, 'template'
  ) on conflict (id) do nothing;

  -- Disable demo_seed exception token
  perform private.disable_exception('demo_seed');
end $$;
