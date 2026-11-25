-- Seed: Canonical Events (Task 19.5, Req 8.1, 8.4, 8.6, 8.12)
-- NOT APPLIED. Applying seeds to the hosted dev project is part of gate 29.7 and needs the owner's explicit approval; no local database is used.
-- Follow-up 2026-11-22 (KH-12): category labels corrected to the real app.event_category values (sports, science_research, environment_climate, technology_innovation).
-- No demo_seed token is needed: events carries no frozen-demo trigger (0020) and these rows have demo_scope none.

do $$
declare
  v_parent_id uuid := 'e0000001-0000-0000-0000-000000000001'::uuid;
  v_child_id uuid  := 'e0000001-0000-0000-0000-000000000002'::uuid;
  v_event3_id uuid := 'e0000001-0000-0000-0000-000000000003'::uuid;
  v_event4_id uuid := 'e0000001-0000-0000-0000-000000000004'::uuid;
  v_event5_id uuid := 'e0000001-0000-0000-0000-000000000005'::uuid;
begin
  -- 1. Tournament Edition: World Cup 2026 (Parent Event, Req 8.12)
  insert into public.events (
    id,
    slug,
    title,
    category,
    starts_at,
    ends_at,
    prediction_cutoff_at,
    parent_event_id,
    status,
    demo_scope
  ) values (
    v_parent_id,
    'world-cup-2026',
    'FIFA World Cup 2026',
    'sports'::app.event_category,
    '2026-06-11T00:00:00Z'::timestamptz,
    '2026-07-19T23:59:59Z'::timestamptz,
    '2026-06-11T00:00:00Z'::timestamptz,
    null,
    'scheduled'::app.event_status,
    'none'::app.demo_scope
  )
  on conflict (slug) do update set
    title = excluded.title,
    category = excluded.category,
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    prediction_cutoff_at = excluded.prediction_cutoff_at;

  -- 2. Specific Match: Final Match (Child Event, depth 2, Req 8.4, 8.12)
  insert into public.events (
    id,
    slug,
    title,
    category,
    starts_at,
    ends_at,
    prediction_cutoff_at,
    parent_event_id,
    status,
    demo_scope
  ) values (
    v_child_id,
    'world-cup-2026-final',
    'FIFA World Cup 2026: Final Match',
    'sports'::app.event_category,
    '2026-07-19T19:00:00Z'::timestamptz,
    '2026-07-19T22:30:00Z'::timestamptz,
    '2026-07-19T18:00:00Z'::timestamptz,
    v_parent_id,
    'scheduled'::app.event_status,
    'none'::app.demo_scope
  )
  on conflict (slug) do update set
    title = excluded.title,
    category = excluded.category,
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    prediction_cutoff_at = excluded.prediction_cutoff_at,
    parent_event_id = excluded.parent_event_id;

  -- 3. Science and research: Artemis II Lunar Flyby (Req 8.2, 8.6)
  insert into public.events (
    id,
    slug,
    title,
    category,
    starts_at,
    ends_at,
    prediction_cutoff_at,
    parent_event_id,
    status,
    demo_scope
  ) values (
    v_event3_id,
    'artemis-ii-lunar-mission',
    'NASA Artemis II Crewed Lunar Flyby',
    'science_research'::app.event_category,
    '2026-09-15T12:00:00Z'::timestamptz,
    '2026-09-25T18:00:00Z'::timestamptz,
    '2026-09-15T11:00:00Z'::timestamptz,
    null,
    'scheduled'::app.event_status,
    'none'::app.demo_scope
  )
  on conflict (slug) do update set
    title = excluded.title,
    category = excluded.category,
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    prediction_cutoff_at = excluded.prediction_cutoff_at;

  -- 4. Environment and climate: COP31 Global Climate Summit (Req 8.2, 8.6)
  insert into public.events (
    id,
    slug,
    title,
    category,
    starts_at,
    ends_at,
    prediction_cutoff_at,
    parent_event_id,
    status,
    demo_scope
  ) values (
    v_event4_id,
    'cop31-climate-summit',
    'COP31 UN Climate Change Conference',
    'environment_climate'::app.event_category,
    '2026-11-09T08:00:00Z'::timestamptz,
    '2026-11-20T18:00:00Z'::timestamptz,
    '2026-11-09T08:00:00Z'::timestamptz,
    null,
    'scheduled'::app.event_status,
    'none'::app.demo_scope
  )
  on conflict (slug) do update set
    title = excluded.title,
    category = excluded.category,
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    prediction_cutoff_at = excluded.prediction_cutoff_at;

  -- 5. Technology and innovation: Global Frontier AI Summit (Req 8.2, 8.6)
  insert into public.events (
    id,
    slug,
    title,
    category,
    starts_at,
    ends_at,
    prediction_cutoff_at,
    parent_event_id,
    status,
    demo_scope
  ) values (
    v_event5_id,
    'global-frontier-ai-summit',
    'Global Frontier AI Safety & Governance Summit',
    'technology_innovation'::app.event_category,
    '2026-12-01T09:00:00Z'::timestamptz,
    '2026-12-04T17:00:00Z'::timestamptz,
    '2026-12-01T08:30:00Z'::timestamptz,
    null,
    'scheduled'::app.event_status,
    'none'::app.demo_scope
  )
  on conflict (slug) do update set
    title = excluded.title,
    category = excluded.category,
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    prediction_cutoff_at = excluded.prediction_cutoff_at;
end $$;
