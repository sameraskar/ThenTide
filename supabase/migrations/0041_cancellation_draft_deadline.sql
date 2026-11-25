-- Purpose: Relax capsules_check7 to permit a null sealing deadline for CANCELLED capsules, and restore cancel_capsule to preserve null draft deadline.
-- Requirements: 3.4 (sealing deadline definition), 3.15, 5.3, 5.21 (cancelling DRAFT or FILLING capsules), 27.39.
-- Rollback: alter table public.capsules drop constraint capsules_check7; alter table public.capsules add constraint capsules_check7 check (status = 'DRAFT' or kind = 'annual' or sealing_deadline is not null); and re-run 0036 definition of public.cancel_capsule.
--
-- Background: Migration 0036 set sealing_deadline = coalesce(sealing_deadline, v_now) on cancel to satisfy capsules_check7.
-- However, semantically a cancelled DRAFT capsule never reached FILLING and has no sealing deadline.
-- This migration updates capsules_check7 to allow CANCELLED capsules to have a null deadline,
-- and updates public.cancel_capsule (replaces 0036 and 0016) so that sealing_deadline is not assigned on cancellation.

alter table public.capsules drop constraint if exists capsules_check7;
alter table public.capsules add constraint capsules_check7 check (
  status in ('DRAFT'::app.capsule_status, 'CANCELLED'::app.capsule_status)
  or kind = 'annual'::app.capsule_kind
  or sealing_deadline is not null
);

create or replace function public.cancel_capsule(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_member record;
  v_invitee record;
begin
  perform app.require_full_user();

  select * into v_cap
  from public.capsules
  where id = p_capsule_id
  for update;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id));
  end if;

  -- Only owner of personal or creator of group can cancel (Req 3.15, 5.21)
  if v_cap.owner_id is distinct from auth.uid() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('message', 'Only capsule owner or group creator can cancel capsule'));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Allowed only while DRAFT or FILLING before deadline (Req 3.15, 3.16)
  if v_cap.status not in ('DRAFT', 'FILLING') or (v_cap.status = 'FILLING' and v_now >= v_cap.sealing_deadline) then
    perform app.fail('TT_CANNOT_CANCEL', jsonb_build_object('status', v_cap.status));
  end if;

  -- Update status to CANCELLED and record timestamp.
  -- 0041: capsules_check7 now allows CANCELLED to have a null deadline, so sealing_deadline is unchanged.
  update public.capsules
  set
    status = 'CANCELLED',
    cancelled_at = v_now
  where id = p_capsule_id;

  -- If group capsule, expire open invitations and notify (Req 5.21, 16.20)
  if v_cap.kind = 'group' then
    -- Record invitees who held INVITED status immediately before cancellation (Req 5.21)
    for v_invitee in
      select invitee_id, id as invitation_id
      from public.invitations
      where capsule_id = p_capsule_id and status = 'INVITED'
    loop
      perform app.notify(
        v_invitee.invitee_id,
        'capsule_cancelled'::app.notification_type,
        jsonb_build_object(
          'capsule_id', v_cap.id,
          'capsule_title', v_cap.title,
          'cancelled_at', v_now,
          'reason', 'cancelled_by_creator'
        ),
        'capsule_cancelled:' || v_cap.id || ':' || v_invitee.invitee_id,
        null,
        auth.uid(),
        v_cap.sandbox_id
      );
    end loop;

    -- Set every INVITED invitation to EXPIRED (Req 5.21, 6.14)
    update public.invitations
    set status = 'EXPIRED'
    where capsule_id = p_capsule_id and status = 'INVITED';

    -- Notify every Accepted_Member other than Group_Creator (Req 5.21)
    for v_member in
      select user_id
      from public.capsule_members
      where capsule_id = p_capsule_id and user_id <> auth.uid()
    loop
      perform app.notify(
        v_member.user_id,
        'capsule_cancelled'::app.notification_type,
        jsonb_build_object(
          'capsule_id', v_cap.id,
          'capsule_title', v_cap.title,
          'cancelled_at', v_now,
          'reason', 'cancelled_by_creator'
        ),
        'capsule_cancelled:' || v_cap.id || ':' || v_member.user_id,
        null,
        auth.uid(),
        v_cap.sandbox_id
      );
    end loop;
  end if;

  perform app.audit(
    'capsule.cancel',
    'capsules',
    p_capsule_id,
    jsonb_build_object('kind', v_cap.kind),
    null,
    v_cap.sandbox_id
  );

  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.cancel_capsule(uuid) from public, anon, authenticated;
grant execute on function public.cancel_capsule(uuid) to authenticated;
comment on function public.cancel_capsule(uuid) is 'Cancels a DRAFT or FILLING capsule before its deadline. Leaves sealing_deadline unchanged (null for drafts). EXECUTE for authenticated only.';
