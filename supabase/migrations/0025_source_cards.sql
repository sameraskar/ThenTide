-- Migration: 0025_source_cards.sql
-- Purpose: Source cards, domain policies, RLS following parent record, and source card RPCs (Task 23.1)
-- Requirements: 8.7, 8.8, 8.14, 11.2, 11.4, 11.5, 11.6, 11.8, 11.9, 11.14, 11.24, 4.17, 27.24
-- Rollback: drop function if exists public.set_source_manual_metadata(uuid, text, text, date); drop function if exists public.save_event_source_card(uuid, text, text, uuid); drop table if exists public.source_cards cascade; drop table if exists public.source_domain_policies cascade;

-- Remediation 2026-11-22 (KH-13, KH-14): events has no is_visible column, so every event check uses the events_select predicate of 0020 (scope none or showcase, or the caller's own active
-- sandbox); app.can_read_payload takes ONE argument (the contribution id; it reads auth.uid() itself); the 'reflection' branch reads contribution_reflections and
-- app.can_read_reflection_parent; source_cards.moderation_state defaults to 'visible' (the enum has no 'active'); app.can_read_target now has this single definition (0027 no longer redefines it).
-- Rollback addendum: drop function if exists app.can_read_target(text, uuid);

-- 1. Table: source_domain_policies (Req 11.8, 11.9)
create table if not exists public.source_domain_policies (
  domain text primary key,
  thumbnail_display_permitted boolean not null default false
);

alter table public.source_domain_policies enable row level security;

create policy source_domain_policies_select on public.source_domain_policies
  for select
  to anon, authenticated
  using (true);

revoke insert, update, delete on table public.source_domain_policies from public, anon, authenticated;
grant select on table public.source_domain_policies to anon, authenticated;

-- 2. Table: source_cards (Req 11.2, 11.5, 11.6, 11.24, 27.24; design lines 1331-1356)
create table if not exists public.source_cards (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id),
  event_id uuid null references public.events(id),
  event_record_id uuid null references public.event_records(id) on delete cascade,
  event_post_id uuid null references public.event_posts(id) on delete cascade,
  contribution_id uuid null references public.capsule_contributions(id) on delete cascade,
  url text not null check (char_length(url) between 1 and 2048),
  url_host text not null,
  title text null check (title is null or char_length(title) <= 300),
  publisher text null check (publisher is null or char_length(publisher) <= 200),
  published_at timestamptz null,
  description text null check (description is null or char_length(description) <= 500),
  thumbnail_url text null check (thumbnail_url is null or char_length(thumbnail_url) <= 2048),
  category app.event_category null,
  commentary text not null default '' check (char_length(commentary) <= 2000),
  metadata_status app.metadata_status not null default 'pending',
  metadata_retrieved_at timestamptz null,
  ai_status app.ai_status not null default 'pending',
  saved_at timestamptz not null default now(),
  moderation_state app.moderation_state not null default 'visible',   -- enum values: visible, restricted, quarantined (0001); 'active' does not exist
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check (num_nonnulls(contribution_id, event_id) >= 1),
  check (contribution_id is null or (event_record_id is null and event_post_id is null)),
  check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);

create index if not exists source_cards_author_saved on public.source_cards (author_id, saved_at);
create index if not exists source_cards_event on public.source_cards (event_id, saved_at desc);
create index if not exists source_cards_contribution on public.source_cards (contribution_id) where contribution_id is not null;
create index if not exists source_cards_sandbox on public.source_cards (sandbox_id) where sandbox_id is not null;

alter table public.source_cards enable row level security;

-- 3. Target readability dispatcher: app.can_read_target (Req 11.24, 12.24, 19.13, 27.24, 27.25; design line 1857)
-- This is the ONLY definition (remediation 2026-11-22, KH-13/KH-14; the former second definition in 0027 was removed and its Admin rules for quarantined targets and the profile
-- branch are merged here). Event visibility is the events_select policy of 0020: scope none or showcase, or a sandbox event of the caller's own active sandbox (events has no
-- is_visible column). Quarantined targets are hidden from everybody except an Admin (the report review path). A contribution is readable only through
-- app.can_read_payload(uuid), which has no Admin clause (Req 27.45).
create or replace function app.can_read_target(p_type text, p_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rec record;
  v_event_ok boolean;
begin
  if p_type in ('contribution', 'capsule_contribution') then
    return app.can_read_payload(p_id);
  elsif p_type = 'event_record' then
    select r.demo_scope, r.sandbox_id, r.moderation_state,
           (e.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
            or (e.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(e.sandbox_id))) as event_ok
      into v_rec
    from public.event_records r
    join public.events e on e.id = r.event_id
    where r.id = p_id;
    if not found or v_rec.event_ok is not true then
      return false;
    end if;
    if v_rec.moderation_state = 'quarantined' and not app.is_admin() then
      return false;
    end if;
    if v_rec.demo_scope = 'none' then return true; end if;
    return (v_rec.sandbox_id is not null and app.owns_active_sandbox(v_rec.sandbox_id));
  elsif p_type = 'event_post' then
    select p.demo_scope, p.sandbox_id, p.moderation_state,
           (e.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
            or (e.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(e.sandbox_id))) as event_ok
      into v_rec
    from public.event_posts p
    join public.events e on e.id = p.event_id
    where p.id = p_id;
    if not found or v_rec.event_ok is not true then
      return false;
    end if;
    if v_rec.moderation_state = 'quarantined' and not app.is_admin() then
      return false;
    end if;
    if v_rec.demo_scope = 'none' then return true; end if;
    return (v_rec.sandbox_id is not null and app.owns_active_sandbox(v_rec.sandbox_id));
  elsif p_type = 'source_card' then
    select s.contribution_id, s.event_id, s.moderation_state, s.demo_scope, s.sandbox_id into v_rec
    from public.source_cards s
    where s.id = p_id;
    if not found then
      return false;
    end if;
    if v_rec.moderation_state = 'quarantined' and not app.is_admin() then
      return false;
    end if;
    if v_rec.contribution_id is not null then
      return app.can_read_payload(v_rec.contribution_id);
    elsif v_rec.event_id is not null then
      select (e.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
              or (e.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(e.sandbox_id)))
        into v_event_ok
      from public.events e
      where e.id = v_rec.event_id;
      if v_event_ok is not true then
        return false;
      end if;
      if v_rec.demo_scope = 'none' then return true; end if;
      return (v_rec.sandbox_id is not null and app.owns_active_sandbox(v_rec.sandbox_id));
    end if;
    return false;
  elsif p_type = 'reflection' then
    -- contribution_reflections (the Now side of an opened capsule); same row rules as its SELECT policy (0005): scope predicate, visible reflection, readable parent
    select r.contribution_id, r.moderation_state, r.demo_scope, r.sandbox_id into v_rec
    from public.contribution_reflections r
    where r.id = p_id;
    if not found then return false; end if;
    if v_rec.moderation_state <> 'visible'::app.moderation_state and not app.is_admin() then
      return false;
    end if;
    if v_rec.demo_scope = 'template'::app.demo_scope then
      return false;
    elsif v_rec.demo_scope = 'sandbox'::app.demo_scope and not app.owns_active_sandbox(v_rec.sandbox_id) then
      return false;
    end if;
    return app.can_read_reflection_parent(v_rec.contribution_id);
  elsif p_type = 'profile' then
    return exists (select 1 from public.profiles where id = p_id);
  end if;
  return false;
end $$;

revoke all on function app.can_read_target(text, uuid) from public, anon, authenticated;
grant execute on function app.can_read_target(text, uuid) to anon, authenticated;

-- RLS policies for source_cards (following parent record, Req 11.24, 27.24)
create policy source_cards_select on public.source_cards
  for select
  to anon, authenticated
  using (
    moderation_state <> 'quarantined'
    and (
      -- 1. Contribution parent: follows can_read_payload (sealed barrier applies)
      (
        contribution_id is not null
        and app.can_read_payload(contribution_id)
      )
      -- 2. Event parent: an event the caller can read (events_select of 0020) in the same scope
      or (
        contribution_id is null
        and event_id is not null
        and exists (
          select 1 from public.events e
          where e.id = source_cards.event_id
            and (
              e.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
              or (e.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(e.sandbox_id))
            )
        )
        and (
          demo_scope = 'none'
          or (sandbox_id is not null and app.owns_active_sandbox(sandbox_id))
        )
      )
    )
  );

revoke insert, update, delete on table public.source_cards from public, anon, authenticated;
grant select on table public.source_cards to anon, authenticated;

-- 4. RPC: save_event_source_card (Req 8.7, 8.14, 11.2, 11.5, 11.6; design line 604)
create or replace function public.save_event_source_card(
  p_event_id uuid,
  p_url text,
  p_commentary text default '',
  p_record_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_evt public.events;
  v_rec public.event_records;
  v_url text := trim(coalesce(p_url, ''));
  v_commentary text := coalesce(trim(p_commentary), '');
  v_host text;
  v_card_id uuid;
  v_now timestamptz;
begin
  perform app.require_full_user();

  -- URL validation (Req 11.5)
  if char_length(v_url) < 1 or char_length(v_url) > 2048 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'url', 'reason', 'length_between_1_and_2048'));
  end if;

  if v_url !~* '^https?://' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'url', 'reason', 'must_be_http_or_https'));
  end if;

  if v_url ~* '^https?://[^/@]+@' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'url', 'reason', 'credentials_prohibited'));
  end if;

  -- Extract host
  v_host := lower(substring(v_url from '^https?://([^/:]+)'));
  if v_host is null or char_length(v_host) < 1 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'url', 'reason', 'invalid_host'));
  end if;

  -- Commentary validation (Req 11.6: 0 to 2,000 characters)
  if char_length(v_commentary) > 2000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'commentary', 'reason', 'max_length_2000'));
  end if;

  -- Content check
  if not app.content_check(v_commentary, v_url) then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'commentary', 'reason', 'content_check_failed'));
  end if;

  -- Event verification (Req 8.7, 8.14: binds to Event, never creates an Event)
  -- readable like the events_select policy of 0020 (scope none or showcase, or the caller's own active sandbox); events has no is_visible column
  select * into v_evt
  from public.events e
  where e.id = p_event_id
    and (
      e.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (e.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(e.sandbox_id))
    );
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('event_id', p_event_id));
  end if;

  v_now := app.clock_for(v_evt.sandbox_id);

  -- Attached record verification if provided
  if p_record_id is not null then
    select * into v_rec from public.event_records where id = p_record_id and event_id = p_event_id;
    if not found then
      perform app.fail('TT_NOT_FOUND', jsonb_build_object('record_id', p_record_id));
    end if;
  end if;

  insert into public.source_cards (
    author_id,
    event_id,
    event_record_id,
    url,
    url_host,
    commentary,
    category,
    metadata_status,
    ai_status,
    saved_at,
    demo_scope,
    sandbox_id
  ) values (
    v_uid,
    p_event_id,
    p_record_id,
    v_url,
    v_host,
    v_commentary,
    v_evt.category,
    'pending'::app.metadata_status,
    'pending'::app.ai_status,
    v_now,
    v_evt.demo_scope,
    v_evt.sandbox_id
  ) returning id into v_card_id;

  perform app.audit('source_card.save', 'source_cards', v_card_id, jsonb_build_object('event_id', p_event_id, 'url', v_url), null, v_evt.sandbox_id);

  return jsonb_build_object('ok', true, 'source_card_id', v_card_id);
end $$;

revoke all on function public.save_event_source_card(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.save_event_source_card(uuid, text, text, uuid) to authenticated;

-- 5. RPC: set_source_manual_metadata (Req 11.14; design line 605)
create or replace function public.set_source_manual_metadata(
  p_source_card_id uuid,
  p_title text,
  p_publisher text default null,
  p_published_on date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_card public.source_cards;
  v_title text := trim(coalesce(p_title, ''));
  v_publisher text := nullif(trim(coalesce(p_publisher, '')), '');
  v_now timestamptz;
begin
  perform app.require_full_user();

  select * into v_card from public.source_cards where id = p_source_card_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('source_card_id', p_source_card_id));
  end if;

  if v_card.author_id is distinct from v_uid then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'author_only'));
  end if;

  -- Title validation: 1 to 300 characters (Req 11.14)
  if char_length(v_title) < 1 or char_length(v_title) > 300 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'title', 'reason', 'length_between_1_and_300'));
  end if;

  -- Publisher validation: 0 to 200 characters (Req 11.14)
  if v_publisher is not null and char_length(v_publisher) > 200 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'publisher', 'reason', 'max_length_200'));
  end if;

  v_now := app.clock_for(v_card.sandbox_id);

  update public.source_cards
  set title = v_title,
      publisher = v_publisher,
      published_at = case when p_published_on is not null then p_published_on::timestamptz else null end,
      metadata_status = 'user_entered'::app.metadata_status,
      metadata_retrieved_at = v_now
  where id = p_source_card_id;

  perform app.audit('source_card.manual_metadata', 'source_cards', p_source_card_id, jsonb_build_object('title', v_title, 'publisher', v_publisher), null, v_card.sandbox_id);

  return jsonb_build_object('ok', true, 'source_card_id', p_source_card_id);
end $$;

revoke all on function public.set_source_manual_metadata(uuid, text, text, date) from public, anon, authenticated;
grant execute on function public.set_source_manual_metadata(uuid, text, text, date) to authenticated;

-- 6. Update add_contribution for source_link support (Req 4.1-4.6, 8.8, 11.2, 11.4-11.6, 4.17)
-- REPLACES public.add_contribution defined in 0010_contribution_reflection_rpcs.sql: CREATE OR REPLACE with the IDENTICAL argument list (uuid, app.contribution_type, text, text, text, jsonb, uuid),
-- so it is a replacement, not an overload. Strict superset of 0010: same full-user, FILLING/deadline, membership, body length (all types except source_link), video URL, content_check, consent-default-false,
-- metadata and payload inserts and audit; adds the source_link branch and the child source_cards row. Grants are restated below.
create or replace function public.add_contribution(
  p_capsule_id uuid,
  p_type app.contribution_type,
  p_text text default null,
  p_prediction_text text default null,
  p_video_url text default null,
  p_source jsonb default null,
  p_event_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_cid uuid;
  v_body text;
  v_check_passed boolean;
  v_source_url text;
  v_source_host text;
  v_source_commentary text;
  v_source_title text;
  v_source_publisher text;
  v_source_date date;
  v_meta_status app.metadata_status;
begin
  perform app.require_full_user();

  -- Materialize effective state
  v_cap := app.materialize_capsule(p_capsule_id);
  v_now := app.clock_for(v_cap.sandbox_id);

  -- Lifecycle and deadline check: must be effectively FILLING before deadline (Req 4.1, 4.2)
  if v_cap.status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  -- Membership check
  if v_cap.kind = 'personal' then
    if v_cap.owner_id is distinct from auth.uid() then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', p_capsule_id));
    end if;
  else
    if not exists (
      select 1 from public.capsule_members
      where capsule_id = p_capsule_id and user_id = auth.uid()
    ) then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', p_capsule_id));
    end if;
  end if;

  -- Prepare body text (prediction text stored in body_text if prediction type)
  if p_type = 'prediction' then
    v_body := coalesce(p_prediction_text, p_text);
  elsif p_type = 'source_link' then
    if p_source is null then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'source', 'reason', 'source_payload_required'));
    end if;
    v_source_url := trim(coalesce(p_source->>'url', ''));
    v_source_commentary := coalesce(trim(p_source->>'commentary'), '');
    v_source_title := nullif(trim(coalesce(p_source->>'title', '')), '');
    v_source_publisher := nullif(trim(coalesce(p_source->>'publisher', '')), '');

    -- URL validation (Req 11.5)
    if char_length(v_source_url) < 1 or char_length(v_source_url) > 2048 then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'source_url', 'reason', 'length_between_1_and_2048'));
    end if;
    if v_source_url !~* '^https?://' then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'source_url', 'reason', 'must_be_http_or_https'));
    end if;
    if v_source_url ~* '^https?://[^/@]+@' then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'source_url', 'reason', 'credentials_prohibited'));
    end if;

    v_source_host := lower(substring(v_source_url from '^https?://([^/:]+)'));
    if v_source_host is null or char_length(v_source_host) < 1 then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'source_url', 'reason', 'invalid_host'));
    end if;

    -- Commentary validation (Req 11.6: 0 to 2,000 characters)
    if char_length(v_source_commentary) > 2000 then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'commentary', 'reason', 'max_length_2000'));
    end if;

    if v_source_title is not null and char_length(v_source_title) > 300 then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'title', 'reason', 'max_length_300'));
    end if;

    if v_source_publisher is not null and char_length(v_source_publisher) > 200 then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'publisher', 'reason', 'max_length_200'));
    end if;

    v_body := nullif(v_source_commentary, '');
  else
    v_body := p_text;
  end if;

  -- Content validation (all types except source_link, as in 0010)
  -- Every type except source_link keeps the 0010 body length rule (source_link commentary is validated above)
  if p_type <> 'source_link' then
    if v_body is not null and (char_length(v_body) < 1 or char_length(v_body) > 10000) then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'text', 'reason', 'length_between_1_and_10000'));
    end if;
  end if;

  if p_video_url is not null then
    if char_length(p_video_url) > 2048 or p_video_url !~* '^https?://' then
      perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'video_url', 'reason', 'must_be_valid_http_or_https_url'));
    end if;
  end if;

  v_check_passed := app.content_check(coalesce(v_body, ''), coalesce(p_video_url, v_source_url));

  -- Insert metadata row (Req 4.4)
  insert into public.capsule_contributions (
    capsule_id,
    author_id,
    content_type,
    created_at,
    publish_publicly,
    ai_processing_consent,
    event_id,
    content_check_status,
    demo_scope,
    sandbox_id
  ) values (
    p_capsule_id,
    auth.uid(),
    p_type,
    v_now,
    false, -- Consents default to false (Req 4.4, 14.5, 28.1)
    false,
    p_event_id,
    case when v_check_passed then 'passed'::app.content_check else 'failed'::app.content_check end,
    v_cap.demo_scope,
    v_cap.sandbox_id
  ) returning id into v_cid;

  -- Insert payload row (Req 4.4, sealed barrier applies)
  insert into public.contribution_payloads (
    contribution_id,
    body_text,
    video_url,
    payload_sha256,
    updated_at,
    demo_scope,
    sandbox_id
  ) values (
    v_cid,
    v_body,
    p_video_url,
    '\x00'::bytea, -- Recomputed automatically by trigger app.payload_hash
    v_now,
    v_cap.demo_scope,
    v_cap.sandbox_id
  );

  -- For source_link, insert child source_card (Req 11.2, 11.24)
  if p_type = 'source_link' then
    v_meta_status := case when v_source_title is not null then 'user_entered'::app.metadata_status else 'pending'::app.metadata_status end;

    insert into public.source_cards (
      author_id,
      contribution_id,
      event_id,
      url,
      url_host,
      commentary,
      title,
      publisher,
      published_at,
      metadata_status,
      metadata_retrieved_at,
      ai_status,
      saved_at,
      demo_scope,
      sandbox_id
    ) values (
      auth.uid(),
      v_cid,
      p_event_id,
      v_source_url,
      v_source_host,
      v_source_commentary,
      v_source_title,
      v_source_publisher,
      case when p_source->>'published_on' is not null then (p_source->>'published_on')::timestamptz else null end,
      v_meta_status,
      case when v_source_title is not null then v_now else null end,
      'pending'::app.ai_status,
      v_now,
      v_cap.demo_scope,
      v_cap.sandbox_id
    );
  end if;

  perform app.audit('contribution.add', 'capsule_contributions', v_cid, jsonb_build_object('type', p_type), null, v_cap.sandbox_id);

  return jsonb_build_object('ok', true, 'contribution_id', v_cid);
end $$;

revoke all on function public.add_contribution(uuid, app.contribution_type, text, text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.add_contribution(uuid, app.contribution_type, text, text, text, jsonb, uuid) to authenticated;
