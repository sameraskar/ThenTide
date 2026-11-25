-- Seed: Showcase_Demo (Task 29.1, Req 20.1, 20.2, 20.3, 13.15, 13.20, 22.3, 12.18)
-- NOT APPLIED. Applying seeds to the hosted dev project is part of gate 29.7 and needs the owner's explicit approval; no local database is used.
--
-- Follow-up 2026-11-22 (KH-12): rewritten against the real schema (0002, 0003, 0006, 0008, 0020, 0026, 0029). The previous version used columns and enum labels that do not exist.
-- Schema facts the rows below satisfy (the intended content is unchanged; see the notes at each statement for what could not be stored):
--   * Persons: the three personas are SHARED with template.sql (same ids, handles, kind demo_persona, scope showcase); both seeds insert them, the first one wins, the values are identical.
--   * capsules: filling_window and opening_horizon are NOT NULL; showcase rows need snapshot_label; SEALED/OPENED need sealed_at and opens_at (opens_at > sealed_at). The contract is
--     P30D filling and P6M opening horizon, so sealed_at = 2026-04-01 12:00 UTC gives opens_at = 2026-10-01 12:00 UTC (app.add_horizon) and filling_started_at = sealed_at - 30 days.
--     created_at is explicit (Before < After) because the demo API orders the showcase snapshots by created_at.
--   * capsule_contract_versions: primary key (capsule_id, version_no) (one version-1 row per snapshot capsule); canonical_text is app.contract_canonical_text(...) and canonical_sha256 its
--     sha256, exactly what trigger tt10_contract_canonical_guard (0008) recomputes.
--   * Roster (tt50, checked at commit): both group snapshots are stored SEALED/OPENED, so each has 3 capsule_members rows, 3 capsule_roster_snapshots rows and frozen_at = sealed_at.
--   * Triggers: every showcase write needs the demo_seed token (tt10, session_user postgres or supabase_admin); guard_sealed_capsule, guard_roster_insert and guard_reflection_state
--     skip showcase capsules, so the SEALED and OPENED snapshots can be written directly in their final state, children after their parent.
--   * contribution_payloads.payload_sha256 is recomputed by trigger tt40; the value written is a placeholder digest of the body.
--   * Events: event_records need body (not text) and prediction_subkind for kind prediction; the showcase event carries snapshot_phase and snapshot_label so no clock is evaluated (Req 20.2, 9.23).

do $$
declare
  -- Personas (shared with template.sql)
  v_p1 uuid := '00000000-0000-0000-0001-000000000001'::uuid;
  v_p2 uuid := '00000000-0000-0000-0001-000000000002'::uuid;
  v_p3 uuid := '00000000-0000-0000-0001-000000000003'::uuid;

  -- Showcase Capsules (Sharing showcase_group_key)
  v_group_key text := 'showcase_founders_capsule';
  v_sealed_cap_id uuid := 'c0000001-0000-0000-0000-000000000001'::uuid;
  v_opened_cap_id uuid := 'c0000001-0000-0000-0000-000000000002'::uuid;

  -- Event and its records
  v_event_id uuid := 'e0000002-0000-0000-0000-000000000001'::uuid;
  v_rec_1 uuid := 'e0000005-0000-0000-0000-000000000001'::uuid;
  v_rec_2 uuid := 'e0000005-0000-0000-0000-000000000002'::uuid;
  v_rec_3 uuid := 'e0000005-0000-0000-0000-000000000003'::uuid;

  -- Early Open Request
  v_eor_id uuid := '00000000-0000-0000-0003-000000000001'::uuid;

  -- Contributions
  v_contrib_sealed_1 uuid := 'c0000003-0000-0000-0000-000000000001'::uuid;
  v_contrib_opened_1 uuid := 'c0000003-0000-0000-0000-000000000002'::uuid;
  v_contrib_opened_2 uuid := 'c0000003-0000-0000-0000-000000000003'::uuid;
  v_contrib_opened_3 uuid := 'c0000003-0000-0000-0000-000000000004'::uuid;

  -- Presentation
  v_pres_id uuid := 'a0000001-0000-0000-0000-000000000001'::uuid;

  -- Annual Record (Req 22.3)
  v_annual_cap_id uuid := 'c0000004-0000-0000-0000-000000002026'::uuid;
  v_annual_rec_id uuid := 'a0000002-0000-0000-0000-000000002026'::uuid;

  v_filling_started timestamptz := '2026-03-02T12:00:00Z'::timestamptz;   -- sealed_at - P30D
  v_sealed_at timestamptz := '2026-04-01T12:00:00Z'::timestamptz;         -- sealing deadline = seal time
  v_opens_at timestamptz := '2026-10-01T12:00:00Z'::timestamptz;          -- sealed_at + P6M

  v_types app.contribution_type[] := array['text', 'prediction']::app.contribution_type[];
  v_contract_text text;
begin
  -- Canonical contract text (Req 25.1): the same function the trigger tt10_contract_canonical_guard uses to verify it. Both snapshots share the contract terms.
  v_contract_text := app.contract_canonical_text(1, 'P30D'::app.filling_window, v_sealed_at, 'P6M'::app.opening_horizon,
                                                 'PUBLIC_ON_OPENING'::app.visibility, v_types, null);

  -- Enable demo_seed exception to permit showcase writes through integrity triggers
  perform private.enable_exception('demo_seed');

  -- 1. Showcase Personas (Req 20.1: >= 3 personas). Same rows as template.sql.
  insert into public.profiles (id, kind, handle, display_name, bio, demo_scope)
  values
    (v_p1, 'demo_persona', 'maya_chen', 'Maya Chen', 'Aerospace systems engineer and archival curator.', 'showcase'),
    (v_p2, 'demo_persona', 'liam_ross', 'Liam Ross', 'Mission chronologist tracking sample return flight paths.', 'showcase'),
    (v_p3, 'demo_persona', 'elena_rostova', 'Elena Rostova', 'Planetary geologist and deep-space observer.', 'showcase')
  on conflict (id) do update set
    handle = excluded.handle,
    display_name = excluded.display_name,
    bio = excluded.bio;

  -- 2. Group Capsule snapshots: "Before opening" (SEALED) and "After opening" (OPENED) (Req 20.1, 20.2)
  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, in_force_version, created_at,
    demo_scope, snapshot_label, showcase_group_key
  ) values (
    v_sealed_cap_id, 'group', v_p1, 'Deep Space Sample Recovery Team', 'Predictions and preparations prior to sample return.',
    'SEALED', 'PUBLIC_ON_OPENING', 'P30D', 'P6M',
    v_filling_started, v_sealed_at, v_sealed_at, v_opens_at, v_opens_at, 1, v_filling_started,
    'showcase', 'Before opening', v_group_key
  ) on conflict (id) do nothing;

  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, opened_at, public_release_checked_at, in_force_version, created_at,
    demo_scope, snapshot_label, showcase_group_key
  ) values (
    v_opened_cap_id, 'group', v_p1, 'Deep Space Sample Recovery Team', 'Predictions, realities, and reflections after sample capsule recovery.',
    'OPENED', 'PUBLIC_ON_OPENING', 'P30D', 'P6M',
    v_filling_started, v_sealed_at, v_sealed_at, v_opens_at, v_opens_at, v_opens_at, v_opens_at, 1, v_opens_at,
    'showcase', 'After opening', v_group_key
  ) on conflict (id) do nothing;

  -- 3. Frozen Contract_Versions and acceptances (Req 20.1). The former free text "Standard mission protocol. All contributions sealed until recovery date."
  -- has no column (a contract version holds only the canonical terms) and is not stored.
  insert into public.capsule_contract_versions (
    capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types,
    proposed_by, created_at, demo_scope
  ) values
    (v_sealed_cap_id, 1, v_contract_text, sha256(convert_to(v_contract_text, 'UTF8')), 'P30D', v_sealed_at, 'P6M', 'PUBLIC_ON_OPENING', v_types, v_p1, v_filling_started, 'showcase'),
    (v_opened_cap_id, 1, v_contract_text, sha256(convert_to(v_contract_text, 'UTF8')), 'P30D', v_sealed_at, 'P6M', 'PUBLIC_ON_OPENING', v_types, v_p1, v_filling_started, 'showcase')
  on conflict (capsule_id, version_no) do nothing;

  insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, demo_scope)
  values
    (v_sealed_cap_id, 1, v_p1, v_filling_started, 'showcase'),
    (v_sealed_cap_id, 1, v_p2, v_filling_started, 'showcase'),
    (v_sealed_cap_id, 1, v_p3, v_filling_started, 'showcase'),
    (v_opened_cap_id, 1, v_p1, v_filling_started, 'showcase'),
    (v_opened_cap_id, 1, v_p2, v_filling_started, 'showcase'),
    (v_opened_cap_id, 1, v_p3, v_filling_started, 'showcase')
  on conflict (capsule_id, version_no, user_id) do nothing;

  -- Accepted members (the creator is p1) and the frozen roster (one snapshot per member, frozen_at = sealed_at; checked at commit by tt50)
  insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope)
  values
    (v_sealed_cap_id, v_p1, 1, v_filling_started, true, 'showcase'),
    (v_sealed_cap_id, v_p2, 1, v_filling_started, false, 'showcase'),
    (v_sealed_cap_id, v_p3, 1, v_filling_started, false, 'showcase'),
    (v_opened_cap_id, v_p1, 1, v_filling_started, true, 'showcase'),
    (v_opened_cap_id, v_p2, 1, v_filling_started, false, 'showcase'),
    (v_opened_cap_id, v_p3, 1, v_filling_started, false, 'showcase')
  on conflict (capsule_id, user_id) do nothing;

  insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope)
  values
    (v_sealed_cap_id, v_p1, v_sealed_at, 'showcase'),
    (v_sealed_cap_id, v_p2, v_sealed_at, 'showcase'),
    (v_sealed_cap_id, v_p3, v_sealed_at, 'showcase'),
    (v_opened_cap_id, v_p1, v_sealed_at, 'showcase'),
    (v_opened_cap_id, v_p2, v_sealed_at, 'showcase'),
    (v_opened_cap_id, v_p3, v_sealed_at, 'showcase')
  on conflict (capsule_id, user_id) do nothing;

  -- 4. Early Open Request with at least 1 Vote (Req 20.1). expires_at = least(created_at + 168 h, proposed_open_at) (Req 7.6).
  insert into public.early_open_requests (id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, demo_scope, snapshot_label)
  values (v_eor_id, v_sealed_cap_id, v_p1, '2026-09-01T12:00:00Z'::timestamptz, 'PENDING', v_sealed_at, v_sealed_at + interval '168 hours', 'showcase', 'Before opening')
  on conflict (id) do nothing;
  -- The former reason text "Telemetry indicates recovery ahead of schedule." has no column on early_open_requests and is not stored.

  insert into public.early_open_votes (request_id, capsule_id, voter_id, decision, voted_at, demo_scope)
  values (v_eor_id, v_sealed_cap_id, v_p2, 'ACCEPT', v_sealed_at, 'showcase')
  on conflict (request_id, voter_id) do nothing;

  -- 5. Canonical Demo Event with all 3 record kinds (Req 20.1, 9.23). snapshot_phase makes app.event_phase return a fixed phase (no clock); DURING matches the stored status 'live'.
  insert into public.events (
    id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, status, snapshot_phase, snapshot_label, demo_scope
  ) values (
    v_event_id, 'demo-mars-recovery-2026', 'Mars Sample Return Touchdown', 'science_research'::app.event_category,
    '2026-09-20T00:00:00Z'::timestamptz, '2026-09-30T23:59:59Z'::timestamptz, '2026-09-20T00:00:00Z'::timestamptz,
    'live'::app.event_status, 'DURING'::app.event_phase, 'During the event', 'showcase'
  ) on conflict (slug) do nothing;

  -- The former record titles ("Touchdown Accuracy", "Telemetry Ingest", "Canister Integrity") have no column on event_records and are not stored.
  insert into public.event_records (id, event_id, author_id, kind, prediction_subkind, body, snapshot_phase, snapshot_label, demo_scope)
  values
    (v_rec_1, v_event_id, v_p1, 'prediction', 'prediction', 'Expecting parachute deployment within 5 km of primary target.', 'BEFORE', 'Before the event', 'showcase'),
    (v_rec_2, v_event_id, v_p2, 'live_experience', null, 'Live beacon telemetry received with intact heat shield confirmation.', 'DURING', 'During the event', 'showcase'),
    (v_rec_3, v_event_id, v_p3, 'event_reflection', null, 'The pristine condition of the sample seals exceeded expectations.', 'AFTER', 'After the event', 'showcase')
  on conflict (id) do nothing;

  -- 6. Contributions and payloads
  -- Sealed snapshot: metadata stored, payload unreadable through the sealed barrier (Req 20.3: app.can_read_payload is false while the capsule is SEALED)
  insert into public.capsule_contributions (
    id, capsule_id, author_id, content_type, created_at, publish_publicly, ai_processing_consent,
    content_check_status, moderation_state, demo_scope, snapshot_label
  ) values (
    v_contrib_sealed_1, v_sealed_cap_id, v_p1, 'prediction', v_sealed_at, true, false,
    'passed', 'visible', 'showcase', 'Before opening'
  ) on conflict (id) do nothing;

  insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope)
  values (v_contrib_sealed_1, 'Sealed prediction regarding soil canister telemetry.', sha256(convert_to('Sealed prediction regarding soil canister telemetry.', 'UTF8')), 'showcase')
  on conflict (contribution_id) do nothing;

  -- Opened snapshot: 3 eligible contributions (Req 22.3)
  insert into public.capsule_contributions (
    id, capsule_id, author_id, content_type, created_at, publish_publicly, ai_processing_consent,
    content_check_status, moderation_state, demo_scope, snapshot_label
  ) values
    (v_contrib_opened_1, v_opened_cap_id, v_p1, 'prediction', v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening'),
    (v_contrib_opened_2, v_opened_cap_id, v_p2, 'text', v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening'),
    (v_contrib_opened_3, v_opened_cap_id, v_p3, 'text', v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening')
  on conflict (id) do nothing;

  insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope)
  values
    (v_contrib_opened_1, 'Our pre-mission estimate projected 80% containment probability.', sha256(convert_to('Our pre-mission estimate projected 80% containment probability.', 'UTF8')), 'showcase'),
    (v_contrib_opened_2, 'Instrumentation telemetry during atmospheric transit held stable.', sha256(convert_to('Instrumentation telemetry during atmospheric transit held stable.', 'UTF8')), 'showcase'),
    (v_contrib_opened_3, 'Initial spectral readings indicate unaltered mineralogical matrices.', sha256(convert_to('Initial spectral readings indicate unaltered mineralogical matrices.', 'UTF8')), 'showcase')
  on conflict (contribution_id) do nothing;

  -- 7. Then-vs-Now Presentation with 2 perspectives, demo-labelled (Req 20.1, 13.15, 13.20, 12.18). One presentation per contribution (unique (contribution_id, prompt_version)).
  -- The former title, then_summary and now_summary map to known_then (title and text) and happened_later (text). The table has no snapshot_label column: the presentation belongs to a
  -- contribution of the "After opening" capsule, which carries the label. known_then is not read by get_presentation (it builds that section from ai_context_snapshots); see residual risks.
  insert into public.then_now_presentations (
    id, contribution_id, known_then, happened_later, perspectives, outcome, status, prompt_version, model, generated_at, is_demo_content, demo_scope
  ) values (
    v_pres_id, v_contrib_opened_1,
    jsonb_build_object('title', 'Mission Outcome: Projected vs Realized Containment',
                       'text', 'At sealing, the team projected conservative containment thresholds with notable concern regarding deceleration turbulence.'),
    jsonb_build_object('text', 'Upon opening, telemetry and canister inspections revealed full hermetic stability with zero seal degradation.'),
    jsonb_build_array(
      jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_opened_2), 'text', 'Exceeded initial structural expectations (Maya Chen, Systems Lead). Demo data.', 'citationIds', '[]'::jsonb),
      jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_opened_3), 'text', 'Atmospheric transit timing matched nominal trajectory (Liam Ross, Chronologist). Demo data.', 'citationIds', '[]'::jsonb)
    ),
    'measurable', 'ready', 'demo-v1', 'demo-seed', v_opens_at, true, 'showcase'
  ) on conflict (id) do nothing;

  -- 8. Annual Record for 2026 with 3 eligible items (Req 22.3). The annual capsule has no contract; filling_window and opening_horizon are NOT NULL, so the same P30D / P6M and dates as the group capsule are stored.
  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    sealed_at, opens_at, opened_at, public_release_checked_at, in_force_version, created_at,
    demo_scope, snapshot_label
  ) values (
    v_annual_cap_id, 'annual', null, 'The 2026 Annual Record', 'Public opted-in contributions from capsules that opened in 2026.',
    'OPENED', 'PUBLIC_ON_OPENING', 'P30D', 'P6M',
    v_sealed_at, v_opens_at, v_opens_at, v_opens_at, 1, v_sealed_at,
    'showcase', 'After opening'
  ) on conflict (id) do nothing;

  insert into public.annual_records (id, year, capsule_id, title, editorial_summary, demo_scope)
  values (
    v_annual_rec_id, 2026, v_annual_cap_id,
    '2026 Annual Record',
    'A curated archive of public predictions, milestones, and reflections gathered across 2026.',
    'showcase'
  ) on conflict (year) do nothing;

  insert into public.annual_record_items (annual_record_id, contribution_id, added_by, demo_scope)
  values
    (v_annual_rec_id, v_contrib_opened_1, null, 'showcase'),
    (v_annual_rec_id, v_contrib_opened_2, null, 'showcase'),
    (v_annual_rec_id, v_contrib_opened_3, null, 'showcase')
  on conflict (annual_record_id, contribution_id) do nothing;

  -- Disable demo_seed exception token
  perform private.disable_exception('demo_seed');
end $$;
