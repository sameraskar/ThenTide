-- Seed: Showcase_Demo (Task 29.1, Req 20.1, 20.2, 20.3, 13.15, 13.20, 22.3, 12.18)
-- Applied under the demo_seed token (migration/seed role).
--
-- Schema facts the rows below satisfy:
--   * Persons: all 6 fictional personas are SHARED with template.sql (same ids, handles, kind demo_persona, scope showcase); both seeds insert them with identical values.
--   * capsules: filling_window and opening_horizon are NOT NULL; showcase rows need snapshot_label; SEALED/OPENED need sealed_at and opens_at (opens_at > sealed_at).
--   * capsule_contract_versions: primary key (capsule_id, version_no); canonical_text is app.contract_canonical_text(...) and canonical_sha256 its sha256 (trigger tt10).
--   * Roster (tt50, checked at commit): every group capsule stored SEALED/OPENED has >= 2 capsule_members rows, matching capsule_roster_snapshots rows, and frozen_at = sealed_at.
--     Personal capsules have zero capsule_roster_snapshots rows.
--   * Triggers: every showcase write needs the demo_seed token (tt10, session_user postgres or supabase_admin).
--   * contribution_payloads.payload_sha256 is recomputed by trigger tt40; the value written is a placeholder digest of the body.
--   * Events: event_records need body and prediction_subkind for kind prediction; showcase events carry snapshot_phase and snapshot_label so no clock is evaluated (Req 20.2, 9.23).

do $$
declare
  -- Personas (shared verbatim with template.sql)
  v_p1 uuid := '00000000-0000-0000-0001-000000000001'::uuid;
  v_p2 uuid := '00000000-0000-0000-0001-000000000002'::uuid;
  v_p3 uuid := '00000000-0000-0000-0001-000000000003'::uuid;
  v_p4 uuid := '00000000-0000-0000-0001-000000000004'::uuid;
  v_p5 uuid := '00000000-0000-0000-0001-000000000005'::uuid;
  v_p6 uuid := '00000000-0000-0000-0001-000000000006'::uuid;

  -- Showcase Capsules: paired Before/After snapshots (sharing showcase_group_key) plus additional showcase capsules
  v_group_key text := 'showcase_founders_capsule';
  v_sealed_cap_id uuid := 'c0000001-0000-0000-0000-000000000001'::uuid;
  v_opened_cap_id uuid := 'c0000001-0000-0000-0000-000000000002'::uuid;
  v_kelp_cap_id   uuid := 'c0000001-0000-0000-0000-000000000003'::uuid;
  v_grid_cap_id   uuid := 'c0000001-0000-0000-0000-000000000004'::uuid;

  -- Showcase Events (Mars Recovery [DURING], Pacific Kelp Reef [AFTER], Urban Microgrid [BEFORE]) and their records
  v_event_id      uuid := 'e0000002-0000-0000-0000-000000000001'::uuid;
  v_event_kelp_id uuid := 'e0000002-0000-0000-0000-000000000002'::uuid;
  v_event_grid_id uuid := 'e0000002-0000-0000-0000-000000000003'::uuid;

  v_rec_1 uuid := 'e0000005-0000-0000-0000-000000000001'::uuid;
  v_rec_2 uuid := 'e0000005-0000-0000-0000-000000000002'::uuid;
  v_rec_3 uuid := 'e0000005-0000-0000-0000-000000000003'::uuid;
  v_rec_4 uuid := 'e0000005-0000-0000-0000-000000000004'::uuid;
  v_rec_5 uuid := 'e0000005-0000-0000-0000-000000000005'::uuid;
  v_rec_6 uuid := 'e0000005-0000-0000-0000-000000000006'::uuid;
  v_rec_7 uuid := 'e0000005-0000-0000-0000-000000000007'::uuid;
  v_rec_8 uuid := 'e0000005-0000-0000-0000-000000000008'::uuid;
  v_rec_9 uuid := 'e0000005-0000-0000-0000-000000000009'::uuid;

  -- Early Open Request
  v_eor_id uuid := '00000000-0000-0000-0003-000000000001'::uuid;

  -- Contributions
  v_contrib_sealed_1 uuid := 'c0000003-0000-0000-0000-000000000001'::uuid;
  v_contrib_opened_1 uuid := 'c0000003-0000-0000-0000-000000000002'::uuid;
  v_contrib_opened_2 uuid := 'c0000003-0000-0000-0000-000000000003'::uuid;
  v_contrib_opened_3 uuid := 'c0000003-0000-0000-0000-000000000004'::uuid;
  v_contrib_kelp_1   uuid := 'c0000003-0000-0000-0000-000000000005'::uuid;
  v_contrib_kelp_2   uuid := 'c0000003-0000-0000-0000-000000000006'::uuid;
  v_contrib_kelp_3   uuid := 'c0000003-0000-0000-0000-000000000007'::uuid;
  v_contrib_grid_1   uuid := 'c0000003-0000-0000-0000-000000000008'::uuid;

  -- Presentations
  v_pres_id      uuid := 'a0000001-0000-0000-0000-000000000001'::uuid;
  v_pres_kelp_id uuid := 'a0000001-0000-0000-0000-000000000002'::uuid;

  -- Reflections on opened showcase capsules
  v_ref_opened_1 uuid := 'f0000001-0000-0000-0000-000000000001'::uuid;
  v_ref_opened_2 uuid := 'f0000001-0000-0000-0000-000000000002'::uuid;
  v_ref_kelp_1   uuid := 'f0000001-0000-0000-0000-000000000003'::uuid;

  -- Annual Record (Req 22.3)
  v_annual_cap_id uuid := 'c0000004-0000-0000-0000-000000002026'::uuid;
  v_annual_rec_id uuid := 'a0000002-0000-0000-0000-000000002026'::uuid;

  v_filling_started timestamptz := '2026-03-02T12:00:00Z'::timestamptz;   -- sealed_at - P30D
  v_sealed_at timestamptz := '2026-04-01T12:00:00Z'::timestamptz;         -- sealing deadline = seal time
  v_opens_at timestamptz := '2026-10-01T12:00:00Z'::timestamptz;          -- sealed_at + P6M

  v_types app.contribution_type[] := array['text', 'prediction']::app.contribution_type[];
  v_contract_text text;
begin
  -- Canonical contract text (Req 25.1): verified by trigger tt10_contract_canonical_guard.
  v_contract_text := app.contract_canonical_text(1, 'P30D'::app.filling_window, v_sealed_at, 'P6M'::app.opening_horizon,
                                                 'PUBLIC_ON_OPENING'::app.visibility, v_types, null);

  -- Enable demo_seed exception to permit showcase writes through integrity triggers
  perform private.enable_exception('demo_seed');

  -- 1. Showcase Personas (6 personas, shared verbatim with template.sql)
  insert into public.profiles (id, kind, handle, display_name, bio, demo_scope)
  values
    (v_p1, 'demo_persona', 'maya_chen', 'Maya Chen', 'Aerospace systems engineer and archival curator.', 'showcase'),
    (v_p2, 'demo_persona', 'liam_ross', 'Liam Ross', 'Mission chronologist tracking sample return flight paths.', 'showcase'),
    (v_p3, 'demo_persona', 'elena_rostova', 'Elena Rostova', 'Planetary geologist and deep-space observer.', 'showcase'),
    (v_p4, 'demo_persona', 'tariq_mansour', 'Tariq Mansour', 'Marine restoration biologist logging kelp reef transects.', 'showcase'),
    (v_p5, 'demo_persona', 'nora_lindqvist', 'Nora Lindqvist', 'Microgrid researcher documenting neighborhood energy resilience.', 'showcase'),
    (v_p6, 'demo_persona', 'kenji_sato', 'Kenji Sato', 'Ocean sensor engineer archiving tide and thermistor telemetry.', 'showcase')
  on conflict (id) do update set
    handle = excluded.handle,
    display_name = excluded.display_name,
    bio = excluded.bio;

  -- 2. Group & Personal Showcase Capsules (Req 20.1, 20.2)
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

  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, opened_at, public_release_checked_at, in_force_version, created_at,
    demo_scope, snapshot_label
  ) values (
    v_kelp_cap_id, 'group', v_p4, 'Pacific Kelp Reef Recovery Pact', 'Six-month ecological baseline, dive logs, and post-season canopy harvest outcome.',
    'OPENED', 'PUBLIC_ON_OPENING', 'P30D', 'P6M',
    v_filling_started, v_sealed_at, v_sealed_at, v_opens_at, v_opens_at, v_opens_at, v_opens_at, 1, v_filling_started,
    'showcase', 'After opening'
  ) on conflict (id) do nothing;

  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, created_at,
    demo_scope, snapshot_label
  ) values (
    v_grid_cap_id, 'personal', v_p5, 'East Bay Microgrid Winter Baseline', 'Personal forecast on community battery peak-shaving capacity locked before winter loads.',
    'SEALED', 'PUBLIC_ON_OPENING', 'P30D', 'P6M',
    v_filling_started, v_sealed_at, v_sealed_at, v_opens_at, v_opens_at, v_filling_started,
    'showcase', 'Before opening'
  ) on conflict (id) do nothing;

  -- 3. Frozen Contract Versions and acceptances for showcase group capsules
  insert into public.capsule_contract_versions (
    capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types,
    proposed_by, created_at, demo_scope
  ) values
    (v_sealed_cap_id, 1, v_contract_text, sha256(convert_to(v_contract_text, 'UTF8')), 'P30D', v_sealed_at, 'P6M', 'PUBLIC_ON_OPENING', v_types, v_p1, v_filling_started, 'showcase'),
    (v_opened_cap_id, 1, v_contract_text, sha256(convert_to(v_contract_text, 'UTF8')), 'P30D', v_sealed_at, 'P6M', 'PUBLIC_ON_OPENING', v_types, v_p1, v_filling_started, 'showcase'),
    (v_kelp_cap_id,   1, v_contract_text, sha256(convert_to(v_contract_text, 'UTF8')), 'P30D', v_sealed_at, 'P6M', 'PUBLIC_ON_OPENING', v_types, v_p4, v_filling_started, 'showcase')
  on conflict (capsule_id, version_no) do nothing;

  insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, demo_scope)
  values
    (v_sealed_cap_id, 1, v_p1, v_filling_started, 'showcase'),
    (v_sealed_cap_id, 1, v_p2, v_filling_started, 'showcase'),
    (v_sealed_cap_id, 1, v_p3, v_filling_started, 'showcase'),
    (v_opened_cap_id, 1, v_p1, v_filling_started, 'showcase'),
    (v_opened_cap_id, 1, v_p2, v_filling_started, 'showcase'),
    (v_opened_cap_id, 1, v_p3, v_filling_started, 'showcase'),
    (v_kelp_cap_id,   1, v_p4, v_filling_started, 'showcase'),
    (v_kelp_cap_id,   1, v_p6, v_filling_started, 'showcase'),
    (v_kelp_cap_id,   1, v_p1, v_filling_started, 'showcase')
  on conflict (capsule_id, version_no, user_id) do nothing;

  -- Accepted members and frozen roster snapshots (one snapshot per member, frozen_at = sealed_at; checked at commit by tt50)
  insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope)
  values
    (v_sealed_cap_id, v_p1, 1, v_filling_started, true,  'showcase'),
    (v_sealed_cap_id, v_p2, 1, v_filling_started, false, 'showcase'),
    (v_sealed_cap_id, v_p3, 1, v_filling_started, false, 'showcase'),
    (v_opened_cap_id, v_p1, 1, v_filling_started, true,  'showcase'),
    (v_opened_cap_id, v_p2, 1, v_filling_started, false, 'showcase'),
    (v_opened_cap_id, v_p3, 1, v_filling_started, false, 'showcase'),
    (v_kelp_cap_id,   v_p4, 1, v_filling_started, true,  'showcase'),
    (v_kelp_cap_id,   v_p6, 1, v_filling_started, false, 'showcase'),
    (v_kelp_cap_id,   v_p1, 1, v_filling_started, false, 'showcase')
  on conflict (capsule_id, user_id) do nothing;

  insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope)
  values
    (v_sealed_cap_id, v_p1, v_sealed_at, 'showcase'),
    (v_sealed_cap_id, v_p2, v_sealed_at, 'showcase'),
    (v_sealed_cap_id, v_p3, v_sealed_at, 'showcase'),
    (v_opened_cap_id, v_p1, v_sealed_at, 'showcase'),
    (v_opened_cap_id, v_p2, v_sealed_at, 'showcase'),
    (v_opened_cap_id, v_p3, v_sealed_at, 'showcase'),
    (v_kelp_cap_id,   v_p4, v_sealed_at, 'showcase'),
    (v_kelp_cap_id,   v_p6, v_sealed_at, 'showcase'),
    (v_kelp_cap_id,   v_p1, v_sealed_at, 'showcase')
  on conflict (capsule_id, user_id) do nothing;

  -- 4. Early Open Request with at least 1 Vote (Req 20.1)
  insert into public.early_open_requests (id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, demo_scope, snapshot_label)
  values (v_eor_id, v_sealed_cap_id, v_p1, '2026-09-01T12:00:00Z'::timestamptz, 'PENDING', v_sealed_at, v_sealed_at + interval '168 hours', 'showcase', 'Before opening')
  on conflict (id) do nothing;

  insert into public.early_open_votes (request_id, capsule_id, voter_id, decision, voted_at, demo_scope)
  values (v_eor_id, v_sealed_cap_id, v_p2, 'ACCEPT', v_sealed_at, 'showcase')
  on conflict (request_id, voter_id) do nothing;

  -- 5. Canonical Showcase Events across all 3 lifecycle phases (Req 20.1, 20.2, 9.23)
  insert into public.events (
    id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, status, outcome_summary, snapshot_phase, snapshot_label, demo_scope
  ) values
    (
      v_event_id, 'demo-mars-recovery-2026', 'Mars Sample Return Touchdown', 'science_research'::app.event_category,
      '2026-09-20T00:00:00Z'::timestamptz, '2026-09-30T23:59:59Z'::timestamptz, '2026-09-20T00:00:00Z'::timestamptz,
      'live'::app.event_status, null, 'DURING'::app.event_phase, 'During the event', 'showcase'
    ),
    (
      v_event_kelp_id, 'demo-kelp-reef-restoration-2026', 'Pacific Kelp Reef Restoration Check-In', 'environment_climate'::app.event_category,
      '2026-07-05T08:00:00Z'::timestamptz, '2026-07-12T20:00:00Z'::timestamptz, '2026-07-05T08:00:00Z'::timestamptz,
      'ended'::app.event_status, 'Canopy density increased 34% above baseline across six monitored coves with stable thermistor cold-water upwelling.', 'AFTER'::app.event_phase, 'After opening', 'showcase'
    ),
    (
      v_event_grid_id, 'demo-urban-microgrid-commons-2026', 'Urban Solar Microgrid Winter Trial', 'technology_innovation'::app.event_category,
      '2026-12-05T08:00:00Z'::timestamptz, '2026-12-12T20:00:00Z'::timestamptz, '2026-12-05T08:00:00Z'::timestamptz,
      'scheduled'::app.event_status, null, 'BEFORE'::app.event_phase, 'Before the event', 'showcase'
    )
  on conflict (slug) do update set
    outcome_summary = excluded.outcome_summary,
    snapshot_phase = excluded.snapshot_phase,
    snapshot_label = excluded.snapshot_label;

  insert into public.event_records (id, event_id, author_id, kind, prediction_subkind, body, snapshot_phase, snapshot_label, demo_scope)
  values
    (v_rec_1, v_event_id, v_p1, 'prediction', 'prediction', 'Expecting parachute deployment within 5 km of primary target.', 'BEFORE', 'Before the event', 'showcase'),
    (v_rec_2, v_event_id, v_p2, 'live_experience', null, 'Live beacon telemetry received with intact heat shield confirmation.', 'DURING', 'During the event', 'showcase'),
    (v_rec_3, v_event_id, v_p3, 'event_reflection', null, 'The pristine condition of the sample seals exceeded expectations.', 'AFTER', 'After the event', 'showcase'),
    (v_rec_4, v_event_kelp_id, v_p4, 'prediction', 'prediction', 'Forecasting at least 25% canopy density rebound in the outer cove once sea urchin grazing pressure drops below 2 per square meter.', 'BEFORE', 'Before opening', 'showcase'),
    (v_rec_5, v_event_kelp_id, v_p6, 'live_experience', null, 'Mooring thermistor loggers pulled cleanly at 18 meters while water temperatures remained 1.4 C cooler than the five-year summer average.', 'DURING', 'After opening', 'showcase'),
    (v_rec_6, v_event_kelp_id, v_p1, 'event_reflection', null, 'Final photogrammetry transects confirmed 34% recovery and juvenile abalone settlement along every seeded line.', 'AFTER', 'After opening', 'showcase'),
    (v_rec_7, v_event_grid_id, v_p5, 'prediction', 'prediction', 'Neighborhood battery clusters will absorb 70% of the 17:00-20:00 evening ramp without pulling feeder power.', 'BEFORE', 'Before the event', 'showcase'),
    (v_rec_8, v_event_grid_id, v_p2, 'live_experience', null, 'Sub-second inverter transfer test completed across Block B duplexes during scheduled cloud transient.', 'DURING', 'Before the event', 'showcase'),
    (v_rec_9, v_event_grid_id, v_p3, 'event_reflection', null, 'Post-trial inverter logs highlighted clear gains from peer-to-peer solar surplus sharing.', 'AFTER', 'Before the event', 'showcase')
  on conflict (id) do nothing;

  -- 6. Contributions and payloads
  -- Sealed snapshots: metadata stored, payload unreadable through the sealed barrier (Req 20.3)
  insert into public.capsule_contributions (
    id, capsule_id, author_id, content_type, created_at, publish_publicly, ai_processing_consent,
    content_check_status, moderation_state, demo_scope, snapshot_label
  ) values
    (v_contrib_sealed_1, v_sealed_cap_id, v_p1, 'prediction', v_sealed_at, true, false, 'passed', 'visible', 'showcase', 'Before opening'),
    (v_contrib_grid_1,   v_grid_cap_id,   v_p5, 'prediction', v_sealed_at, true, false, 'passed', 'visible', 'showcase', 'Before opening')
  on conflict (id) do nothing;

  insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope)
  values
    (v_contrib_sealed_1, 'Sealed prediction regarding soil canister telemetry.', sha256(convert_to('Sealed prediction regarding soil canister telemetry.', 'UTF8')), 'showcase'),
    (v_contrib_grid_1, 'East Bay feeder batteries should sustain four hours of islanded evening load.', sha256(convert_to('East Bay feeder batteries should sustain four hours of islanded evening load.', 'UTF8')), 'showcase')
  on conflict (contribution_id) do nothing;

  -- Opened snapshots: 6 eligible public showcase contributions
  insert into public.capsule_contributions (
    id, capsule_id, author_id, content_type, created_at, publish_publicly, ai_processing_consent,
    content_check_status, moderation_state, demo_scope, snapshot_label
  ) values
    (v_contrib_opened_1, v_opened_cap_id, v_p1, 'prediction', v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening'),
    (v_contrib_opened_2, v_opened_cap_id, v_p2, 'text',       v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening'),
    (v_contrib_opened_3, v_opened_cap_id, v_p3, 'text',       v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening'),
    (v_contrib_kelp_1,   v_kelp_cap_id,   v_p4, 'prediction', v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening'),
    (v_contrib_kelp_2,   v_kelp_cap_id,   v_p6, 'text',       v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening'),
    (v_contrib_kelp_3,   v_kelp_cap_id,   v_p1, 'text',       v_sealed_at, true, true, 'passed', 'visible', 'showcase', 'After opening')
  on conflict (id) do nothing;

  insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope)
  values
    (v_contrib_opened_1, 'Our pre-mission estimate projected 80% containment probability.', sha256(convert_to('Our pre-mission estimate projected 80% containment probability.', 'UTF8')), 'showcase'),
    (v_contrib_opened_2, 'Instrumentation telemetry during atmospheric transit held stable.', sha256(convert_to('Instrumentation telemetry during atmospheric transit held stable.', 'UTF8')), 'showcase'),
    (v_contrib_opened_3, 'Initial spectral readings indicate unaltered mineralogical matrices.', sha256(convert_to('Initial spectral readings indicate unaltered mineralogical matrices.', 'UTF8')), 'showcase'),
    (v_contrib_kelp_1,   'If bottom temperatures stay below 13 C through August, macrocystis frond density will double across our outer mooring lines.', sha256(convert_to('If bottom temperatures stay below 13 C through August, macrocystis frond density will double across our outer mooring lines.', 'UTF8')), 'showcase'),
    (v_contrib_kelp_2,   'Acoustic thermistor array calibrated across Stations North-2 and South-4 before the spring upwelling peak.', sha256(convert_to('Acoustic thermistor array calibrated across Stations North-2 and South-4 before the spring upwelling peak.', 'UTF8')), 'showcase'),
    (v_contrib_kelp_3,   'Shared aerial drone orthomosaics logged at low tide as baseline reference geometry for October opening comparisons.', sha256(convert_to('Shared aerial drone orthomosaics logged at low tide as baseline reference geometry for October opening comparisons.', 'UTF8')), 'showcase')
  on conflict (contribution_id) do nothing;

  -- 7. Then-vs-Now Presentations with canonical perspectives, demo-labelled (Req 20.1, 13.15, 13.20, 12.18)
  insert into public.then_now_presentations (
    id, contribution_id, known_then, happened_later, bigger_picture, perspectives, outcome, status, prompt_version, model, generated_at, is_demo_content, demo_scope
  ) values
    (
      v_pres_id, v_contrib_opened_1,
      jsonb_build_object('title', 'Mission Outcome: Projected vs Realized Containment',
                         'text', 'At sealing, the team projected conservative containment thresholds with notable concern regarding deceleration turbulence.'),
      jsonb_build_object('text', 'Upon opening, telemetry and canister inspections revealed full hermetic stability with zero seal degradation.'),
      jsonb_build_object('text', 'Independent hardware teams confirmed that conservative thermal margins paid off during re-entry peak heating. Demo content.'),
      jsonb_build_array(
        jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_opened_2), 'text', 'Exceeded initial structural expectations (Maya Chen, Systems Lead). Demo data.', 'citationIds', '[]'::jsonb),
        jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_opened_3), 'text', 'Atmospheric transit timing matched nominal trajectory (Liam Ross, Chronologist). Demo data.', 'citationIds', '[]'::jsonb)
      ),
      'measurable', 'ready', 'demo-v1', 'demo-seed', v_opens_at, true, 'showcase'
    ),
    (
      v_pres_kelp_id, v_contrib_kelp_1,
      jsonb_build_object('title', 'Kelp Canopy Recovery vs Spring Thermal Assumptions',
                         'text', 'At sealing in April, researchers conditioned canopy doubling on sustained cold-water upwelling under 13 C.'),
      jsonb_build_object('text', 'By October opening, continuous logger series verified 12.1 C average bottom temperatures and 2.1x frond density along seeded lines.'),
      jsonb_build_object('text', 'Paired mooring telemetry and aerial orthomosaics show how pre-registered ecological hypotheses prevent hindsight bias. Demo content.'),
      jsonb_build_array(
        jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_kelp_2), 'text', 'Mooring thermistors stayed below threshold for 19 consecutive weeks (Kenji Sato, Sensor Engineer). Demo data.', 'citationIds', '[]'::jsonb),
        jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_kelp_3), 'text', 'Low-tide orthomosaics confirmed canopy expansion beyond the seeded core (Maya Chen, Archival Curator). Demo data.', 'citationIds', '[]'::jsonb)
      ),
      'measurable', 'ready', 'demo-v1', 'demo-seed', v_opens_at, true, 'showcase'
    )
  on conflict (id) do nothing;

  -- Reflections on opened showcase capsules (Now section)
  insert into public.contribution_reflections (id, contribution_id, author_id, body, created_at, moderation_state, demo_scope)
  values
    (v_ref_opened_1, v_contrib_opened_1, v_p2, 'Looking back from October, locking the containment forecast before launch kept our post-landing review honest and specific.', '2026-10-02T15:30:00Z'::timestamptz, 'visible', 'showcase'),
    (v_ref_opened_2, v_contrib_opened_1, v_p3, 'Mineralogical preservation matched the cleanest pre-flight laboratory simulations we ran in February.', '2026-10-03T09:15:00Z'::timestamptz, 'visible', 'showcase'),
    (v_ref_kelp_1,   v_contrib_kelp_1,   v_p6, 'Having the raw April prediction beside the autumn transect counts made the seasonal thermistor dataset immediately meaningful for new volunteers.', '2026-10-04T11:00:00Z'::timestamptz, 'visible', 'showcase')
  on conflict (id) do nothing;

  -- 8. Annual Record for 2026 with 5 eligible items (Req 22.3)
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
    (v_annual_rec_id, v_contrib_opened_3, null, 'showcase'),
    (v_annual_rec_id, v_contrib_kelp_1,   null, 'showcase'),
    (v_annual_rec_id, v_contrib_kelp_2,   null, 'showcase')
  on conflict (annual_record_id, contribution_id) do nothing;

  -- Disable demo_seed exception token
  perform private.disable_exception('demo_seed');
end $$;
