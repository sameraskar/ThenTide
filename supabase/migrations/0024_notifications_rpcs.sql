-- Purpose: Notification read/count RPCs, recipient triggers, and Realtime publication (Task 21.1)
-- Requirements: 16.1, 16.8, 16.9, 16.10, 16.11, 16.12, 16.13, 16.16, 16.17, 16.18, 16.19, 26.12-26.16, 20.28
-- Remediation 2026-11-22 (KH-11): the reflection trigger is on public.contribution_reflections (there is no capsule_reflections table; the capsule comes from the parent contribution),
-- recipients are the capsule_members rows plus capsules.owner_id (a member row IS accepted membership, the creator has is_creator = true), the effective status comes from
-- (app.capsule_state(capsule)).status, mark_notification_read reads invitations.invitee_id (there is no invitations.user_id), and both triggers return early for template and
-- showcase rows and while the sandbox_clone token is active (cloning a sandbox creates no notifications, Req 20.28).
-- Rollback: drop trigger if exists tt40_notify_group_reflection on public.contribution_reflections; drop trigger if exists tt40_notify_group_contribution on public.capsule_contributions; drop function if exists app.notify_group_reflection(); drop function if exists app.notify_group_contribution(); drop function if exists public.count_unread_notifications(); drop function if exists public.mark_notification_read(uuid);

-- 1. mark_notification_read (Req 16.9, 16.10, 27.28; design line 629)
create or replace function public.mark_notification_read(
  p_notification_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_notif public.notifications;
  v_now timestamptz;
  v_related_type text := null;
  v_related_id uuid := null;
  v_accessible boolean := false;
  v_cap public.capsules;
  v_evt public.events;
  v_inv public.invitations;
begin
  if v_uid is null then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'authenticated_required'));
  end if;

  select * into v_notif
  from public.notifications
  where id = p_notification_id;

  if not found or v_notif.recipient_id <> v_uid then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('field', 'notification_id'));
  end if;

  v_now := app.clock_for(v_notif.sandbox_id);

  -- Set read_at if not already set (Req 16.9)
  if v_notif.read_at is null then
    update public.notifications
    set read_at = v_now
    where id = p_notification_id;
  end if;

  -- Evaluate accessibility at Server_Time (Req 16.9, 16.10)
  case v_notif.type
    when 'capsule_invitation' then
      v_related_type := 'invitation';
      begin
        v_related_id := (v_notif.payload ->> 'invitation_id')::uuid;
        select * into v_inv from public.invitations where id = v_related_id and invitee_id = v_uid;
        v_accessible := found and v_inv.status = 'INVITED'::app.invitation_status;
      exception when others then
        v_accessible := false;
      end;

    when 'contract_acceptance', 'contract_decline', 'contract_version_proposed', 'group_contributions', 'capsule_sealed', 'capsule_cancelled', 'capsule_opened', 'then_now_reflection' then
      v_related_type := 'capsule';
      begin
        v_related_id := (v_notif.payload ->> 'capsule_id')::uuid;
        select * into v_cap from public.capsules where id = v_related_id;
        v_accessible := found and app.can_read_capsule_meta(v_cap);
      exception when others then
        v_accessible := false;
      end;

    when 'early_open_request', 'early_open_outcome' then
      v_related_type := 'early_open_request';
      begin
        v_related_id := (v_notif.payload ->> 'request_id')::uuid;
        select * into v_cap from public.capsules where id = (v_notif.payload ->> 'capsule_id')::uuid;
        v_accessible := found and app.can_read_capsule_meta(v_cap);
      exception when others then
        v_accessible := false;
      end;

    when 'event_activity' then
      v_related_type := 'event';
      begin
        v_related_id := (v_notif.payload ->> 'event_id')::uuid;
        -- same visibility as the events_select policy of 0020 (scope none or showcase, or the caller's own active sandbox)
        select * into v_evt from public.events where id = v_related_id;
        v_accessible := found
          and (
            v_evt.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
            or (v_evt.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(v_evt.sandbox_id))
          );
      exception when others then
        v_accessible := false;
      end;

    when 'content_check_notice' then
      v_related_type := coalesce(v_notif.payload ->> 'target_type', 'content');
      begin
        v_related_id := (v_notif.payload ->> 'target_id')::uuid;
      exception when others then
        v_related_id := null;
      end;
      v_accessible := false;

    else
      v_related_type := 'item';
      v_related_id := null;
      v_accessible := false;
  end case;

  return jsonb_build_object(
    'related_type', v_related_type,
    'related_id', v_related_id,
    'accessible', coalesce(v_accessible, false)
  );
end $$;

-- 2. count_unread_notifications (Req 16.12; design lines 623, 2812)
create or replace function public.count_unread_notifications()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := 0;
begin
  if v_uid is null then
    return 0;
  end if;

  select count(*)::integer into v_count
  from public.notifications
  where recipient_id = v_uid
    and read_at is null
    and (
      demo_scope = 'none'::app.demo_scope
      or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
    );

  return v_count;
end $$;

-- 3. Trigger helper: notify group contributions (Req 16.16, 16.17)
create or replace function app.notify_group_contribution()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capsule public.capsules;
  v_member record;
begin
  -- Template and showcase rows are fixed snapshots; a sandbox clone (private sandbox_clone token) is not user activity (Req 20.28): no notification.
  if NEW.demo_scope in ('template'::app.demo_scope, 'showcase'::app.demo_scope)
     or (NEW.sandbox_id is not null and private.exception_active('sandbox_clone', NEW.sandbox_id)) then
    return NEW;
  end if;

  select * into v_capsule
  from public.capsules
  where id = NEW.capsule_id;

  if not found or v_capsule.kind <> 'group'::app.capsule_kind then
    return NEW;
  end if;

  if (app.capsule_state(v_capsule)).status <> 'FILLING'::app.capsule_status then
    return NEW;
  end if;

  -- Notify every other Accepted_Member (a capsule_members row; the Group_Creator has is_creator = true and a row too) and the owner, with dedupe while unread on capsule_id (Req 16.16, 16.17)
  for v_member in
    select m.user_id
    from (
      select cm.user_id from public.capsule_members cm where cm.capsule_id = v_capsule.id
      union
      select v_capsule.owner_id where v_capsule.owner_id is not null
    ) m
    where m.user_id <> NEW.author_id
  loop
    perform app.notify(
      p_recipient_id => v_member.user_id,
      p_type => 'group_contributions'::app.notification_type,
      p_payload => jsonb_build_object(
        'capsule_id', v_capsule.id,
        'capsule_title', v_capsule.title,
        'contribution_id', NEW.id,
        'author_id', NEW.author_id
      ),
      p_idempotency_key => 'group_contributions:' || v_capsule.id::text || ':' || NEW.id::text || ':' || v_member.user_id::text,
      p_dedupe_scope => v_capsule.id,
      p_actor_id => NEW.author_id,
      p_sandbox_id => v_capsule.sandbox_id
    );
  end loop;

  return NEW;
end $$;

drop trigger if exists tt40_notify_group_contribution on public.capsule_contributions;
create trigger tt40_notify_group_contribution
  after insert on public.capsule_contributions
  for each row execute function app.notify_group_contribution();

-- 4. Trigger helper: notify group reflections (Req 16.18)
create or replace function app.notify_group_reflection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capsule public.capsules;
  v_contribution_id uuid;
  v_member record;
begin
  -- Template and showcase rows are fixed snapshots; a sandbox clone (private sandbox_clone token) is not user activity (Req 20.28): no notification.
  if NEW.demo_scope in ('template'::app.demo_scope, 'showcase'::app.demo_scope)
     or (NEW.sandbox_id is not null and private.exception_active('sandbox_clone', NEW.sandbox_id)) then
    return NEW;
  end if;

  -- contribution_reflections has no capsule_id: the capsule is the one of the parent contribution
  select c.* into v_capsule
  from public.capsule_contributions cc
  join public.capsules c on c.id = cc.capsule_id
  where cc.id = NEW.contribution_id;

  if not found or v_capsule.kind <> 'group'::app.capsule_kind then
    return NEW;
  end if;
  v_contribution_id := NEW.contribution_id;

  if (app.capsule_state(v_capsule)).status <> 'OPENED'::app.capsule_status then
    return NEW;
  end if;

  -- Notify every other Accepted_Member of the opened group capsule (Req 16.18); the reflection author is excluded
  for v_member in
    select m.user_id
    from (
      select cm.user_id from public.capsule_members cm where cm.capsule_id = v_capsule.id
      union
      select v_capsule.owner_id where v_capsule.owner_id is not null
    ) m
    where m.user_id <> NEW.author_id
  loop
    perform app.notify(
      p_recipient_id => v_member.user_id,
      p_type => 'then_now_reflection'::app.notification_type,
      p_payload => jsonb_build_object(
        'capsule_id', v_capsule.id,
        'capsule_title', v_capsule.title,
        'contribution_id', v_contribution_id,
        'author_id', NEW.author_id
      ),
      p_idempotency_key => 'then_now_reflection:' || v_capsule.id::text || ':' || NEW.id::text || ':' || v_member.user_id::text,
      p_dedupe_scope => v_capsule.id,
      p_actor_id => NEW.author_id,
      p_sandbox_id => v_capsule.sandbox_id
    );
  end loop;

  return NEW;
end $$;

drop trigger if exists tt40_notify_group_reflection on public.contribution_reflections;
create trigger tt40_notify_group_reflection
  after insert on public.contribution_reflections
  for each row execute function app.notify_group_reflection();

-- 5. Realtime publication integration (Req 16.13; design lines 1040-1041)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
      alter publication supabase_realtime add table public.notifications;
    end if;
  end if;
exception when others then
  null; -- Non-fatal if publication not configured in local environment
end $$;

-- 6. Permissions & Grants (design lines 2812, 2820)
-- Trigger functions: invoked only by their triggers (same pattern as the 0006 trigger functions); no API role has EXECUTE.
revoke all on function app.notify_group_contribution() from public, anon, authenticated;
revoke all on function app.notify_group_reflection() from public, anon, authenticated;

revoke all on function public.mark_notification_read(uuid) from public, anon, authenticated;
grant execute on function public.mark_notification_read(uuid) to authenticated;

revoke all on function public.count_unread_notifications() from public, anon, authenticated;
grant execute on function public.count_unread_notifications() to authenticated;
