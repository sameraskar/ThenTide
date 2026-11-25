-- Purpose: Core notifications table, payload validation, notify helper and recipient-only RLS
-- Requirements: 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.17
-- Rollback: drop table if exists public.notifications cascade; drop function if exists app.notify; drop function if exists app.notification_payload; drop function if exists app.payload_keys_allowed;

-- Function validating allowable payload keys per notification type (Req 16.5, design.md line 1615)
create or replace function app.payload_keys_allowed(
  p_type app.notification_type,
  p_payload jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_allowed text[];
begin
  if jsonb_typeof(p_payload) <> 'object' then
    return false;
  end if;

  case p_type
    when 'capsule_invitation' then
      v_allowed := array['capsule_id', 'capsule_title', 'invitation_id', 'inviter_id', 'inviter_handle'];
    when 'contract_acceptance' then
      v_allowed := array['capsule_id', 'capsule_title', 'user_id', 'handle', 'version'];
    when 'contract_decline' then
      v_allowed := array['capsule_id', 'capsule_title', 'user_id', 'handle'];
    when 'contract_version_proposed' then
      v_allowed := array['capsule_id', 'capsule_title', 'version', 'proposed_by'];
    when 'group_contributions' then
      v_allowed := array['capsule_id', 'capsule_title', 'contribution_id', 'author_id'];
    when 'early_open_request' then
      v_allowed := array['capsule_id', 'capsule_title', 'request_id', 'proposed_open_at', 'requested_by'];
    when 'early_open_outcome' then
      v_allowed := array['capsule_id', 'capsule_title', 'request_id', 'outcome', 'opens_at'];
    when 'capsule_sealed' then
      v_allowed := array['capsule_id', 'capsule_title', 'sealed_at', 'opens_at'];
    when 'capsule_cancelled' then
      v_allowed := array['capsule_id', 'capsule_title', 'cancelled_at', 'reason'];
    when 'capsule_opened' then
      v_allowed := array['capsule_id', 'capsule_title', 'opened_at'];
    when 'event_activity' then
      v_allowed := array['event_id', 'event_title', 'event_slug', 'record_id'];
    when 'then_now_reflection' then
      v_allowed := array['capsule_id', 'capsule_title', 'contribution_id', 'author_id'];
    when 'content_check_notice' then
      v_allowed := array['target_type', 'target_id', 'capsule_id', 'reason'];
    else
      return false;
  end case;

  for v_key in select jsonb_object_keys(p_payload)
  loop
    if not (v_key = any(v_allowed)) then
      return false;
    end if;
  end loop;

  return true;
end $$;

-- Function constructing validated notification payload (Req 16.5)
create or replace function app.notification_payload(
  p_type app.notification_type,
  p_data jsonb
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  if not app.payload_keys_allowed(p_type, p_data) then
    perform app.fail('TT_VALIDATION', jsonb_build_object('message', 'Payload keys not allowed for notification type', 'type', p_type));
  end if;
  return p_data;
end $$;

-- Core notifications table (Req 16.2, 16.3, 16.5, 16.17)
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  type app.notification_type not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and app.payload_keys_allowed(type, payload)),
  idempotency_key text not null unique,
  dedupe_scope uuid null,
  read_at timestamptz null,
  created_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null))
);

-- Partial unique index for dedupe while unread (Req 16.17, 26.13)
create unique index notifications_unread_dedupe on public.notifications (recipient_id, type, dedupe_scope)
  where read_at is null and dedupe_scope is not null;

-- Index for ordering recipient notifications
create index notifications_recipient_created on public.notifications (recipient_id, created_at desc, id);

-- Row level security (Req 16.6, 27.28)
alter table public.notifications enable row level security;

-- Client permissions: SELECT only for authenticated recipients (Req 27.2)
revoke all on public.notifications from public, anon, authenticated;
grant select on public.notifications to authenticated;

create policy notifications_select on public.notifications
for select to authenticated
using (
  auth.uid() = recipient_id
  and (
    demo_scope = 'none'
    or (demo_scope = 'sandbox' and app.owns_active_sandbox(sandbox_id))
  )
);

-- Helper function to dispatch notifications with actor exclusion and idempotency (Req 16.3, 16.4, 20.28)
create or replace function app.notify(
  p_recipient_id uuid,
  p_type app.notification_type,
  p_payload jsonb,
  p_idempotency_key text,
  p_dedupe_scope uuid default null,
  p_actor_id uuid default null,
  p_sandbox_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_demo_scope app.demo_scope := 'none';
  v_recipient_kind app.profile_kind;
begin
  -- Actor exclusion: drop the acting User from recipient list (Req 16.4), except for early_open_request (Req 7.7)
  if p_actor_id is not null and p_actor_id = p_recipient_id and p_type <> 'early_open_request' then
    return;
  end if;

  -- Sandbox isolation
  if p_sandbox_id is not null then
    v_demo_scope := 'sandbox';
    -- Personas never receive notifications (Req 20.28, design.md line 1019)
    select kind into v_recipient_kind from public.profiles where id = p_recipient_id;
    if v_recipient_kind = 'demo_persona' then
      return;
    end if;
  end if;

  -- Insert with ON CONFLICT DO NOTHING for idempotent delivery (Req 16.3, 16.17)
  insert into public.notifications (
    recipient_id,
    type,
    payload,
    idempotency_key,
    dedupe_scope,
    demo_scope,
    sandbox_id
  )
  values (
    p_recipient_id,
    p_type,
    p_payload,
    p_idempotency_key,
    p_dedupe_scope,
    v_demo_scope,
    p_sandbox_id
  )
  on conflict do nothing;
end $$;

-- Restrict internal app function grants
revoke all on function app.payload_keys_allowed(app.notification_type, jsonb) from public, anon, authenticated;
revoke all on function app.notification_payload(app.notification_type, jsonb) from public, anon, authenticated;
revoke all on function app.notify(uuid, app.notification_type, jsonb, text, uuid, uuid, uuid) from public, anon, authenticated;
