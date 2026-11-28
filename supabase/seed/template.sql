-- Seed: Demo_Template (Task 29.2, Req 20.6, 20.7, 20.8)
-- Applied under the demo_seed token (migration/seed role).
--
-- Schema & trigger constraints satisfied:
--   * capsules: initial clock is 2026-06-01T12:00:00Z. Covers FILLING group (invitations), SEALED group (pending early-open request + future opening),
--     a second SEALED group capsule (coastal kelp baseline), and an already-OPENED personal capsule for immediate Then-vs-Now inspection.
--   * capsule_contract_versions: primary key (capsule_id, version_no); canonical_text comes from app.contract_canonical_text and canonical_sha256 is its sha256 (trigger tt10).
--   * commit-time roster check (tt50): every SEALED or OPENED group capsule has >= 2 members, matching snapshot rows, and frozen_at = sealed_at;
--     FILLING and personal capsules have zero capsule_roster_snapshots rows.
--   * profiles: all 6 personas are SHARED persona profiles (same ids and handles as showcase.sql, scope showcase) and are never cloned.
--   * contribution_payloads.payload_sha256 is recomputed by trigger tt40.
--   * then_now_presentations: unique (contribution_id, prompt_version).

do $$
declare
  v_template_id text := 'thentide-v1';
  v_initial_clock timestamptz := '2026-06-01T12:00:00Z'::timestamptz;
  v_placeholder_id uuid := '00000000-0000-0000-0000-000000000001'::uuid;

  -- Shared personas (identical to showcase.sql)
  v_p1 uuid := '00000000-0000-0000-0001-000000000001'::uuid;
  v_p2 uuid := '00000000-0000-0000-0001-000000000002'::uuid;
  v_p3 uuid := '00000000-0000-0000-0001-000000000003'::uuid;
  v_p4 uuid := '00000000-0000-0000-0001-000000000004'::uuid;
  v_p5 uuid := '00000000-0000-0000-0001-000000000005'::uuid;
  v_p6 uuid := '00000000-0000-0000-0001-000000000006'::uuid;

  -- Template Capsules (FILLING, 2 SEALED, 1 already-OPENED personal)
  v_cap_filling_id  uuid := 'c0000004-0000-0000-0000-000000000001'::uuid;
  v_cap_sealed_id   uuid := 'c0000004-0000-0000-0000-000000000002'::uuid;
  v_cap_kelp_id     uuid := 'c0000004-0000-0000-0000-000000000003'::uuid;
  v_cap_opened_id   uuid := 'c0000004-0000-0000-0000-000000000004'::uuid;

  -- Template Invitations (2 pending persona invitations on the FILLING capsule)
  v_inv_id   uuid := '00000000-0000-0000-0004-000000000001'::uuid;
  v_inv_id_2 uuid := '00000000-0000-0000-0004-000000000002'::uuid;

  -- Template Early Open Request on Project Milestone Horizons (v_p2 already accepted; v_p1 pending vote)
  v_eor_id uuid := '00000000-0000-0000-0003-000000000002'::uuid;

  -- Template Events (3 multi-phase events) and their 9 records
  v_event_id      uuid := 'e0000003-0000-0000-0000-000000000001'::uuid;
  v_event_kelp_id uuid := 'e0000003-0000-0000-0000-000000000002'::uuid;
  v_event_grid_id uuid := 'e0000003-0000-0000-0000-000000000003'::uuid;

  v_rec_1 uuid := 'e0000004-0000-0000-0000-000000000001'::uuid;
  v_rec_2 uuid := 'e0000004-0000-0000-0000-000000000002'::uuid;
  v_rec_3 uuid := 'e0000004-0000-0000-0000-000000000003'::uuid;
  v_rec_4 uuid := 'e0000004-0000-0000-0000-000000000004'::uuid;
  v_rec_5 uuid := 'e0000004-0000-0000-0000-000000000005'::uuid;
  v_rec_6 uuid := 'e0000004-0000-0000-0000-000000000006'::uuid;
  v_rec_7 uuid := 'e0000004-0000-0000-0000-000000000007'::uuid;
  v_rec_8 uuid := 'e0000004-0000-0000-0000-000000000008'::uuid;
  v_rec_9 uuid := 'e0000004-0000-0000-0000-000000000009'::uuid;

  -- Template Contributions
  v_contrib_1         uuid := 'c0000006-0000-0000-0000-000000000001'::uuid;
  v_contrib_2         uuid := 'c0000006-0000-0000-0000-000000000002'::uuid;
  v_contrib_3         uuid := 'c0000006-0000-0000-0000-000000000003'::uuid;
  v_contrib_filling_1 uuid := 'c0000006-0000-0000-0000-000000000004'::uuid;
  v_contrib_kelp_1    uuid := 'c0000006-0000-0000-0000-000000000005'::uuid;
  v_contrib_kelp_2    uuid := 'c0000006-0000-0000-0000-000000000006'::uuid;
  v_contrib_kelp_3    uuid := 'c0000006-0000-0000-0000-000000000007'::uuid;
  v_contrib_opened_1  uuid := 'c0000006-0000-0000-0000-000000000008'::uuid;

  -- Presentations
  v_pres_id        uuid := 'a0000002-0000-0000-0000-000000000001'::uuid;
  v_pres_kelp_id   uuid := 'a0000002-0000-0000-0000-000000000002'::uuid;
  v_pres_opened_id uuid := 'a0000002-0000-0000-0000-000000000003'::uuid;

  -- Reflection on the already-OPENED personal capsule
  v_ref_opened_1 uuid := 'f0000002-0000-0000-0000-000000000001'::uuid;

  v_filling_started   timestamptz := '2026-05-16T12:00:00Z'::timestamptz;
  v_filling_deadline  timestamptz := '2026-06-15T12:00:00Z'::timestamptz;
  v_sealed_time       timestamptz := '2026-05-11T12:00:00Z'::timestamptz;
  v_sealed_started    timestamptz := '2026-04-11T12:00:00Z'::timestamptz;
  v_opens_time        timestamptz := '2026-06-10T12:00:00Z'::timestamptz;
  v_kelp_started      timestamptz := '2026-04-19T12:00:00Z'::timestamptz;
  v_kelp_sealed_time  timestamptz := '2026-05-19T12:00:00Z'::timestamptz;
  v_kelp_opens_time   timestamptz := '2026-06-18T12:00:00Z'::timestamptz;
  v_pers_started      timestamptz := '2026-03-16T12:00:00Z'::timestamptz;
  v_pers_sealed_time  timestamptz := '2026-04-15T12:00:00Z'::timestamptz;
  v_pers_opens_time   timestamptz := '2026-05-15T12:00:00Z'::timestamptz;

  v_types app.contribution_type[] := array['text', 'prediction']::app.contribution_type[];
  v_text_filling text;
  v_text_sealed text;
  v_text_kelp text;
begin
  -- Canonical contract texts (Req 25.1): verified by trigger tt10_contract_canonical_guard.
  v_text_filling := app.contract_canonical_text(1, 'P30D'::app.filling_window, v_filling_deadline, 'P30D'::app.opening_horizon,
                                                'PUBLIC_ON_OPENING'::app.visibility, v_types, null);
  v_text_sealed := app.contract_canonical_text(1, 'P30D'::app.filling_window, v_sealed_time, 'P30D'::app.opening_horizon,
                                               'PUBLIC_ON_OPENING'::app.visibility, v_types, null);
  v_text_kelp := app.contract_canonical_text(1, 'P30D'::app.filling_window, v_kelp_sealed_time, 'P30D'::app.opening_horizon,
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

  -- 2. Placeholder profile and shared showcase personas (identical to showcase.sql)
  insert into public.profiles (id, kind, handle, display_name, bio, demo_scope)
  values
    (v_placeholder_id, 'demo_persona', 'operator_placeholder', 'Demo Operator', 'Placeholder profile replaced by session operator upon cloning.', 'template'),
    (v_p1, 'demo_persona', 'maya_chen', 'Maya Chen', 'Aerospace systems engineer and archival curator.', 'showcase'),
    (v_p2, 'demo_persona', 'liam_ross', 'Liam Ross', 'Mission chronologist tracking sample return flight paths.', 'showcase'),
    (v_p3, 'demo_persona', 'elena_rostova', 'Elena Rostova', 'Planetary geologist and deep-space observer.', 'showcase'),
    (v_p4, 'demo_persona', 'tariq_mansour', 'Tariq Mansour', 'Marine restoration biologist logging kelp reef transects.', 'showcase'),
    (v_p5, 'demo_persona', 'nora_lindqvist', 'Nora Lindqvist', 'Microgrid researcher documenting neighborhood energy resilience.', 'showcase'),
    (v_p6, 'demo_persona', 'kenji_sato', 'Kenji Sato', 'Ocean sensor engineer archiving tide and thermistor telemetry.', 'showcase')
  on conflict (id) do nothing;

  -- 3. Demo Events whose Before, During, and After phases can each be reached by fast-forward (Req 20.6)
  insert into public.events (
    id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, status, outcome_summary, demo_scope
  ) values
    (
      v_event_id, 'demo-orbital-rendezvous', 'Orbital Module Rendezvous 2026', 'science_research'::app.event_category,
      '2026-06-05T00:00:00Z'::timestamptz, '2026-06-15T00:00:00Z'::timestamptz, '2026-06-05T00:00:00Z'::timestamptz,
      'scheduled'::app.event_status, 'Automated soft capture achieved on primary ring during first orbit window.', 'template'
    ),
    (
      v_event_kelp_id, 'demo-kelp-baseline-survey', 'Coastal Kelp Baseline Survey', 'environment_climate'::app.event_category,
      '2026-06-03T08:00:00Z'::timestamptz, '2026-06-07T20:00:00Z'::timestamptz, '2026-06-03T08:00:00Z'::timestamptz,
      'scheduled'::app.event_status, 'Survey confirmed cold-water thermocline stability across six coastal transects.', 'template'
    ),
    (
      v_event_grid_id, 'demo-microgrid-stress-test', 'Neighborhood Microgrid Load Balancing Trial', 'technology_innovation'::app.event_category,
      '2026-06-08T10:00:00Z'::timestamptz, '2026-06-16T18:00:00Z'::timestamptz, '2026-06-08T10:00:00Z'::timestamptz,
      'scheduled'::app.event_status, 'Community storage absorbed 72% of evening peak feeder load during simulated outage.', 'template'
    )
  on conflict (id) do update set
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    prediction_cutoff_at = excluded.prediction_cutoff_at,
    outcome_summary = excluded.outcome_summary;

  insert into public.event_records (id, event_id, author_id, kind, prediction_subkind, body, snapshot_phase, demo_scope)
  values
    (v_rec_1, v_event_id, v_p1, 'prediction', 'prediction', 'Predicting primary thruster burn within 3 minutes of scheduled acquisition.', 'BEFORE', 'template'),
    (v_rec_2, v_event_id, v_p2, 'live_experience', null, 'Real-time telemetry stream confirms proximity radar lock.', 'DURING', 'template'),
    (v_rec_3, v_event_id, v_p3, 'event_reflection', null, 'Automated soft capture succeeded on the initial docking pass.', 'AFTER', 'template'),
    (v_rec_4, v_event_kelp_id, v_p4, 'prediction', 'prediction', 'Expecting cold-water upwelling under 13 C to raise juvenile kelp density by at least 20%.', 'BEFORE', 'template'),
    (v_rec_5, v_event_kelp_id, v_p6, 'live_experience', null, 'Divers retrieved all 12 thermistor buoys with unbroken calibration logs.', 'DURING', 'template'),
    (v_rec_6, v_event_kelp_id, v_p1, 'event_reflection', null, 'Transect stitch shows 28% new canopy growth relative to the spring baseline.', 'AFTER', 'template'),
    (v_rec_7, v_event_grid_id, v_p5, 'prediction', 'expectation', 'Battery inverters will ride through simulated feeder disconnect with < 40 ms flicker.', 'BEFORE', 'template'),
    (v_rec_8, v_event_grid_id, v_placeholder_id, 'live_experience', null, 'Observed seamless islanding transition at substation meter 3 during evening load ramp.', 'DURING', 'template'),
    (v_rec_9, v_event_grid_id, v_p2, 'event_reflection', null, 'Feeder import fell 72% over the peak window, matching neighborhood storage targets.', 'AFTER', 'template')
  on conflict (id) do nothing;

  -- 4. FILLING Group Capsule with pending persona invitations and an initial contribution
  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, in_force_version, created_at, demo_scope
  ) values (
    v_cap_filling_id, 'group', v_placeholder_id, 'Interactive Team Retrospective', 'Active filling capsule ready for member invitations and early reflections.',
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

  -- Pending persona invitations (expires_at <= created_at + 14 days)
  insert into public.invitations (id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, demo_scope)
  values
    (v_inv_id,   v_cap_filling_id, v_p2, v_placeholder_id, 'INVITED', v_initial_clock, v_filling_deadline, 'template'),
    (v_inv_id_2, v_cap_filling_id, v_p5, v_placeholder_id, 'INVITED', v_initial_clock, v_filling_deadline, 'template')
  on conflict (id) do nothing;

  -- 5. SEALED Group Capsules & Already-OPENED Personal Capsule
  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, in_force_version, created_at, demo_scope
  ) values
    (
      v_cap_sealed_id, 'group', v_placeholder_id, 'Project Milestone Horizons', 'Sealed retrospective capsule containing perspectives and milestone forecasts.',
      'SEALED', 'PUBLIC_ON_OPENING', 'P30D', 'P30D',
      v_sealed_started, v_sealed_time, v_sealed_time, v_opens_time, v_opens_time, 1, v_sealed_started, 'template'
    ),
    (
      v_cap_kelp_id, 'group', v_placeholder_id, 'Coastal Kelp Canopy Baseline', 'Sealed field transect predictions scheduled to unlock on June 18.',
      'SEALED', 'PUBLIC_ON_OPENING', 'P30D', 'P30D',
      v_kelp_started, v_kelp_sealed_time, v_kelp_sealed_time, v_kelp_opens_time, v_kelp_opens_time, 1, v_kelp_started, 'template'
    )
  on conflict (id) do nothing;

  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon,
    filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, opened_at, public_release_checked_at, created_at, demo_scope
  ) values (
    v_cap_opened_id, 'personal', v_placeholder_id, 'Personal Solstice Time Capsule', 'An already-opened personal capsule so you can explore a completed Then-vs-Now story right away.',
    'OPENED', 'PUBLIC_ON_OPENING', 'P30D', 'P30D',
    v_pers_started, v_pers_sealed_time, v_pers_sealed_time, v_pers_opens_time, v_pers_opens_time, v_pers_opens_time, v_pers_opens_time, v_pers_started, 'template'
  ) on conflict (id) do nothing;

  insert into public.capsule_contract_versions (
    capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types,
    proposed_by, created_at, demo_scope
  ) values
    (v_cap_sealed_id, 1, v_text_sealed, sha256(convert_to(v_text_sealed, 'UTF8')), 'P30D', v_sealed_time, 'P30D', 'PUBLIC_ON_OPENING', v_types, v_placeholder_id, v_sealed_started, 'template'),
    (v_cap_kelp_id,   1, v_text_kelp,   sha256(convert_to(v_text_kelp, 'UTF8')),   'P30D', v_kelp_sealed_time, 'P30D', 'PUBLIC_ON_OPENING', v_types, v_placeholder_id, v_kelp_started, 'template')
  on conflict (capsule_id, version_no) do nothing;

  insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, demo_scope)
  values
    (v_cap_sealed_id, 1, v_placeholder_id, v_sealed_started, 'template'),
    (v_cap_sealed_id, 1, v_p1, v_sealed_started, 'template'),
    (v_cap_sealed_id, 1, v_p2, v_sealed_started, 'template'),
    (v_cap_kelp_id,   1, v_placeholder_id, v_kelp_started, 'template'),
    (v_cap_kelp_id,   1, v_p4, v_kelp_started, 'template'),
    (v_cap_kelp_id,   1, v_p6, v_kelp_started, 'template')
  on conflict (capsule_id, version_no, user_id) do nothing;

  insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, demo_scope)
  values
    (v_cap_sealed_id, v_placeholder_id, 1, v_sealed_started, true,  'template'),
    (v_cap_sealed_id, v_p1,             1, v_sealed_started, false, 'template'),
    (v_cap_sealed_id, v_p2,             1, v_sealed_started, false, 'template'),
    (v_cap_kelp_id,   v_placeholder_id, 1, v_kelp_started,   true,  'template'),
    (v_cap_kelp_id,   v_p4,             1, v_kelp_started,   false, 'template'),
    (v_cap_kelp_id,   v_p6,             1, v_kelp_started,   false, 'template')
  on conflict (capsule_id, user_id) do nothing;

  -- Frozen roster: one snapshot per member, frozen_at = sealed_at (checked at commit by app.assert_roster_complete)
  insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope)
  values
    (v_cap_sealed_id, v_placeholder_id, v_sealed_time,      'template'),
    (v_cap_sealed_id, v_p1,             v_sealed_time,      'template'),
    (v_cap_sealed_id, v_p2,             v_sealed_time,      'template'),
    (v_cap_kelp_id,   v_placeholder_id, v_kelp_sealed_time, 'template'),
    (v_cap_kelp_id,   v_p4,             v_kelp_sealed_time, 'template'),
    (v_cap_kelp_id,   v_p6,             v_kelp_sealed_time, 'template')
  on conflict (capsule_id, user_id) do nothing;

  -- Active pending early-open request on Project Milestone Horizons (the requester, i.e. the operator placeholder, and v_p2 voted ACCEPT; v_p1 ready for simulated vote)
  insert into public.early_open_requests (id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, demo_scope)
  values (v_eor_id, v_cap_sealed_id, v_placeholder_id, '2026-06-08T12:00:00Z'::timestamptz, 'PENDING', v_initial_clock, '2026-06-08T12:00:00Z'::timestamptz, 'template')
  on conflict (id) do nothing;

  insert into public.early_open_votes (request_id, capsule_id, voter_id, decision, voted_at, simulated, demo_scope)
  values
    (v_eor_id, v_cap_sealed_id, v_p2,             'ACCEPT', v_initial_clock, false, 'template'),
    -- 2026-11-26: the requester is on the frozen roster (creator), so unanimity needs the operator's vote too. The operator cannot vote in the sandbox UI
    -- and an anonymous Demo_Session_Identity cannot call vote_early_open_request, so the template records the requester's ACCEPT (cloned to the operator).
    (v_eor_id, v_cap_sealed_id, v_placeholder_id, 'ACCEPT', v_initial_clock, false, 'template')
  on conflict (request_id, voter_id) do nothing;

  -- Contributions across FILLING, SEALED, and OPENED template capsules
  insert into public.capsule_contributions (
    id, capsule_id, author_id, content_type, created_at, publish_publicly, ai_processing_consent,
    content_check_status, moderation_state, demo_scope
  ) values
    (v_contrib_1,         v_cap_sealed_id,  v_placeholder_id, 'prediction', v_sealed_started,   true, true, 'passed', 'visible', 'template'),
    (v_contrib_2,         v_cap_sealed_id,  v_p1,             'text',       v_sealed_started,   true, true, 'passed', 'visible', 'template'),
    (v_contrib_3,         v_cap_sealed_id,  v_p2,             'text',       v_sealed_started,   true, true, 'passed', 'visible', 'template'),
    (v_contrib_filling_1, v_cap_filling_id, v_placeholder_id, 'text',       v_filling_started,  true, true, 'passed', 'visible', 'template'),
    (v_contrib_kelp_1,    v_cap_kelp_id,    v_placeholder_id, 'prediction', v_kelp_started,     true, true, 'passed', 'visible', 'template'),
    (v_contrib_kelp_2,    v_cap_kelp_id,    v_p4,             'text',       v_kelp_started,     true, true, 'passed', 'visible', 'template'),
    (v_contrib_kelp_3,    v_cap_kelp_id,    v_p6,             'text',       v_kelp_started,     true, true, 'passed', 'visible', 'template'),
    (v_contrib_opened_1,  v_cap_opened_id,  v_placeholder_id, 'prediction', v_pers_started,     true, true, 'passed', 'visible', 'template')
  on conflict (id) do nothing;

  insert into public.contribution_payloads (contribution_id, body_text, payload_sha256, demo_scope)
  values
    (v_contrib_1,         'Targeting full orbital telemetry capture by early June.', sha256(convert_to('Targeting full orbital telemetry capture by early June.', 'UTF8')), 'template'),
    (v_contrib_2,         'Payload thermal dissipation remained within 5% of laboratory baseline.', sha256(convert_to('Payload thermal dissipation remained within 5% of laboratory baseline.', 'UTF8')), 'template'),
    (v_contrib_3,         'Software ground control protocols synchronized successfully.', sha256(convert_to('Software ground control protocols synchronized successfully.', 'UTF8')), 'template'),
    (v_contrib_filling_1, 'Kickoff note: capture concrete team assumptions before the June 15 seal deadline.', sha256(convert_to('Kickoff note: capture concrete team assumptions before the June 15 seal deadline.', 'UTF8')), 'template'),
    (v_contrib_kelp_1,    'Predicting June upwelling will increase outer reef stipe counts by 25%.', sha256(convert_to('Predicting June upwelling will increase outer reef stipe counts by 25%.', 'UTF8')), 'template'),
    (v_contrib_kelp_2,    'Baseline quadrat grid mapped at 14m depth before summer swell.', sha256(convert_to('Baseline quadrat grid mapped at 14m depth before summer swell.', 'UTF8')), 'template'),
    (v_contrib_kelp_3,    'Salinity and thermistor probe array deployed with 15-minute logging intervals.', sha256(convert_to('Salinity and thermistor probe array deployed with 15-minute logging intervals.', 'UTF8')), 'template'),
    (v_contrib_opened_1,  'By May 15 I expect our community archive workflow to reach zero missed sealing handoffs.', sha256(convert_to('By May 15 I expect our community archive workflow to reach zero missed sealing handoffs.', 'UTF8')), 'template')
  on conflict (contribution_id) do nothing;

  -- Reflection on the already-OPENED personal capsule
  insert into public.contribution_reflections (id, contribution_id, author_id, body, created_at, moderation_state, demo_scope)
  values (
    v_ref_opened_1, v_contrib_opened_1, v_placeholder_id,
    'Looking back after May 15 opening: automated reminders cut missed handoffs cleanly while keeping sealed entries private until unlock.',
    '2026-05-20T14:00:00Z'::timestamptz, 'visible', 'template'
  ) on conflict (id) do nothing;

  -- Pre-cloned Then_vs_Now presentations with canonical perspectives (Req 20.6)
  insert into public.then_now_presentations (
    id, contribution_id, known_then, happened_later, bigger_picture, perspectives, outcome, status, prompt_version, model, generated_at,
    is_demo_content, demo_scope
  ) values
    (
      v_pres_id, v_contrib_1,
      jsonb_build_object('title', 'Simulation Horizon Analysis', 'text', 'At sealing, the team forecast measured progress with cautious sensor telemetry assumptions.'),
      jsonb_build_object('text', 'Upon opening, telemetry and system verification demonstrated complete alignment with baseline requirements.'),
      jsonb_build_object('text', 'Demo content: owner-seeded to illustrate sealed-until-opening verification.'),
      jsonb_build_array(
        jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_2), 'text', 'Telemetry protocols completed without divergence (Maya Chen, Systems Lead). Demo data.', 'citationIds', '[]'::jsonb),
        jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_3), 'text', 'Opening cadence verified across all checkpoints (Liam Ross, Mission Chronologist). Demo data.', 'citationIds', '[]'::jsonb)
      ),
      'measurable', 'ready', 'demo-v1', 'demo-seed', v_initial_clock,
      true, 'template'
    ),
    (
      v_pres_kelp_id, v_contrib_kelp_1,
      jsonb_build_object('title', 'Coastal Canopy Recovery Forecast', 'text', 'Baseline dive logs recorded slow early-spring growth pending cold-water upwelling.'),
      jsonb_build_object('text', 'June transects confirmed rapid holdfast attachment and 28% frond density expansion.'),
      jsonb_build_object('text', 'Demonstrates multi-contributor synthesis when a coastal ecological capsule unlocks. Demo content.'),
      jsonb_build_array(
        jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_kelp_2), 'text', 'Quadrat transects showed uniform recovery across shallow benches (Tariq Mansour). Demo data.', 'citationIds', '[]'::jsonb),
        jsonb_build_object('sourceRef', jsonb_build_object('type', 'contribution', 'id', v_contrib_kelp_3), 'text', 'Thermistor series corroborated colder water inflow throughout May (Kenji Sato). Demo data.', 'citationIds', '[]'::jsonb)
      ),
      'measurable', 'ready', 'demo-v1', 'demo-seed', v_initial_clock,
      true, 'template'
    ),
    (
      v_pres_opened_id, v_contrib_opened_1,
      jsonb_build_object('title', 'Personal Solstice Review', 'text', 'Forecast targeted zero missed capsule sealing handoffs by May 15.'),
      jsonb_build_object('text', 'Spring milestones closed on time and all sealed drafts transitioned cleanly at the horizon.'),
      jsonb_build_object('text', 'Demo content: immediately visible in the opened personal sandbox capsule before advancing the clock.'),
      '[]'::jsonb,
      'measurable', 'ready', 'demo-v1', 'demo-seed', v_pers_opens_time,
      true, 'template'
    )
  on conflict (id) do nothing;

  -- Disable demo_seed exception token
  perform private.disable_exception('demo_seed');
end $$;
