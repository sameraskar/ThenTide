-- Migration: 0045_fix_materialize_sandbox.sql
-- Purpose: Corrective replacement of app.materialize_sandbox(uuid) originally defined in 0028_demo_sandbox_rpcs.sql.
-- Fixes capsules_check6 violation and missing group roster/cancellation handling when demo_fast_forward
-- advances a sandbox clock past a FILLING capsule's sealing_deadline.
-- Requirements: 20.11, 20.15, 5.19, 6.13, 6.14
-- Rollback: restore 0028_demo_sandbox_rpcs.sql definition of app.materialize_sandbox(uuid).

create or replace function app.materialize_sandbox(p_sandbox_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.demo_sandboxes;
  v_cap record;
  v_event record;
  v_member_count int;
  v_horizon app.opening_horizon;
  v_opens_at timestamptz;
begin
  select * into s from public.demo_sandboxes where id = p_sandbox_id;
  if not found then
    return;
  end if;

  -- 1. Advance capsules past deadlines / openings using Demo Clock
  for v_cap in
    select id, kind, status, visibility, opening_horizon, in_force_version, sealing_deadline, opens_at
    from public.capsules
    where sandbox_id = p_sandbox_id and demo_scope = 'sandbox'
  loop
    -- Sealing / under-minimum cancellation transition
    if v_cap.status = 'FILLING' and v_cap.sealing_deadline <= s.clock_at then
      if v_cap.kind = 'group' then
        select count(*) into v_member_count
        from public.capsule_members m
        where m.capsule_id = v_cap.id;

        if v_member_count < 2 then
          update public.capsules
          set status = 'CANCELLED',
              cancelled_at = v_cap.sealing_deadline
          where id = v_cap.id;

          update public.invitations
          set status = 'EXPIRED',
              responded_at = v_cap.sealing_deadline
          where capsule_id = v_cap.id
            and status = 'INVITED';

          continue;
        end if;

        select ccv.opening_horizon into v_horizon
        from public.capsule_contract_versions ccv
        where ccv.capsule_id = v_cap.id
          and ccv.version_no = v_cap.in_force_version;
        v_horizon := coalesce(v_horizon, v_cap.opening_horizon);
      else
        v_horizon := v_cap.opening_horizon;
      end if;

      v_opens_at := app.add_horizon(v_cap.sealing_deadline, v_horizon);

      -- Persist SEALED state with opens_at BEFORE inserting roster snapshots (guard_roster_insert allows FILLING/SEALED)
      update public.capsules
      set status = 'SEALED',
          sealed_at = v_cap.sealing_deadline,
          opens_at = v_opens_at,
          initial_opens_at = v_opens_at
      where id = v_cap.id;

      if v_cap.kind = 'group' then
        insert into public.capsule_roster_snapshots (
          capsule_id,
          user_id,
          frozen_at,
          demo_scope,
          sandbox_id
        )
        select
          m.capsule_id,
          m.user_id,
          v_cap.sealing_deadline,
          m.demo_scope,
          m.sandbox_id
        from public.capsule_members m
        where m.capsule_id = v_cap.id
        on conflict do nothing;

        update public.invitations
        set status = 'EXPIRED',
            responded_at = v_cap.sealing_deadline
        where capsule_id = v_cap.id
          and status = 'INVITED';
      end if;

      v_cap.status := 'SEALED';
      v_cap.opens_at := v_opens_at;
    end if;

    -- Opening transition (handles both already-SEALED and same-jump FILLING -> SEALED -> OPENED)
    if v_cap.status = 'SEALED' and v_cap.opens_at is not null and v_cap.opens_at <= s.clock_at then
      update public.capsules
      set status = 'OPENED',
          opened_at = s.clock_at,
          public_release_checked_at = case
            when v_cap.visibility = 'PUBLIC_ON_OPENING' then s.clock_at
            else null
          end
      where id = v_cap.id;
    end if;
  end loop;

  -- Expire any other sandbox invitations past expires_at on the Demo Clock
  update public.invitations
  set status = 'EXPIRED',
      responded_at = s.clock_at
  where sandbox_id = p_sandbox_id
    and demo_scope = 'sandbox'
    and status = 'INVITED'
    and expires_at <= s.clock_at;

  -- 2. Advance events using Demo Clock
  for v_event in
    select id, starts_at, ends_at, status
    from public.events
    where sandbox_id = p_sandbox_id and demo_scope = 'sandbox'
  loop
    if s.clock_at < v_event.starts_at then
      update public.events set status = 'scheduled' where id = v_event.id and status <> 'scheduled';
    elsif s.clock_at <= v_event.ends_at then
      update public.events set status = 'live' where id = v_event.id and status <> 'live';
    else
      update public.events set status = 'ended' where id = v_event.id and status <> 'ended';
    end if;
  end loop;
end $$;

revoke all on function app.materialize_sandbox(uuid) from public, anon, authenticated;
grant execute on function app.materialize_sandbox(uuid) to anon, authenticated;
comment on function app.materialize_sandbox(uuid) is 'Corrective replacement of 0028 app.materialize_sandbox: advances sandbox capsules (SEALED with opens_at + roster snapshot, CANCELLED if group < 2 members, and OPENED) plus invitations and events on the sandbox Demo Clock.';
