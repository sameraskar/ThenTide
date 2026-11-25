-- Purpose: Corrective migration: cancelling a DRAFT capsule violated capsules_check7 (found 2026-11-23, remote pgTAP remediation).
-- Requirements: 3.15 (the owner or Group_Creator may cancel while DRAFT), 5.21, 27.39; table rule of design.md "capsules" (check status = 'DRAFT' or kind = 'annual'
-- or sealing_deadline is not null).
-- Rollback: re-run the 0016 definition of public.cancel_capsule (restores the defect).
--
-- Defect (0016, public.cancel_capsule): a DRAFT capsule has no sealing deadline (create_group_capsule never sets one; create_personal_capsule no longer
-- does since 0035, as design.md requires). capsules_check7 (0002) allows a null deadline only while status = 'DRAFT', so "update ... set status =
-- 'CANCELLED'" on a DRAFT failed with 23514 and the cancellation required by Req 3.15 was impossible for every DRAFT group capsule and, after 0035,
-- for every DRAFT personal capsule. Confirmed remotely (personal_capsules.test.sql assertion "Owner can cancel capsule while DRAFT": 23514
-- capsules_check7).
--
-- Change: the cancel update also sets sealing_deadline = coalesce(sealing_deadline, v_now). For a DRAFT this records the cancellation time as the
-- (never used) deadline, which satisfies capsules_check7 and app.guard_capsule_lifecycle (a deadline may be set once when it was null). For a FILLING
-- capsule the value is unchanged, so the immutability guard (Req 5.16) is not touched. No constraint, guard, policy or grant is weakened.
-- OWNER DECISION NOTE: the alternative is to relax capsules_check7 to "status in ('DRAFT', 'CANCELLED') or kind = 'annual' or sealing_deadline is not
-- null" (and amend design.md). It was not chosen because it changes a documented table constraint.
--
-- Everything else is the 0016 body verbatim (no later migration redefines cancel_capsule): owner/creator check, DRAFT or FILLING-before-deadline rule,
-- invitation expiry, notifications, audit. CREATE OR REPLACE keeps owner and ACL; the revoke/grant pair restates 0016 exactly.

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

  -- Update status to CANCELLED and record timestamp
  update public.capsules
  set
    status = 'CANCELLED',
    cancelled_at = v_now,
    -- 0036: a DRAFT has no deadline yet; capsules_check7 requires one for every non-DRAFT status. Unchanged for FILLING (already set).
    sealing_deadline = coalesce(sealing_deadline, v_now)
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
