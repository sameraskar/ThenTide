-- Purpose: Due_Worker scheduled transitions (private.process_due_transitions) and worker_errors table
-- Requirements: 3.6, 3.14, 5.11, 5.19, 6.10, 7.16, 7.18, 7.22, 21.5, 21.6, 21.7, 21.9, 21.12, 27.38
-- Rollback: drop function if exists private.process_due_transitions; drop table if exists private.worker_errors;

-- Worker errors table to record failed per-item transitions (Req 21.7)
create table if not exists private.worker_errors (
  id uuid primary key default gen_random_uuid(),
  item_type text not null,
  item_id uuid not null,
  error_code text not null,
  error_message text not null,
  created_at timestamptz not null default clock_timestamp()
);

alter table private.worker_errors enable row level security;
revoke all on table private.worker_errors from public, anon, authenticated;
grant select, insert on table private.worker_errors to service_role;

-- Function: private.process_due_transitions (Req 21.5, 21.6, 21.7, 21.9, 21.12)
-- Executes scheduled lifecycle transitions in canonical order:
--   a. Seal (personal and group with >= 2 members past deadline)
--   b. Cancel (group with < 2 members past deadline)
--   c. Expire invitations (INVITED past expires_at)
--   d. Expire Early_Open_Requests (PENDING past expires_at)
--   e. Open (SEALED past opens_at)
create or replace function private.process_due_transitions(p_limit int default 500)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 1000);
  v_count_sealed int := 0;
  v_count_cancelled int := 0;
  v_count_inv_expired int := 0;
  v_count_req_expired int := 0;
  v_count_opened int := 0;
  v_count_errors int := 0;

  v_item record;
  v_now timestamptz;
  v_sealed_at timestamptz;
  v_opens_at timestamptz;
  v_horizon app.opening_horizon;
  v_member_count int;
  v_member record;
begin
  -- -----------------------------------------------------------------------------------------------------------------
  -- Step a. Seal: FILLING Personal and Group capsules with >= 2 members past deadline (Req 3.6, 5.11, 6.13, 6.14)
  -- -----------------------------------------------------------------------------------------------------------------
  for v_item in
    select c.id, c.kind, c.owner_id, c.title, c.sealing_deadline, c.opening_horizon, c.in_force_version, c.sandbox_id
    from public.capsules c
    where c.status = 'FILLING'
      and c.demo_scope in ('none', 'sandbox')
      and c.sealing_deadline <= app.clock_for(c.sandbox_id)
      and (
        c.kind = 'personal'
        or (
          c.kind = 'group'
          and (select count(*) from public.capsule_members m where m.capsule_id = c.id) >= 2
        )
      )
    order by c.sealing_deadline asc
    limit v_limit
    for update skip locked
  loop
    begin
      v_now := app.clock_for(v_item.sandbox_id);
      v_sealed_at := v_item.sealing_deadline;

      if v_item.kind = 'group' then
        select opening_horizon into v_horizon
        from public.capsule_contract_versions
        where capsule_id = v_item.id and version_no = v_item.in_force_version;
        v_horizon := coalesce(v_horizon, v_item.opening_horizon);
      else
        v_horizon := v_item.opening_horizon;
      end if;

      v_opens_at := app.add_horizon(v_sealed_at, v_horizon);

      -- Update capsule status with expected status guard
      update public.capsules
      set
        status = (case when v_now >= v_opens_at then 'OPENED'::app.capsule_status else 'SEALED'::app.capsule_status end),
        sealed_at = v_sealed_at,
        opens_at = v_opens_at,
        initial_opens_at = v_opens_at
      where id = v_item.id and status = 'FILLING';

      if v_item.kind = 'group' then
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
        where capsule_id = v_item.id
        on conflict do nothing;

        -- Expire pending invitations (Req 6.14)
        update public.invitations
        set status = 'EXPIRED', responded_at = v_now
        where capsule_id = v_item.id and status = 'INVITED';

        select count(*) into v_member_count
        from public.capsule_roster_snapshots
        where capsule_id = v_item.id;

        perform app.audit(
          'capsule.seal_group',
          'capsules',
          v_item.id,
          jsonb_build_object(
            'roster_count', v_member_count,
            'sealed_at', v_sealed_at,
            'opens_at', v_opens_at
          ),
          null,
          v_item.sandbox_id
        );

        -- Notify all roster members
        for v_member in
          select user_id from public.capsule_roster_snapshots where capsule_id = v_item.id
        loop
          perform app.notify(
            v_member.user_id,
            'capsule_sealed'::app.notification_type,
            jsonb_build_object(
              'capsule_id', v_item.id,
              'capsule_title', v_item.title,
              'sealed_at', v_sealed_at,
              'opens_at', v_opens_at
            ),
            'capsule_sealed:' || v_item.id || ':' || v_member.user_id,
            null,
            null,
            v_item.sandbox_id
          );
        end loop;
      else
        -- Personal capsule seal
        perform app.audit(
          'capsule.seal_personal',
          'capsules',
          v_item.id,
          jsonb_build_object(
            'sealed_at', v_sealed_at,
            'opens_at', v_opens_at
          ),
          null,
          v_item.sandbox_id
        );

        perform app.notify(
          v_item.owner_id,
          'capsule_sealed'::app.notification_type,
          jsonb_build_object(
            'capsule_id', v_item.id,
            'capsule_title', v_item.title,
            'sealed_at', v_sealed_at,
            'opens_at', v_opens_at
          ),
          'capsule_sealed:' || v_item.id || ':' || v_item.owner_id,
          null,
          null,
          v_item.sandbox_id
        );
      end if;

      v_count_sealed := v_count_sealed + 1;
    exception when others then
      insert into private.worker_errors (item_type, item_id, error_code, error_message)
      values ('seal_capsule', v_item.id, SQLSTATE, SQLERRM);
      v_count_errors := v_count_errors + 1;
    end;
  end loop;

  -- -----------------------------------------------------------------------------------------------------------------
  -- Step b. Cancel: FILLING Group capsules with < 2 members past deadline (Req 5.19)
  -- -----------------------------------------------------------------------------------------------------------------
  for v_item in
    select c.id, c.owner_id, c.title, c.sealing_deadline, c.sandbox_id
    from public.capsules c
    where c.status = 'FILLING'
      and c.kind = 'group'
      and c.demo_scope in ('none', 'sandbox')
      and c.sealing_deadline <= app.clock_for(c.sandbox_id)
      and (select count(*) from public.capsule_members m where m.capsule_id = c.id) < 2
    order by c.sealing_deadline asc
    limit v_limit
    for update skip locked
  loop
    begin
      v_now := app.clock_for(v_item.sandbox_id);

      update public.capsules
      set
        status = 'CANCELLED'::app.capsule_status,
        cancelled_at = v_item.sealing_deadline
      where id = v_item.id and status = 'FILLING';

      -- Expire pending invitations
      update public.invitations
      set status = 'EXPIRED', responded_at = v_now
      where capsule_id = v_item.id and status = 'INVITED';

      perform app.audit(
        'capsule.cancel_under_minimum',
        'capsules',
        v_item.id,
        jsonb_build_object(
          'reason', 'minimum_members_not_met',
          'cancelled_at', v_item.sealing_deadline
        ),
        null,
        v_item.sandbox_id
      );

      -- Notify creator and accepted members
      for v_member in
        select user_id from public.capsule_members where capsule_id = v_item.id
      loop
        perform app.notify(
          v_member.user_id,
          'capsule_cancelled'::app.notification_type,
          jsonb_build_object(
            'capsule_id', v_item.id,
            'capsule_title', v_item.title,
            'cancelled_at', v_item.sealing_deadline,
            'reason', 'minimum_members_not_met'
          ),
          'capsule_cancelled:' || v_item.id || ':' || v_member.user_id,
          null,
          null,
          v_item.sandbox_id
        );
      end loop;

      v_count_cancelled := v_count_cancelled + 1;
    exception when others then
      insert into private.worker_errors (item_type, item_id, error_code, error_message)
      values ('cancel_capsule', v_item.id, SQLSTATE, SQLERRM);
      v_count_errors := v_count_errors + 1;
    end;
  end loop;

  -- -----------------------------------------------------------------------------------------------------------------
  -- Step c. Expire invitations: INVITED past expires_at (Req 6.10)
  -- -----------------------------------------------------------------------------------------------------------------
  for v_item in
    select i.id, i.capsule_id, i.invitee_id, i.sandbox_id
    from public.invitations i
    where i.status = 'INVITED'
      and i.demo_scope in ('none', 'sandbox')
      and i.expires_at <= app.clock_for(i.sandbox_id)
    order by i.expires_at asc
    limit v_limit
    for update skip locked
  loop
    begin
      v_now := app.clock_for(v_item.sandbox_id);

      update public.invitations
      set status = 'EXPIRED', responded_at = v_now
      where id = v_item.id and status = 'INVITED';

      perform app.audit(
        'invitation.expire',
        'invitations',
        v_item.id,
        jsonb_build_object('expired_at', v_now),
        null,
        v_item.sandbox_id
      );

      v_count_inv_expired := v_count_inv_expired + 1;
    exception when others then
      insert into private.worker_errors (item_type, item_id, error_code, error_message)
      values ('expire_invitation', v_item.id, SQLSTATE, SQLERRM);
      v_count_errors := v_count_errors + 1;
    end;
  end loop;

  -- -----------------------------------------------------------------------------------------------------------------
  -- Step d. Expire Early_Open_Requests: PENDING past expires_at (Req 7.16, 7.22)
  -- -----------------------------------------------------------------------------------------------------------------
  for v_item in
    select r.id, r.capsule_id, r.expires_at, r.sandbox_id
    from public.early_open_requests r
    where r.status = 'PENDING'
      and r.demo_scope in ('none', 'sandbox')
      and r.expires_at <= app.clock_for(r.sandbox_id)
    order by r.expires_at asc
    limit v_limit
    for update skip locked
  loop
    begin
      v_now := app.clock_for(v_item.sandbox_id);

      update public.early_open_requests
      set status = 'EXPIRED', closed_at = v_now
      where id = v_item.id and status = 'PENDING';

      perform app.audit(
        'early_open.expire',
        'early_open_requests',
        v_item.id,
        jsonb_build_object('expired_at', v_now),
        null,
        v_item.sandbox_id
      );

      -- Notify frozen roster members of expiration outcome
      for v_member in
        select crs.user_id, c.title
        from public.capsule_roster_snapshots crs
        join public.capsules c on c.id = crs.capsule_id
        where crs.capsule_id = v_item.capsule_id
      loop
        perform app.notify(
          v_member.user_id,
          'early_open_outcome'::app.notification_type,
          jsonb_build_object(
            'capsule_id', v_item.capsule_id,
            'capsule_title', v_member.title,
            'request_id', v_item.id,
            'outcome', 'EXPIRED',
            'opens_at', v_now
          ),
          'eor_outcome:' || v_item.id || ':' || v_member.user_id,
          null,
          null,
          v_item.sandbox_id
        );
      end loop;

      v_count_req_expired := v_count_req_expired + 1;
    exception when others then
      insert into private.worker_errors (item_type, item_id, error_code, error_message)
      values ('expire_early_open', v_item.id, SQLSTATE, SQLERRM);
      v_count_errors := v_count_errors + 1;
    end;
  end loop;

  -- -----------------------------------------------------------------------------------------------------------------
  -- Step e. Open: SEALED capsules past opens_at (Req 3.14, 7.18, 19.11, 19.12)
  -- -----------------------------------------------------------------------------------------------------------------
  for v_item in
    select c.id, c.kind, c.owner_id, c.title, c.opens_at, c.visibility, c.sandbox_id
    from public.capsules c
    where c.status = 'SEALED'
      and c.demo_scope in ('none', 'sandbox')
      and c.opens_at <= app.clock_for(c.sandbox_id)
    order by c.opens_at asc
    limit v_limit
    for update skip locked
  loop
    begin
      v_now := app.clock_for(v_item.sandbox_id);

      update public.capsules
      set
        status = 'OPENED'::app.capsule_status,
        opened_at = v_now,
        public_release_checked_at = (case when v_item.visibility = 'PUBLIC_ON_OPENING' then v_now else null end)
      where id = v_item.id and status = 'SEALED';

      perform app.audit(
        'capsule.open',
        'capsules',
        v_item.id,
        jsonb_build_object('opened_at', v_now),
        null,
        v_item.sandbox_id
      );

      if v_item.kind = 'personal' then
        perform app.notify(
          v_item.owner_id,
          'capsule_opened'::app.notification_type,
          jsonb_build_object(
            'capsule_id', v_item.id,
            'capsule_title', v_item.title,
            'opened_at', v_now
          ),
          'capsule_opened:' || v_item.id || ':' || v_item.owner_id,
          null,
          null,
          v_item.sandbox_id
        );
      else
        for v_member in
          select user_id from public.capsule_roster_snapshots where capsule_id = v_item.id
        loop
          perform app.notify(
            v_member.user_id,
            'capsule_opened'::app.notification_type,
            jsonb_build_object(
              'capsule_id', v_item.id,
              'capsule_title', v_item.title,
              'opened_at', v_now
            ),
            'capsule_opened:' || v_item.id || ':' || v_member.user_id,
            null,
            null,
            v_item.sandbox_id
          );
        end loop;
      end if;

      v_count_opened := v_count_opened + 1;
    exception when others then
      insert into private.worker_errors (item_type, item_id, error_code, error_message)
      values ('open_capsule', v_item.id, SQLSTATE, SQLERRM);
      v_count_errors := v_count_errors + 1;
    end;
  end loop;

  return jsonb_build_object(
    'sealed', v_count_sealed,
    'cancelled', v_count_cancelled,
    'invitations_expired', v_count_inv_expired,
    'requests_expired', v_count_req_expired,
    'opened', v_count_opened,
    'errors', v_count_errors
  );
end $$;

revoke all on function private.process_due_transitions(int) from public, anon, authenticated;
grant execute on function private.process_due_transitions(int) to service_role;
comment on function private.process_due_transitions(int) is 'Due_Worker transition processor: seals, cancels, expires invitations/requests, and opens capsules. Internal worker only; granted only to service_role.';
