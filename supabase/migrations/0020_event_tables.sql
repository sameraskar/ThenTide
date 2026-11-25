-- Purpose: Event tables, hierarchy triggers, constraints, foreign keys and RLS (Task 19.1)
-- Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.9, 8.10, 8.11, 8.13, 9.20, 10.1, 26.3, 26.8, 27.10, 27.13, 27.40, 27.41
-- Rollback: drop table if exists public.event_records cascade; drop table if exists public.event_posts cascade; drop table if exists public.event_follows cascade; drop table if exists public.event_sources cascade; drop table if exists public.events cascade;

-- 1. Table: public.events (Req 8.1-8.5, 8.9-8.11)
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{1,100}$'),
  title text not null check (char_length(title) between 1 and 200),
  category app.event_category not null,
  parent_event_id uuid null references public.events(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  prediction_cutoff_at timestamptz not null,
  status app.event_status not null default 'scheduled',
  outcome_summary text null,
  snapshot_phase app.event_phase null,
  created_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  snapshot_label text null,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  check (ends_at > starts_at),
  check (prediction_cutoff_at <= starts_at),
  check (parent_event_id is null or parent_event_id <> id)
);

create index if not exists events_category_starts on public.events (category, starts_at);
create index if not exists events_slug on public.events (slug);
create index if not exists events_sandbox on public.events (sandbox_id) where sandbox_id is not null;

-- Trigger: app.events_defaults (Req 8.9)
create or replace function app.events_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  NEW.prediction_cutoff_at := coalesce(NEW.prediction_cutoff_at, NEW.starts_at);
  return NEW;
end $$;

drop trigger if exists tt10_events_defaults on public.events;
create trigger tt10_events_defaults
  before insert or update of starts_at, prediction_cutoff_at on public.events
  for each row execute function app.events_defaults();

-- Trigger: app.events_tree_guard (Req 8.4, 8.5)
create or replace function app.events_tree_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_depth int := 1;
  v_curr uuid;
begin
  if NEW.parent_event_id is null then
    return NEW;
  end if;

  if NEW.parent_event_id = NEW.id then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'parent_event_id', 'reason', 'self_parent'));
  end if;

  v_curr := NEW.parent_event_id;
  while v_curr is not null loop
    if v_curr = NEW.id then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'parent_event_id', 'reason', 'cycle_detected'));
    end if;

    v_depth := v_depth + 1;
    if v_depth > 3 then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('field', 'parent_event_id', 'reason', 'max_depth_exceeded'));
    end if;

    select parent_event_id into v_curr
    from public.events
    where id = v_curr;
  end loop;

  return NEW;
end $$;

drop trigger if exists tt20_events_tree_guard on public.events;
create trigger tt20_events_tree_guard
  before insert or update of parent_event_id on public.events
  for each row execute function app.events_tree_guard();

-- Foreign key constraints on existing capsule tables
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'capsules_event_id_fkey') then
    alter table public.capsules add constraint capsules_event_id_fkey foreign key (event_id) references public.events(id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'capsules_draft_event_id_fkey') then
    alter table public.capsules add constraint capsules_draft_event_id_fkey foreign key (draft_event_id) references public.events(id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'capsule_contract_versions_linked_event_id_fkey') then
    alter table public.capsule_contract_versions add constraint capsule_contract_versions_linked_event_id_fkey foreign key (linked_event_id) references public.events(id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'capsule_contributions_event_id_fkey') then
    alter table public.capsule_contributions add constraint capsule_contributions_event_id_fkey foreign key (event_id) references public.events(id);
  end if;
end $$;

-- 2. Table: public.event_sources (Req 8.13)
create table if not exists public.event_sources (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  url text not null check (char_length(url) <= 2048),
  title text not null check (char_length(title) between 1 and 300),
  publisher text null check (publisher is null or char_length(publisher) <= 200),
  published_at timestamptz null,
  retrieved_at timestamptz not null default now(),
  curator_summary text not null default '' check (char_length(curator_summary) <= 2000),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);

create index if not exists event_sources_event on public.event_sources (event_id);

-- 3. Table: public.event_follows (Req 26.3)
create table if not exists public.event_follows (
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  primary key (user_id, event_id)
);

create index if not exists event_follows_event on public.event_follows (event_id);

-- 4. Table: public.event_posts (Req 10.1)
create table if not exists public.event_posts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  parent_post_id uuid null references public.event_posts(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  edited_at timestamptz null,
  moderation_state app.moderation_state not null default 'visible',
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  snapshot_label text null,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);

create index if not exists event_posts_event_created on public.event_posts (event_id, created_at desc, id);

-- 5. Table: public.event_records (Req 9.10, 9.14, 9.20)
create table if not exists public.event_records (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  kind app.event_record_kind not null,
  prediction_subkind app.prediction_subkind null,
  body text not null check (char_length(body) between 1 and 2000),
  saved_from_post_id uuid null references public.event_posts(id) on delete set null,
  created_at timestamptz not null default now(),
  edited_at timestamptz null,
  ai_status app.ai_status not null default 'not_requested',
  moderation_state app.moderation_state not null default 'visible',
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  snapshot_label text null,
  snapshot_phase app.event_phase null,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  check ((kind = 'prediction') = (prediction_subkind is not null))
);

create index if not exists event_records_event_created on public.event_records (event_id, created_at desc, id);
create index if not exists event_records_author_created on public.event_records (author_id, created_at);

-- Trigger: app.guard_event_record (Req 9.7, 9.14, 27.40)
create or replace function app.guard_event_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
  v_now timestamptz;
begin
  if TG_OP = 'INSERT' then
    return NEW;
  end if;

  if TG_OP = 'UPDATE' then
    if NEW.kind is distinct from OLD.kind then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('field', 'kind', 'reason', 'kind_immutable'));
    end if;
    if NEW.event_id is distinct from OLD.event_id or NEW.author_id is distinct from OLD.author_id or NEW.created_at is distinct from OLD.created_at then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'core_fields_immutable'));
    end if;

    if OLD.kind <> 'prediction'::app.event_record_kind then
      if NEW.body is distinct from OLD.body then
        perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'record_immutable'));
      end if;
    else
      -- Prediction update check
      select * into v_event from public.events where id = OLD.event_id;
      v_now := app.clock_for(OLD.sandbox_id);
      if v_now >= v_event.prediction_cutoff_at then
        perform app.fail('TT_PREDICTION_FROZEN', jsonb_build_object('cutoff_at', v_event.prediction_cutoff_at));
      end if;
    end if;

    return NEW;
  end if;

  if TG_OP = 'DELETE' then
    if OLD.sandbox_id is not null and private.exception_active('sandbox_purge', OLD.sandbox_id) then
      return OLD;
    end if;

    if OLD.kind <> 'prediction'::app.event_record_kind then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'record_immutable'));
    else
      select * into v_event from public.events where id = OLD.event_id;
      v_now := app.clock_for(OLD.sandbox_id);
      if v_now >= v_event.prediction_cutoff_at then
        perform app.fail('TT_PREDICTION_FROZEN', jsonb_build_object('cutoff_at', v_event.prediction_cutoff_at));
      end if;
    end if;

    return OLD;
  end if;

  return null;
end $$;

drop trigger if exists tt30_event_records_guard on public.event_records;
create trigger tt30_event_records_guard
  before update or delete on public.event_records
  for each row execute function app.guard_event_record();

-- 6. Row Level Security & Privileges (Req 27.10, 27.13, 27.41)
alter table public.events enable row level security;
alter table public.event_sources enable row level security;
alter table public.event_follows enable row level security;
alter table public.event_posts enable row level security;
alter table public.event_records enable row level security;

revoke all on table public.events from public, anon, authenticated;
revoke all on table public.event_sources from public, anon, authenticated;
revoke all on table public.event_follows from public, anon, authenticated;
revoke all on table public.event_posts from public, anon, authenticated;
revoke all on table public.event_records from public, anon, authenticated;

-- Policies: events (public read)
create policy events_select on public.events
  for select to anon, authenticated
  using (
    demo_scope in ('none', 'showcase')
    or (demo_scope = 'sandbox' and sandbox_id in (select id from public.demo_sandboxes where owner_id = auth.uid()))
  );
grant select on table public.events to anon, authenticated;

-- Policies: event_sources (public read)
create policy event_sources_select on public.event_sources
  for select to anon, authenticated
  using (
    demo_scope in ('none', 'showcase')
    or (demo_scope = 'sandbox' and sandbox_id in (select id from public.demo_sandboxes where owner_id = auth.uid()))
  );
grant select on table public.event_sources to anon, authenticated;

-- Policies: event_follows (own follows read)
create policy event_follows_select on public.event_follows
  for select to authenticated
  using (user_id = auth.uid());
grant select on table public.event_follows to authenticated;

-- Policies: event_posts (public read visible)
create policy event_posts_select on public.event_posts
  for select to anon, authenticated
  using (
    moderation_state = 'visible'
    and (
      demo_scope in ('none', 'showcase')
      or (demo_scope = 'sandbox' and sandbox_id in (select id from public.demo_sandboxes where owner_id = auth.uid()))
    )
  );
grant select on table public.event_posts to anon, authenticated;

-- Policies: event_records (public read visible)
create policy event_records_select on public.event_records
  for select to anon, authenticated
  using (
    moderation_state = 'visible'
    and (
      demo_scope in ('none', 'showcase')
      or (demo_scope = 'sandbox' and sandbox_id in (select id from public.demo_sandboxes where owner_id = auth.uid()))
    )
  );
grant select on table public.event_records to anon, authenticated;
