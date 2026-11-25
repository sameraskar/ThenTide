-- REPLACEMENT NOTICE: this file intentionally REPLACES (CREATE OR REPLACE, identical argument list) two functions first defined in 0009_personal_capsule_rpcs.sql:
--   app.materialize_capsule(uuid)  - strict superset of 0009: the 0009 personal-capsule derivation via app.capsule_state is kept verbatim as the fall-through branch;
--   public.cancel_capsule(uuid)    - strict superset of 0009: same owner/status/deadline rules, adds group invitation expiry, notifications, cancelled_at.
-- Grants are restated at the end of this file (no anon/authenticated EXECUTE on app.materialize_capsule; EXECUTE on cancel_capsule for authenticated only). Audit rows keep sandbox_id.
-- Purpose: Extend app.materialize_capsule for group sealing/roster freeze/cancellation and update cancel_capsule
-- Requirements: 3.15, 5.9, 5.11, 5.12, 5.19, 5.20, 5.21, 6.13, 6.14, 6.15, 16.20
-- Rollback: Reverts app.materialize_capsule and cancel_capsule to 0009 definitions.

-- Materializes effective transitions for a capsule before sensitive actions (extended for groups, Req 5.11, 5.19, 6.13, 6.14)
create or replace function app.materialize_capsule(p_capsule_id uuid)
returns public.capsules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_state app.capsule_state_t;
  v_now timestamptz;
  v_member_count int;
  v_sealed_at timestamptz;
  v_opens_at timestamptz;
  v_horizon app.opening_horizon;
  v_member record;
begin
  select * into v_cap
  from public.capsules
  where id = p_capsule_id
  for update;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', p_capsule_id));
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);

  -- Group capsule deadline transitions (Req 5.11, 5.19, 6.13, 6.14)
  if v_cap.kind = 'group' and v_cap.status = 'FILLING' and v_now >= v_cap.sealing_deadline then
    select count(*) into v_member_count
    from public.capsule_members
    where capsule_id = v_cap.id;

    if v_member_count >= 2 then
      -- Group has at least 2 members: seal at deadline (Req 5.11)
      v_sealed_at := v_cap.sealing_deadline;

      select opening_horizon into v_horizon
      from public.capsule_contract_versions
      where capsule_id = v_cap.id and version_no = v_cap.in_force_version;

      v_opens_at := app.add_horizon(v_sealed_at, v_horizon);

      update public.capsules
      set
        status = (case when v_now >= v_opens_at then 'OPENED'::app.capsule_status else 'SEALED'::app.capsule_status end),
        sealed_at = v_sealed_at,
        opens_at = v_opens_at,
        initial_opens_at = v_opens_at
      where id = v_cap.id
      returning * into v_cap;

      -- Freeze member roster at sealing (Req 6.13)
      insert into public.capsule_roster_snapshots (
        capsule_id,
        user_id,
        frozen_at,
        demo_scope,
        sandbox_id
      )
      select
        capsule_id,
        user_id,
        v_sealed_at,
        demo_scope,
        sandbox_id
      from public.capsule_members
      where capsule_id = v_cap.id
      on conflict do nothing;

      -- Expire remaining INVITED invitations (Req 6.14)
      update public.invitations
      set status = 'EXPIRED'
      where capsule_id = v_cap.id and status = 'INVITED';

      perform app.audit(
        'capsule.seal_group',
        'capsules',
        v_cap.id,
        jsonb_build_object(
          'roster_count', v_member_count,
          'sealed_at', v_sealed_at,
          'opens_at', v_opens_at
        ),
        'system',
        v_cap.sandbox_id
      );

      -- Notify all roster members (Req 16.1)
      for v_member in
        select user_id from public.capsule_members where capsule_id = v_cap.id
      loop
        perform app.notify(
          v_member.user_id,
          'capsule_sealed'::app.notification_type,
          jsonb_build_object(
            'capsule_id', v_cap.id,
            'capsule_title', v_cap.title,
            'sealed_at', v_sealed_at,
            'opens_at', v_opens_at
          ),
          'capsule_sealed:' || v_cap.id || ':' || v_member.user_id,
          null,
          null,
          v_cap.sandbox_id
        );
      end loop;

    else
      -- Group has fewer than 2 members at deadline: CANCELLED (Req 5.19)
      update public.capsules
      set
        status = 'CANCELLED'::app.capsule_status,
        cancelled_at = v_now
      where id = v_cap.id
      returning * into v_cap;

      -- Expire remaining INVITED invitations (Req 6.14)
      update public.invitations
      set status = 'EXPIRED'
      where capsule_id = v_cap.id and status = 'INVITED';

      perform app.audit(
        'capsule.cancel_under_members',
        'capsules',
        v_cap.id,
        jsonb_build_object('roster_count', v_member_count),
        'system',
        v_cap.sandbox_id
      );

      -- Notify creator and every Accepted_Member (Req 5.19, 16.20)
      for v_member in
        select user_id from public.capsule_members where capsule_id = v_cap.id
      loop
        perform app.notify(
          v_member.user_id,
          'capsule_cancelled'::app.notification_type,
          jsonb_build_object(
            'capsule_id', v_cap.id,
            'capsule_title', v_cap.title,
            'cancelled_at', v_now,
            'reason', 'under_min_members'
          ),
          'capsule_cancelled:' || v_cap.id || ':' || v_member.user_id,
          null,
          null,
          v_cap.sandbox_id
        );
      end loop;

    end if;

    return v_cap;
  end if;

  -- Default personal capsule state derivation (from 0009)
  v_state := app.capsule_state(v_cap);

  if v_cap.status is distinct from v_state.status then
    update public.capsules
    set
      status = v_state.status,
      sealed_at = coalesce(v_state.sealed_at, v_cap.sealed_at),
      opens_at = coalesce(v_state.opens_at, v_cap.opens_at)
    where id = p_capsule_id
    returning * into v_cap;

    perform app.audit(
      'capsule.materialize',
      'capsules',
      p_capsule_id,
      jsonb_build_object('from_status', v_state.status, 'to_status', v_cap.status),
      'system',
      v_cap.sandbox_id
    );
  end if;

  return v_cap;
end $$;

-- RPC: cancel_capsule (Extended for group creators with notifications, Req 3.15, 3.16, 5.21, 6.14, 16.20)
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

-- Permissions (Req 27.2)
revoke all on function app.materialize_capsule(uuid) from public, anon, authenticated;

revoke all on function public.cancel_capsule(uuid) from public, anon, authenticated;
grant execute on function public.cancel_capsule(uuid) to authenticated;
