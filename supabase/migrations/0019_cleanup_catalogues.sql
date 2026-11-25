-- Purpose: Cleanup functions, catalogues and keepalive (Task 17.2)
-- Requirements: 4.24, 20.26, 20.34, 21.1, 21.6, 23.47, 23.48, 27.38
-- Remediation 2026-11-22 (KH-2..KH-4): private.process_due_sandboxes deletes sandboxes that are expired OR retired (demo_sandboxes.retired_at, 0002), the only code path that deletes sandbox rows;
-- it queues the owner only when the owner has no active (unexpired, unretired) sandbox, and private.list_expired_anonymous_users never returns an owner with an active sandbox.
-- Rollback: drop function if exists app.keepalive; drop function if exists private.record_anonymous_user_deleted; drop function if exists private.list_orphan_media_objects; drop function if exists private.list_stale_staging_objects; drop function if exists private.process_due_sandboxes; drop function if exists private.list_expired_anonymous_users; drop function if exists private.anonymous_user_has_foreign_data; drop table if exists private.user_reference_columns; drop table if exists private.sandbox_cleanup_queue;

-- Table: private.sandbox_cleanup_queue (Req 20.26, 20.34, design line 1149)
-- Records owner_ids of deleted sandboxes so anonymous user cleanup can find them after sandbox cascade
create table if not exists private.sandbox_cleanup_queue (
  owner_id uuid primary key,
  deleted_at timestamptz not null default clock_timestamp()
);

alter table private.sandbox_cleanup_queue enable row level security;
revoke all on table private.sandbox_cleanup_queue from public, anon, authenticated;
grant select, insert, delete on table private.sandbox_cleanup_queue to service_role;

-- Table: private.user_reference_columns (Req 20.34, design line 528)
-- Catalogue of all public table columns referencing profiles(id) or auth.users(id)
create table if not exists private.user_reference_columns (
  table_schema text not null default 'public',
  table_name text not null,
  column_name text not null,
  primary key (table_schema, table_name, column_name)
);

alter table private.user_reference_columns enable row level security;
revoke all on table private.user_reference_columns from public, anon, authenticated;
grant select on table private.user_reference_columns to service_role;

-- Populate canonical user reference columns
insert into private.user_reference_columns (table_schema, table_name, column_name) values
  ('public', 'capsules', 'owner_id'),
  ('public', 'capsule_contract_versions', 'proposed_by'),
  ('public', 'capsule_members', 'user_id'),
  ('public', 'capsule_contributions', 'author_id'),
  ('public', 'contribution_reflections', 'author_id'),
  ('public', 'invitations', 'inviter_id'),
  ('public', 'invitations', 'invitee_id'),
  ('public', 'contract_acceptances', 'user_id'),
  ('public', 'capsule_roster_snapshots', 'user_id'),
  ('public', 'early_open_requests', 'requested_by'),
  ('public', 'early_open_votes', 'voter_id'),
  ('public', 'notifications', 'recipient_id')
on conflict do nothing;

-- Function: private.anonymous_user_has_foreign_data (Req 20.34, design line 528)
-- Checks whether a user holds any rows in non-sandbox context (demo_scope <> 'sandbox' or sandbox_id is null)
create or replace function private.anonymous_user_has_foreign_data(p_uid uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_col record;
  v_has_foreign boolean := false;
  v_sql text;
begin
  if p_uid is null then
    return false;
  end if;

  for v_col in
    select table_schema, table_name, column_name
    from private.user_reference_columns
  loop
    v_sql := format(
      'select exists (select 1 from %I.%I where %I = $1 and (demo_scope <> ''sandbox'' or sandbox_id is null))',
      v_col.table_schema,
      v_col.table_name,
      v_col.column_name
    );

    execute v_sql using p_uid into v_has_foreign;
    if v_has_foreign then
      return true;
    end if;
  end loop;

  return false;
end $$;

revoke all on function private.anonymous_user_has_foreign_data(uuid) from public, anon, authenticated;
grant execute on function private.anonymous_user_has_foreign_data(uuid) to service_role;
comment on function private.anonymous_user_has_foreign_data(uuid) is 'Checks if an anonymous user holds data outside a sandbox. Internal worker only.';

-- Function: private.list_expired_anonymous_users (Req 20.34, design line 528)
-- Returns candidate user IDs for GoTrue Auth deletion
create or replace function private.list_expired_anonymous_users(p_limit int default 50)
returns table (user_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  return query
  select distinct u.id as user_id
  from auth.users u
  join public.profiles p on p.id = u.id
  left join private.sandbox_cleanup_queue q on q.owner_id = u.id
  where u.is_anonymous is true
    -- Remediation 2026-11-22 (KH-3/KH-4): a user who still owns an ACTIVE sandbox (unexpired and unretired, e.g. after a reset or a restart) keeps the identity,
    -- even if an old retired row or a stale queue entry exists.
    and not exists (
      select 1 from public.demo_sandboxes a
      where a.owner_id = u.id and a.retired_at is null and a.expires_at > clock_timestamp()
    )
    and (
      q.owner_id is not null
      or (
        not exists (select 1 from public.demo_sandboxes n where n.owner_id = u.id)
        and u.created_at <= clock_timestamp() - interval '24 hours'
      )
      or exists (
        select 1 from public.demo_sandboxes x
        where x.owner_id = u.id and (x.expires_at <= clock_timestamp() or x.retired_at is not null)
      )
    )
    and not private.anonymous_user_has_foreign_data(u.id)
  limit v_limit;
end $$;

revoke all on function private.list_expired_anonymous_users(int) from public, anon, authenticated;
grant execute on function private.list_expired_anonymous_users(int) to service_role;
comment on function private.list_expired_anonymous_users(int) is 'Lists anonymous user IDs whose sandboxes are expired and who hold no non-sandbox data. Internal worker only.';

-- Function: private.process_due_sandboxes (Req 20.26, design line 1149)
-- Deletes expired sandboxes under transaction-scoped sandbox_purge token and queues owner IDs
create or replace function private.process_due_sandboxes(p_limit int default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_sb record;
  v_deleted int := 0;
begin
  for v_sb in
    select s.id, s.owner_id
    from public.demo_sandboxes s
    -- Same predicate as the sandbox_purge gate in private.enable_exception (0006): expired on the transaction clock, or retired by demo_reset/demo_start.
    where s.expires_at <= now() or s.retired_at is not null
    order by s.expires_at asc
    limit v_limit
    for update skip locked
  loop
    begin
      -- Enable sandbox_purge exception token for this sandbox
      perform private.enable_exception('sandbox_purge', v_sb.id);

      -- Record owner ID into queue for subsequent Auth admin cleanup, unless the owner still has an ACTIVE sandbox (a user who reset or restarted keeps the identity)
      if not exists (
        select 1 from public.demo_sandboxes a
        where a.owner_id = v_sb.owner_id and a.id <> v_sb.id and a.retired_at is null and a.expires_at > now()
      ) then
        insert into private.sandbox_cleanup_queue (owner_id, deleted_at)
        values (v_sb.owner_id, clock_timestamp())
        on conflict (owner_id) do update set deleted_at = excluded.deleted_at;
      end if;

      -- Delete sandbox (cascades to all sandbox rows)
      delete from public.demo_sandboxes where id = v_sb.id;

      -- Disable sandbox_purge token
      perform private.disable_exception('sandbox_purge', v_sb.id);

      v_deleted := v_deleted + 1;
    exception when others then
      -- Guarantee token cleanup on failure (0006 line 97)
      perform private.disable_exception('sandbox_purge', v_sb.id);
      -- If an error occurs, record in worker_errors and continue
      insert into private.worker_errors (item_type, item_id, error_code, error_message)
      values ('delete_sandbox', v_sb.id, SQLSTATE, SQLERRM);
    end;
  end loop;

  return jsonb_build_object('sandboxes_deleted', v_deleted);
end $$;

revoke all on function private.process_due_sandboxes(int) from public, anon, authenticated;
grant execute on function private.process_due_sandboxes(int) to service_role;
comment on function private.process_due_sandboxes(int) is 'Deletes expired sandboxes under the sandbox_purge token and records owner IDs in cleanup queue. Internal worker only.';

-- Function: private.record_anonymous_user_deleted (Req 20.34, design line 1170)
-- Dequeues cleaned up user and logs anonymous deletion audit record
create or replace function private.record_anonymous_user_deleted(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is not null then
    delete from private.sandbox_cleanup_queue where owner_id = p_user_id;
    perform app.audit(
      'user.anonymous_deleted',
      'profiles',
      p_user_id,
      jsonb_build_object('deleted_user_id', p_user_id),
      'system',
      null
    );
  end if;
end $$;

revoke all on function private.record_anonymous_user_deleted(uuid) from public, anon, authenticated;
grant execute on function private.record_anonymous_user_deleted(uuid) to service_role;
comment on function private.record_anonymous_user_deleted(uuid) is 'Dequeues deleted anonymous user and writes audit log entry. Internal worker only.';

-- Function: private.list_stale_staging_objects (Req 4.24, design line 1151)
-- Returns staged objects in capsule-staging older than threshold (default 24 hours)
create or replace function private.list_stale_staging_objects(p_older_than interval default interval '24 hours')
returns table (name text, bucket_id text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select o.name::text, o.bucket_id::text
  from storage.objects o
  where o.bucket_id = 'capsule-staging'
    and o.created_at <= clock_timestamp() - coalesce(p_older_than, interval '24 hours');
end $$;

revoke all on function private.list_stale_staging_objects(interval) from public, anon, authenticated;
grant execute on function private.list_stale_staging_objects(interval) to service_role;
comment on function private.list_stale_staging_objects(interval) is 'Lists storage objects in capsule-staging older than specified threshold. Internal worker only.';

-- Function: private.list_orphan_media_objects (Req 4.24, design line 1151)
-- Returns permanent media objects with no corresponding media_assets row for > 1 hour
create or replace function private.list_orphan_media_objects(p_older_than interval default interval '1 hour')
returns table (name text, bucket_id text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select o.name::text, o.bucket_id::text
  from storage.objects o
  where o.bucket_id = 'capsule-media'
    and o.created_at <= clock_timestamp() - coalesce(p_older_than, interval '1 hour')
    and not exists (
      select 1 from public.media_assets ma
      where ma.storage_path = o.name
    );
end $$;

revoke all on function private.list_orphan_media_objects(interval) from public, anon, authenticated;
grant execute on function private.list_orphan_media_objects(interval) to service_role;
comment on function private.list_orphan_media_objects(interval) is 'Lists orphaned objects in capsule-media with no media_assets reference. Internal worker only.';

-- Function: app.keepalive (Req 21.1)
-- Lightweight read-only query for project keepalive
create or replace function app.keepalive()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return jsonb_build_object(
    'ok', true,
    'server_time', clock_timestamp()
  );
end $$;

revoke all on function app.keepalive() from public, anon, authenticated;
grant execute on function app.keepalive() to service_role;
comment on function app.keepalive() is 'Read-only keepalive endpoint returning current server timestamp. Granted only to service_role.';
