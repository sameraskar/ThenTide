-- Migration: 0026_ai_tables.sql
-- Purpose: AI tables, queue, daily limits, snapshots, citations, presentations, and RPCs (Task 25.1, 25.9)
-- Requirements: 12.1, 12.2, 12.8, 12.19, 12.20, 12.22, 12.24, 12.26, 12.27, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.17, 13.18, 13.19, 27.25, 27.26
-- Rollback: drop function if exists public.get_presentation(uuid); drop function if exists app.enqueue_ai_job(text, uuid, text, text); drop function if exists private.ai_reserve(uuid, int, int); drop function if exists private.claim_ai_jobs(int); drop table if exists public.ai_citations cascade; drop table if exists public.then_now_presentations cascade; drop table if exists public.ai_context_snapshots cascade; drop table if exists public.ai_jobs cascade; drop table if exists private.ai_runtime_config cascade; drop table if exists private.ai_usage_daily cascade;

-- Remediation 2026-11-22 (KH-14): every call is app.can_read_payload(contribution_id) (single argument, uses auth.uid()); get_presentation reads the payload text, video link and first media asset
-- from contribution_payloads and media_assets, the content type from capsule_contributions.content_type and the source card date from source_cards.published_at (the former columns
-- type, text_content, source_url, media_asset_id, published_on, thumbnail_asset_id and domain_status do not exist). The JSON keys of the result are unchanged except that the source card
-- reports thumbnail_url and metadata_status instead of thumbnail_asset_id and domain_status.

-- 1. AI Jobs Queue Table (Req 12.19, 12.20, 12.22; design lines 894-915)
create table if not exists public.ai_jobs (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('contribution', 'capsule_contribution', 'event_record', 'source_card', 'presentation')),
  target_id uuid not null,
  job_type text not null check (job_type in ('capture_snapshot', 'opening_presentation')),
  prompt_version text not null,
  status text not null check (status in ('queued', 'running', 'awaiting_retry', 'ready', 'unavailable', 'failed', 'not_requested', 'deferred')),
  retry_count int not null default 0 check (retry_count >= 0 and retry_count <= 4),
  error_summary text null,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  constraint ai_jobs_sandbox_check check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  constraint ai_jobs_unique_key unique (target_type, target_id, job_type, prompt_version)
);

create index if not exists idx_ai_jobs_claim on public.ai_jobs(next_attempt_at)
  where status in ('queued', 'awaiting_retry');

create index if not exists idx_ai_jobs_stale on public.ai_jobs(locked_at)
  where status = 'running';

-- 2. AI Context Snapshots Table (Req 12.1, 12.2, 12.8, 12.16; design lines 858-860, 970-985)
create table if not exists public.ai_context_snapshots (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('contribution', 'capsule_contribution', 'event_record', 'source_card')),
  target_id uuid not null,
  classification text null check (classification in ('factual_claim', 'opinion', 'prediction', 'personal_experience', 'insufficient_evidence')),
  evidence_label text null check (evidence_label in ('SUPPORTED_BY_AVAILABLE_SOURCES', 'CONTRADICTED_BY_AVAILABLE_SOURCES', 'DISPUTED_OR_CONTESTED', 'UNVERIFIED', 'INSUFFICIENT_EVIDENCE')),
  summary jsonb null,
  claims jsonb null,
  missing_evidence boolean not null default false,
  provider text not null default 'gemini',
  model text not null,
  prompt_version text not null,
  status text not null check (status in ('pending', 'ready', 'unavailable', 'failed', 'not_requested')),
  generated_at timestamptz not null default now(),
  is_demo_content boolean not null default false,
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  constraint ai_snapshots_sandbox_check check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  constraint ai_snapshots_unique_key unique (target_type, target_id, prompt_version)
);

create index if not exists idx_ai_snapshots_target on public.ai_context_snapshots(target_type, target_id);

-- 3. Then vs Now Presentations Table (Req 13.1-13.10, 13.18, 13.20; design lines 950-960)
create table if not exists public.then_now_presentations (
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  known_then jsonb null,
  happened_later jsonb null,
  bigger_picture jsonb null,
  perspectives jsonb null,
  outcome text null check (outcome in ('measurable', 'subjective', 'unresolved')),
  status text not null check (status in ('pending', 'ready', 'unavailable', 'failed', 'not_requested')),
  prompt_version text not null,
  model text not null,
  generated_at timestamptz not null default now(),
  is_demo_content boolean not null default false,
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  constraint then_now_sandbox_check check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  constraint then_now_unique_contribution unique (contribution_id, prompt_version)
);

create index if not exists idx_then_now_contribution on public.then_now_presentations(contribution_id);

-- 4. AI Citations Table (Req 12.9, 12.10, 12.11; design lines 955-965)
create table if not exists public.ai_citations (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid null references public.ai_context_snapshots(id) on delete cascade,
  presentation_id uuid null references public.then_now_presentations(id) on delete cascade,
  source_card_id uuid null references public.source_cards(id) on delete set null,
  event_source_id uuid null references public.event_sources(id) on delete set null,
  citation_ref_id text not null,
  title text not null,
  url text not null,
  publisher text null,
  published_at timestamptz null,
  retrieved_at timestamptz not null default now(),
  is_demo_content boolean not null default false,
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  constraint ai_citations_parent_check check (snapshot_id is not null or presentation_id is not null),
  constraint ai_citations_sandbox_check check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);

create index if not exists idx_ai_citations_snapshot on public.ai_citations(snapshot_id);
create index if not exists idx_ai_citations_presentation on public.ai_citations(presentation_id);

-- 5. Daily Request Limit Counter (Req 12.26, 12.27; design lines 916-930)
create table if not exists private.ai_usage_daily (
  id bigint generated always as identity primary key,
  usage_date date not null,
  scope text not null check (scope in ('global', 'user')),
  user_id uuid null references public.profiles(id) on delete cascade,
  requests int not null default 0 check (requests >= 0),
  constraint ai_usage_daily_user_check check ((scope = 'user') = (user_id is not null))
);

create unique index if not exists ai_usage_daily_key on private.ai_usage_daily
  (usage_date, scope, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 6. Runtime AI Configuration Table (Req 12.28; design line 918)
create table if not exists private.ai_runtime_config (
  id int primary key check (id = 1),
  enabled boolean not null default false,
  allows_private_content boolean not null default false,
  provider text not null default 'gemini',
  model text not null default 'gemini-3.8-flash',
  model_fallback text not null default 'gemini-3.6-flash',
  prompt_version text not null default 'v1',
  daily_limit_global int not null default 200,
  daily_limit_per_user int not null default 20,
  updated_at timestamptz not null default now()
);

-- Seed single configuration row if not present
insert into private.ai_runtime_config (id, enabled, allows_private_content, provider, model, model_fallback, prompt_version, daily_limit_global, daily_limit_per_user)
values (1, false, false, 'gemini', 'gemini-3.8-flash', 'gemini-3.6-flash', 'v1', 200, 20)
on conflict (id) do nothing;

-- 7. SQL Functions

-- 7a. Claim AI Jobs (Req 12.20, 21.8; design lines 897-900)
create or replace function private.claim_ai_jobs(p_limit int default 10)
returns setof public.ai_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Crash recovery: unstick jobs running for > 5 minutes
  update public.ai_jobs
  set status = 'awaiting_retry',
      locked_at = null,
      error_summary = 'worker_timeout',
      updated_at = now()
  where status = 'running'
    and locked_at < now() - interval '5 minutes';

  -- Atomically claim queued/retryable jobs
  return query
  with to_claim as (
    select id
    from public.ai_jobs
    where status in ('queued', 'awaiting_retry')
      and next_attempt_at <= now()
    order by next_attempt_at asc
    for update skip locked
    limit p_limit
  )
  update public.ai_jobs j
  set status = 'running',
      locked_at = now(),
      updated_at = now()
  from to_claim
  where j.id = to_claim.id
  returning j.*;
end;
$$;

-- 7b. Atomic AI Reservation (Req 12.26, 12.27; design lines 928-940)
create or replace function private.ai_reserve(
  p_user uuid,
  p_global_limit int,
  p_user_limit int
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := current_date;
  v_global_ok boolean := false;
  v_user_ok boolean := false;
begin
  -- 1. Reserve on global counter
  insert into private.ai_usage_daily (usage_date, scope, user_id, requests)
  values (v_today, 'global', null, 1)
  on conflict (usage_date, scope, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set requests = ai_usage_daily.requests + 1
  where ai_usage_daily.requests < p_global_limit
  returning true into v_global_ok;

  if v_global_ok is not true then
    return false;
  end if;

  -- 2. Reserve on per-user counter if user is provided
  if p_user is not null then
    insert into private.ai_usage_daily (usage_date, scope, user_id, requests)
    values (v_today, 'user', p_user, 1)
    on conflict (usage_date, scope, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid))
    do update set requests = ai_usage_daily.requests + 1
    where ai_usage_daily.requests < p_user_limit
    returning true into v_user_ok;

    -- Roll back global reservation if user limit was exceeded
    if v_user_ok is not true then
      update private.ai_usage_daily
      set requests = requests - 1
      where usage_date = v_today
        and scope = 'global'
        and user_id is null;
      return false;
    end if;
  end if;

  return true;
end;
$$;

-- 7c. Enqueue AI Job (Req 12.3, 12.22, 13.4, 28.5; design line 896)
create or replace function app.enqueue_ai_job(
  p_target_type text,
  p_target_id uuid,
  p_job_type text,
  p_prompt_version text default 'v1'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
  v_existing_id uuid;
  v_job_id uuid;
  v_scope app.demo_scope := 'none';
  v_sandbox_id uuid := null;
begin
  -- 1. Check runtime configuration
  select enabled into v_enabled from private.ai_runtime_config where id = 1;
  if v_enabled is not true then
    return null;
  end if;

  -- 2. If ready snapshot exists, skip enqueue (Req 12.22)
  if p_job_type = 'capture_snapshot' then
    select id into v_existing_id
    from public.ai_context_snapshots
    where target_type = p_target_type
      and target_id = p_target_id
      and prompt_version = p_prompt_version
      and status = 'ready'
    limit 1;
    if v_existing_id is not null then
      return v_existing_id;
    end if;
  elsif p_job_type = 'opening_presentation' then
    select id into v_existing_id
    from public.then_now_presentations
    where contribution_id = p_target_id
      and prompt_version = p_prompt_version
      and status = 'ready'
    limit 1;
    if v_existing_id is not null then
      return v_existing_id;
    end if;
  end if;

  -- 3. Determine demo scope
  if p_target_type in ('contribution', 'capsule_contribution') then
    select c.demo_scope, c.sandbox_id into v_scope, v_sandbox_id
    from public.capsule_contributions cc
    join public.capsules c on c.id = cc.capsule_id
    where cc.id = p_target_id;
  elsif p_target_type = 'event_record' then
    select demo_scope, sandbox_id into v_scope, v_sandbox_id
    from public.event_records
    where id = p_target_id;
  elsif p_target_type = 'source_card' then
    select demo_scope, sandbox_id into v_scope, v_sandbox_id
    from public.source_cards
    where id = p_target_id;
  end if;

  -- 4. Insert into ai_jobs
  insert into public.ai_jobs (
    target_type,
    target_id,
    job_type,
    prompt_version,
    status,
    demo_scope,
    sandbox_id
  )
  values (
    p_target_type,
    p_target_id,
    p_job_type,
    p_prompt_version,
    'queued',
    v_scope,
    v_sandbox_id
  )
  on conflict (target_type, target_id, job_type, prompt_version) do nothing
  returning id into v_job_id;

  return v_job_id;
end;
$$;

-- 7d-0. app.normalize_presentation_section(section): turns a stored then_now_presentations section (known_then, happened_later, bigger_picture) into the shape the client reads.
-- Worker output already carries 'summary' or 'paragraphs'; owner-seeded demo content is {title?, text}. A {text} section becomes status 'ready' with one paragraph and no citation
-- (it is owner-written demo text, not an unsourced model claim). Anything else yields null. Pure function, no table access, no API grant.
create or replace function app.normalize_presentation_section(p_section jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_section is null or jsonb_typeof(p_section) <> 'object' then null
    when p_section ? 'paragraphs' or p_section ? 'summary' then
      p_section || jsonb_build_object('status', coalesce(p_section ->> 'status', 'ready'))
    when nullif(btrim(coalesce(p_section ->> 'text', '')), '') is not null then
      jsonb_strip_nulls(jsonb_build_object(
        'status', 'ready',
        'title', p_section -> 'title',
        'summary', jsonb_build_array(jsonb_build_object('text', p_section ->> 'text', 'citationIds', '[]'::jsonb)),
        'paragraphs', jsonb_build_array(jsonb_build_object('text', p_section ->> 'text', 'citationIds', '[]'::jsonb))
      ))
    else null
  end
$$;

revoke all on function app.normalize_presentation_section(jsonb) from public, anon, authenticated;

-- 7d. Get Then-vs-Now Presentation (Req 13.1-13.10, 13.17-13.19; design lines 1020-1045)
-- known_then: the capture snapshot when it is ready (design: "the capture snapshot (or its status)"); otherwise, when the presentation row is ready and stores a known_then section
-- (owner-seeded demo content, Req 13.20, 20.1, or worker output), that stored section; otherwise the snapshot status text. The original payload stays under 'then' and is never mixed with
-- generated sections; the client labels known_then, happened_later and bigger_picture as AI-generated (plus Demo data when is_demo).
create or replace function public.get_presentation(p_contribution_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contrib record;
  v_payload record;
  v_media_id uuid;
  v_capsule record;
  v_snapshot record;
  v_presentation record;
  v_source_card jsonb := null;
  v_citations jsonb := '[]'::jsonb;
  v_reflections jsonb := '[]'::jsonb;
  v_perspectives jsonb := '[]'::jsonb;
  v_outcome text := 'unresolved';
  v_known_then jsonb := null;
  v_known_then_stored jsonb := null;
  v_happened_later jsonb := null;
  v_bigger_picture jsonb := null;
  v_ai_status_text text := 'AI context not available for private content';
begin
  -- 1. Read Contribution
  select cc.* into v_contrib
  from public.capsule_contributions cc
  where cc.id = p_contribution_id;

  if not found then
    raise exception 'NOT_FOUND: contribution not found';
  end if;

  -- 2. Authorization check (Req 13.17, 27.25; must be authorized viewer of capsule)
  -- app.can_read_payload(uuid) reads auth.uid() itself (0005); there is no two-argument form, so the decision is always about the real caller
  if not app.can_read_payload(v_contrib.id) then
    raise exception 'ACCESS_DENIED: caller cannot read contribution';
  end if;

  -- 3. Read Capsule state
  select * into v_capsule
  from public.capsules
  where id = v_contrib.capsule_id;

  -- The payload (text, video link) and the first media asset live in their own tables (0003), not on capsule_contributions.
  -- Reached only after the can_read_payload check above, which is false while the capsule is SEALED.
  select p.body_text, p.video_url into v_payload
  from public.contribution_payloads p
  where p.contribution_id = v_contrib.id;

  select m.id into v_media_id
  from public.media_assets m
  where m.contribution_id = v_contrib.id
  order by m.created_at asc, m.id asc
  limit 1;

  -- 4. Load attached Source Card if any
  select jsonb_build_object(
    'id', sc.id,
    'url', sc.url,
    'title', sc.title,
    'publisher', sc.publisher,
    'published_on', (sc.published_at at time zone 'UTC')::date,
    'commentary', sc.commentary,
    'thumbnail_url', sc.thumbnail_url,
    'metadata_status', sc.metadata_status
  ) into v_source_card
  from public.source_cards sc
  where sc.contribution_id = v_contrib.id
    and sc.moderation_state <> 'quarantined'
  limit 1;

  -- 5. Load Capture Snapshot (What was known then)
  select * into v_snapshot
  from public.ai_context_snapshots
  where target_id = v_contrib.id
    and target_type in ('contribution', 'capsule_contribution')
  order by generated_at desc
  limit 1;

  if found and v_snapshot.status = 'ready' then
    v_known_then := jsonb_build_object(
      'status', 'ready',
      'classification', v_snapshot.classification,
      'evidence_label', v_snapshot.evidence_label,
      'summary', v_snapshot.summary,
      'claims', v_snapshot.claims,
      'missing_evidence', v_snapshot.missing_evidence,
      'model', v_snapshot.model,
      'generated_at', v_snapshot.generated_at
    );
  elsif found and v_snapshot.status = 'pending' then
    v_known_then := jsonb_build_object('status', 'pending', 'label', 'Context pending');
  elsif found and v_snapshot.status = 'unavailable' then
    v_known_then := jsonb_build_object('status', 'unavailable', 'label', 'Context unavailable');
  elsif found and v_snapshot.status = 'failed' then
    v_known_then := jsonb_build_object('status', 'failed', 'label', 'Context could not be generated');
  else
    -- Default for private capsule without private AI provider (Req 13.18, 28.5)
    v_known_then := jsonb_build_object(
      'status', 'not_requested',
      'label', v_ai_status_text
    );
  end if;

  -- 6. Load Presentation Sections (What happened later, The bigger picture)
  select * into v_presentation
  from public.then_now_presentations
  where contribution_id = v_contrib.id
  order by generated_at desc
  limit 1;

  if found and v_presentation.status = 'ready' then
    v_happened_later := coalesce(app.normalize_presentation_section(v_presentation.happened_later), v_presentation.happened_later);
    v_bigger_picture := coalesce(app.normalize_presentation_section(v_presentation.bigger_picture), v_presentation.bigger_picture);
    if coalesce(v_known_then ->> 'status', '') <> 'ready' then
      v_known_then_stored := app.normalize_presentation_section(v_presentation.known_then);
      if v_known_then_stored is not null then
        v_known_then := v_known_then_stored || jsonb_build_object('source', 'presentation');
      end if;
    end if;
    v_outcome := coalesce(v_presentation.outcome, 'unresolved');
    v_perspectives := coalesce(v_presentation.perspectives, '[]'::jsonb);
  else
    v_happened_later := jsonb_build_object('status', 'not_requested', 'label', v_ai_status_text, 'missing_evidence', true);
    v_bigger_picture := jsonb_build_object('status', 'not_requested', 'label', v_ai_status_text, 'missing_evidence', true);
    v_perspectives := '[]'::jsonb;
    v_outcome := 'unresolved';
  end if;

  -- 7. Load Reflections (Now section, Req 13.3, 13.11; ordered by created_at)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'author_id', r.author_id,
      'author_handle', p.handle,
      'author_name', p.display_name,
      'body', r.body,
      'content', r.body,
      'created_at', r.created_at
    ) order by r.created_at asc
  ), '[]'::jsonb) into v_reflections
  from public.contribution_reflections r
  left join public.profiles p on p.id = r.author_id
  where r.contribution_id = v_contrib.id
    and r.moderation_state <> 'quarantined';

  -- 8. Assemble Full Presentation JSON
  return jsonb_build_object(
    'contribution_id', v_contrib.id,
    'capsule_id', v_contrib.capsule_id,
    'then', jsonb_build_object(
      'id', v_contrib.id,
      'type', v_contrib.content_type,
      'text_content', v_payload.body_text,
      'source_url', coalesce(v_source_card ->> 'url', v_payload.video_url),
      'media_asset_id', v_media_id,
      'source_card', v_source_card,
      'created_at', v_contrib.created_at
    ),
    'known_then', v_known_then,
    'happened_later', v_happened_later,
    'different_perspectives', v_perspectives,
    'bigger_picture', v_bigger_picture,
    'now', v_reflections,
    'outcome', v_outcome,
    'is_demo', v_contrib.demo_scope <> 'none' or (v_presentation is not null and v_presentation.is_demo_content)
  );
end;
$$;

-- 8. Row-Level Security Policies (Req 12.24, 27.24, 27.25)

-- 8a. ai_jobs: Service role only
alter table public.ai_jobs enable row level security;

create policy ai_jobs_service_all on public.ai_jobs
  for all to service_role
  using (true)
  with check (true);

-- 8b. ai_context_snapshots: Follows target readability
alter table public.ai_context_snapshots enable row level security;

create policy ai_snapshots_select on public.ai_context_snapshots
  for select to anon, authenticated
  using (
    app.can_read_target(target_type, target_id)
  );

create policy ai_snapshots_service_all on public.ai_context_snapshots
  for all to service_role
  using (true)
  with check (true);

-- 8c. then_now_presentations: Follows capsule payload readability
alter table public.then_now_presentations enable row level security;

create policy then_now_select on public.then_now_presentations
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.capsule_contributions c
      where c.id = then_now_presentations.contribution_id
        and app.can_read_payload(c.id)
    )
  );

create policy then_now_service_all on public.then_now_presentations
  for all to service_role
  using (true)
  with check (true);

-- 8d. ai_citations: Follows parent snapshot or presentation
alter table public.ai_citations enable row level security;

create policy ai_citations_select on public.ai_citations
  for select to anon, authenticated
  using (
    (snapshot_id is not null and exists (
      select 1 from public.ai_context_snapshots s
      where s.id = ai_citations.snapshot_id
        and app.can_read_target(s.target_type, s.target_id)
    ))
    or
    (presentation_id is not null and exists (
      select 1 from public.then_now_presentations p
      join public.capsule_contributions c on c.id = p.contribution_id
      where p.id = ai_citations.presentation_id
        and app.can_read_payload(c.id)
    ))
  );

create policy ai_citations_service_all on public.ai_citations
  for all to service_role
  using (true)
  with check (true);

-- 9. Permissions & Grants
-- app.enqueue_ai_job is INTERNAL (design 'Internal writers and guards': no API grant). It has no caller reachable from PostgREST: only SECURITY DEFINER code (add RPCs, consent RPC, open step)
-- and the worker's own SQL path run it as the owner. Granting it to anon/authenticated would let any client enqueue AI jobs for any target id.
revoke all on function app.enqueue_ai_job(text, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_presentation(uuid) to anon, authenticated;
grant execute on function private.claim_ai_jobs(int) to service_role;
grant execute on function private.ai_reserve(uuid, int, int) to service_role;

revoke all on private.ai_usage_daily from anon, authenticated;
revoke all on private.ai_runtime_config from anon, authenticated;
