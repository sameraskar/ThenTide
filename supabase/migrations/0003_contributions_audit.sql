-- Purpose: Contribution, early-opening and audit tables: capsule_contributions (metadata), contribution_payloads (split payload), media_assets, contribution_reflections, early_open_requests, early_open_votes, audit_log, worker_errors, content_blocklist, with demo columns, CHECK constraints and indexes as specified in design.md (Data Models).
-- Requirements: 4.4, 4.16, 7.5, 7.11, 7.20, 13.11, 14.13 (design.md: Data Models "Contributions, media, reflections", "Early opening", "Moderation and audit").
-- Rollback: additive only. Drop the nine tables in reverse dependency order (commented script at the end of this file). Valid only while no later migration (5.7 and following) has added functions, policies or tables that depend on them.
--
-- Review notes (read before approving):
--  * Depends on 0001_extensions.sql (applied) and 0002_identity_capsules.sql (must be applied first): public.capsules, public.profiles and public.demo_sandboxes,
--    and the enums app.contribution_type, target_type, content_check, ai_status, moderation_state, eor_status, vote_decision and demo_scope.
--    No extension is added or used; UUIDs come from the built-in gen_random_uuid(). pg_net, pg_cron and pgtap are not used.
--  * RLS choice: row level security is ENABLED on every table in this migration. No policy and no GRANT is created here, which means deny-by-default for
--    anon and authenticated (default privileges from 0001 already withheld table privileges). Each table also gets an explicit
--    "revoke all ... from anon, authenticated, public". Task 5.10 adds read helpers, SELECT-only grants and policies per the RLS matrix. INSERT, UPDATE and
--    DELETE are never granted to an API role (all writes go through SECURITY DEFINER RPCs). service_role keeps its Supabase defaults and bypasses RLS.
--  * Order of creation: capsule_contributions, contribution_payloads, media_assets, contribution_reflections, early_open_requests, early_open_votes,
--    audit_log, worker_errors, content_blocklist.
--  * audit_log is the table that app.audit (0001) inserts into. Its columns and types match the function body: actor_id uuid null, actor_kind text with the
--    check ('user','admin','system','demo_operator','demo_persona'), action text, target_type text, target_id uuid null, metadata jsonb, demo_scope app.demo_scope,
--    sandbox_id uuid. id and created_at come from defaults. The append-only trigger (and the other guards) belong to task 5.11 and are NOT created here.
--  * Design deviation 1 (events): capsule_contributions.event_id is a plain nullable uuid column WITHOUT the foreign key to public.events, because public.events
--    is created by task 19.1 (event tables). Task 19.1 must add the constraint (alter table public.capsule_contributions add constraint ... foreign key (event_id)
--    references public.events(id)). Until then the column holds only null. The partial index on event_id is created here as in the design.
--  * Design deviation 2 (source link): source_item_type / source_item_id are plain columns exactly as in the design (polymorphic target, no foreign key by design);
--    a check requires both or neither to be set. public.source_cards is created later, so nothing references it here.
--  * Design deviation 3 (additions allowed by the design: "minor additions (for example extra indexes) are allowed if they do not weaken a constraint"):
--    a partial index on sandbox_id for each demo-capable table; early_open_requests (capsule_id, created_at),
--    early_open_votes (capsule_id), media_assets (contribution_id), contribution_reflections (author_id); the snapshot_label check
--    (demo_scope <> 'showcase' or snapshot_label is not null) on the two showcase-capable tables capsule_contributions and early_open_requests, as in 0002.
--  * Design deviation 4 (demo columns on audit_log): the design gives audit_log the demo columns. Their ON DELETE CASCADE to demo_sandboxes means a sandbox purge
--    deletes that sandbox's audit rows. Task 5.11's append-only trigger must therefore either permit deletes caused by a sandbox purge or the purge must be
--    reviewed there; this migration only declares the columns as designed.
--  * Not created here: the row-count trigger on media_assets (at most 5 per contribution, Req 4.7), the payload_sha256 recompute trigger, immutability and scope
--    guards (task 5.11), helper functions (5.7), policies and grants (5.10). payload_sha256 is NOT NULL, so the writing RPCs must supply it until the trigger exists.

-- 1. Contributions: metadata and payload (split, design decision D3) ---------------------------------------------------------------------------------

create table public.capsule_contributions (      -- METADATA (readable by the audience in every state); demo-capable, showcase-capable
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  content_type app.contribution_type not null,
  created_at timestamptz not null default now(),             -- Server_Time (Req 4.4)
  publish_publicly boolean not null default false,           -- Req 4.4, 14.5
  ai_processing_consent boolean not null default false,      -- Req 4.4, 28.1
  event_id uuid null,                                        -- Req 8.8 (zero or one); FK to public.events added by task 19.1 (deviation 1)
  source_item_type app.target_type null,                     -- Add to capsule link (Req 10.8)
  source_item_id uuid null,
  content_check_status app.content_check not null default 'pending',
  ai_status app.ai_status not null default 'not_requested',
  moderation_state app.moderation_state not null default 'visible',
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  snapshot_label text null,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  check (demo_scope <> 'showcase' or snapshot_label is not null),                       -- snapshot_label required for showcase rows
  check ((source_item_type is null) = (source_item_id is null))                         -- deviation 2
);
create index contributions_capsule_created on public.capsule_contributions (capsule_id, created_at);
create index contributions_author_created on public.capsule_contributions (author_id, created_at);   -- Req 17.9
create index contributions_event on public.capsule_contributions (event_id) where event_id is not null;
create index contributions_sandbox on public.capsule_contributions (sandbox_id) where sandbox_id is not null;

create table public.contribution_payloads (      -- PAYLOAD (sealed barrier applies); demo-capable
  contribution_id uuid primary key references public.capsule_contributions(id) on delete cascade,
  body_text text null check (body_text is null or char_length(body_text) between 1 and 10000),   -- Req 4.6
  video_url text null check (video_url is null or (char_length(video_url) <= 2048 and video_url ~* '^https?://')),
  image_description text null check (image_description is null or char_length(image_description) <= 500),
  payload_sha256 bytea not null,                 -- integrity metadata; recomputed by trigger (task 5.11)
  updated_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);
create index contribution_payloads_sandbox on public.contribution_payloads (sandbox_id) where sandbox_id is not null;

create table public.media_assets (               -- demo-capable
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  bucket text not null check (bucket in ('capsule-media','demo-media')),
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp')),   -- Req 4.10
  size_bytes int not null check (size_bytes between 1 and 3145728),                         -- Req 4.9
  width_px int not null check (width_px between 1 and 2048),
  height_px int not null check (height_px between 1 and 2048),                              -- Req 4.8
  checksum_sha256 text not null check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);
create index media_assets_contribution on public.media_assets (contribution_id);          -- at most 5 per contribution (trigger in task 5.11)
create index media_assets_sandbox on public.media_assets (sandbox_id) where sandbox_id is not null;

create table public.contribution_reflections (   -- "Now" (Req 13.11, 13.13); demo-capable
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now(),
  moderation_state app.moderation_state not null default 'visible',
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);
create index reflections_contribution on public.contribution_reflections (contribution_id, created_at);
create index reflections_author on public.contribution_reflections (author_id);
create index reflections_sandbox on public.contribution_reflections (sandbox_id) where sandbox_id is not null;

-- 2. Early opening -----------------------------------------------------------------------------------------------------------------------------------

create table public.early_open_requests (        -- retained audit record (Req 7.20); demo-capable, showcase-capable
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  requested_by uuid not null references public.profiles(id),
  proposed_open_at timestamptz not null,
  status app.eor_status not null default 'PENDING',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,               -- least(created_at + 168 h, proposed_open_at) (Req 7.6)
  closed_at timestamptz null,
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  snapshot_label text null,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  check (demo_scope <> 'showcase' or snapshot_label is not null),                       -- snapshot_label required for showcase rows
  check (expires_at <= proposed_open_at),
  check (proposed_open_at > created_at)
);
create unique index eor_one_pending on public.early_open_requests (capsule_id) where status = 'PENDING';   -- Req 7.5
create index eor_capsule_created on public.early_open_requests (capsule_id, created_at);
create index eor_sandbox on public.early_open_requests (sandbox_id) where sandbox_id is not null;

create table public.early_open_votes (           -- append-only (Req 7.20; trigger in task 5.11); demo-capable
  request_id uuid not null references public.early_open_requests(id) on delete cascade,
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  voter_id uuid not null references public.profiles(id),
  decision app.vote_decision not null,
  voted_at timestamptz not null default now(),
  simulated boolean not null default false,
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  primary key (request_id, voter_id)             -- Req 7.11
);
create index eov_capsule on public.early_open_votes (capsule_id);
create index eov_sandbox on public.early_open_votes (sandbox_id) where sandbox_id is not null;

-- 3. Audit, worker errors, blocklist -----------------------------------------------------------------------------------------------------------------

create table public.audit_log (                  -- append-only (trigger in task 5.11), Admin read only (Req 14.13, 27.32); written by app.audit (0001)
  id bigint generated always as identity primary key,
  actor_id uuid null,
  actor_kind text not null check (actor_kind in ('user','admin','system','demo_operator','demo_persona')),
  action text not null,
  target_type text not null,
  target_id uuid null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,           -- see deviation 4
  check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);
create index audit_target on public.audit_log (target_type, target_id, created_at);
create index audit_sandbox on public.audit_log (sandbox_id) where sandbox_id is not null;

create table public.worker_errors (              -- per-item Due_Worker failures (Req 21.7); service only
  id bigint generated always as identity primary key,
  run_id uuid not null,
  item_type text not null,
  item_id uuid null,
  error_category text not null,
  created_at timestamptz not null default now()
);

create table public.content_blocklist (          -- Admin-maintained (Req 19.11)
  id uuid primary key default gen_random_uuid(),
  term text not null unique check (char_length(term) between 2 and 100),
  created_at timestamptz not null default now()
);

-- 4. Privileges and row level security (deny-by-default; policies and SELECT grants arrive with task 5.10) -----------------------------------------

revoke all on table public.capsule_contributions from anon, authenticated, public;
revoke all on table public.contribution_payloads from anon, authenticated, public;
revoke all on table public.media_assets from anon, authenticated, public;
revoke all on table public.contribution_reflections from anon, authenticated, public;
revoke all on table public.early_open_requests from anon, authenticated, public;
revoke all on table public.early_open_votes from anon, authenticated, public;
revoke all on table public.audit_log from anon, authenticated, public;
revoke all on table public.worker_errors from anon, authenticated, public;
revoke all on table public.content_blocklist from anon, authenticated, public;

alter table public.capsule_contributions enable row level security;
alter table public.contribution_payloads enable row level security;
alter table public.media_assets enable row level security;
alter table public.contribution_reflections enable row level security;
alter table public.early_open_requests enable row level security;
alter table public.early_open_votes enable row level security;
alter table public.audit_log enable row level security;
alter table public.worker_errors enable row level security;
alter table public.content_blocklist enable row level security;

-- ROLLBACK (not executed; valid only while no later migration depends on these tables; app.audit fails after audit_log is dropped):
--   drop table public.content_blocklist;
--   drop table public.worker_errors;
--   drop table public.audit_log;
--   drop table public.early_open_votes;
--   drop table public.early_open_requests;
--   drop table public.contribution_reflections;
--   drop table public.media_assets;
--   drop table public.contribution_payloads;
--   drop table public.capsule_contributions;
--   (indexes, check constraints, identity sequences and row level security settings are dropped with their tables; no data exists before first use)
