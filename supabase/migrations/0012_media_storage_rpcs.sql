-- Purpose: Storage buckets (capsule-staging, capsule-media, demo-media), staging upload policy on storage.objects, staging upload validator app.staging_upload_allowed, media finalization pre-check private.finalize_precheck, and service-role finalizer private.finalize_media_asset.
-- Requirements: 4.8, 4.9, 4.10, 4.11, 4.16, 4.20, 4.21, 4.22, 4.25, 20.29, 27.27.
-- Rollback: Drop policy staging_insert on storage.objects; drop functions private.finalize_media_asset, private.finalize_precheck, app.staging_upload_allowed; drop table private.media_runtime_config (if empty); bucket cleanup via Storage API.
--
-- OWNER REVIEW REQUIRED (Storage buckets and policy):
--   1. STORAGE DML: One DO block ensures existence of private buckets capsule-staging, capsule-media, and demo-media
--      with 3 MB file size limit and allowed MIME types image/jpeg, image/png, image/webp. Incompatible existing buckets raise P0001.
--   2. STORAGE DDL: One policy on storage.objects (staging_insert, INSERT for authenticated; uses app.staging_upload_allowed).
--      No client SELECT, UPDATE, or DELETE policy on capsule-staging or capsule-media.
--   3. RPCs: private.finalize_precheck and private.finalize_media_asset are service_role ONLY.
--
-- SECURITY-RELEVANT STATEMENTS (read before approving):
--   * Staging upload is gated by app.staging_upload_allowed(name), which enforces: path shape staging/<capsule_id>/<uid>/<uuid>,
--     caller is uid, caller is full user, capsule is demo_scope 'none', caller is capsule owner (personal) or accepted member (group),
--     capsule is FILLING before deadline, MEDIA_UPLOADS_ENABLED is true, and < 20 staged objects per user for that capsule.
--   * finalize_media_asset is SECURITY DEFINER with search_path '', granted ONLY to service_role (revoked from public, anon, authenticated).
--     It re-validates uploader identity, author ownership, capsule membership, FILLING lifecycle, asset limit (< 5), and MIME/size/dimensions.

-- 1. Media runtime configuration (mirrors MEDIA_UPLOADS_ENABLED for SQL; default false, Req 4.25)
create table if not exists private.media_runtime_config (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false
);

insert into private.media_runtime_config (id, enabled)
values (1, false)
on conflict (id) do nothing;

revoke all on table private.media_runtime_config from public, anon, authenticated;
grant select, update on table private.media_runtime_config to service_role;

-- 2. Storage buckets: capsule-staging, capsule-media, demo-media (Req 4.11)
DO $$
DECLARE
  v_rec record;
  v_bucket_id text;
  v_public boolean;
  v_limit bigint;
  v_mimes text[];
BEGIN
  FOR v_bucket_id IN SELECT unnest(ARRAY['capsule-staging', 'capsule-media', 'demo-media']) LOOP
    SELECT b.public, b.file_size_limit, b.allowed_mime_types
      INTO v_public, v_limit, v_mimes
    FROM storage.buckets b
    WHERE b.id = v_bucket_id;

    IF NOT FOUND THEN
      INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      VALUES (v_bucket_id, v_bucket_id, false, 3145728, ARRAY['image/jpeg', 'image/png', 'image/webp']);
    ELSE
      IF v_public IS DISTINCT FROM false THEN
        RAISE EXCEPTION
          'migration 0012_media_storage_rpcs: existing storage bucket % is incompatible: public is %, expected false',
          v_bucket_id, coalesce(v_public::text, 'null')
          USING ERRCODE = 'P0001';
      END IF;
      IF v_limit IS DISTINCT FROM 3145728 THEN
        RAISE EXCEPTION
          'migration 0012_media_storage_rpcs: existing storage bucket % is incompatible: file_size_limit is %, expected 3145728',
          v_bucket_id, coalesce(v_limit::text, 'null')
          USING ERRCODE = 'P0001';
      END IF;
      IF v_mimes IS NULL
         OR NOT (v_mimes @> ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
                 AND v_mimes <@ ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]) THEN
        RAISE EXCEPTION
          'migration 0012_media_storage_rpcs: existing storage bucket % is incompatible: allowed_mime_types is %, expected {image/jpeg,image/png,image/webp}',
          v_bucket_id, coalesce(v_mimes::text, 'null')
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END LOOP;
END
$$;

-- 3. Staging upload validator (Req 4.20, 20.29, design section 5)
create or replace function app.staging_upload_allowed(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_parts text[];
  v_capsule_id uuid;
  v_uploader_id uuid;
  v_cap public.capsules;
  v_staged_count int;
  v_uploads_enabled boolean;
  v_now timestamptz;
begin
  if p_name is null then
    return false;
  end if;

  v_parts := string_to_array(p_name, '/');
  if cardinality(v_parts) <> 4 then
    return false;
  end if;

  if v_parts[1] <> 'staging' then
    return false;
  end if;

  if v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_parts[3] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_parts[4] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;

  v_capsule_id := v_parts[2]::uuid;
  v_uploader_id := v_parts[3]::uuid;

  if v_uploader_id is distinct from (select auth.uid()) then
    return false;
  end if;

  if not app.is_full_user() then
    return false;
  end if;

  select coalesce(
    (select enabled from private.media_runtime_config where id = 1),
    nullif(current_setting('app.media_uploads_enabled', true), '')::boolean,
    false
  ) into v_uploads_enabled;

  if not v_uploads_enabled then
    return false;
  end if;

  select * into v_cap from public.capsules where id = v_capsule_id;
  if not found then
    return false;
  end if;

  if v_cap.demo_scope <> 'none' then
    return false;
  end if;

  if v_cap.kind = 'personal' then
    if v_cap.owner_id is distinct from auth.uid() then
      return false;
    end if;
  else
    if not exists (
      select 1 from public.capsule_members m
      where m.capsule_id = v_cap.id
        and m.user_id = auth.uid()          -- a capsule_members row IS accepted membership (no member_id or status column)
    ) then
      return false;
    end if;
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  if (app.capsule_state(v_cap)).status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    return false;
  end if;

  select count(*) into v_staged_count
  from storage.objects
  where bucket_id = 'capsule-staging'
    and name like ('staging/' || v_capsule_id::text || '/' || v_uploader_id::text || '/%');

  if v_staged_count >= 20 then
    return false;
  end if;

  return true;
end $$;

revoke all on function app.staging_upload_allowed(text) from public, anon, authenticated;
grant execute on function app.staging_upload_allowed(text) to authenticated;
comment on function app.staging_upload_allowed(text) is 'Validates staging uploads for capsule media. STABLE SECURITY DEFINER; EXECUTE for authenticated.';

-- 4. Storage policy: capsule-staging INSERT only (Req 4.20)
create policy staging_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'capsule-staging'
    and app.staging_upload_allowed(name)
  );

-- 5. RPC: finalize_precheck (Req 4.21, service role only)
create or replace function private.finalize_precheck(
  p_uploader uuid,
  p_contribution_id uuid,
  p_staging_path text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capsule_id uuid;
  v_path_uploader uuid;
  v_contrib public.capsule_contributions;
  v_cap public.capsules;
  v_now timestamptz;
  v_asset_count int;
  v_uploads_enabled boolean;
begin
  if p_staging_path is null or p_staging_path !~ '^staging/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'staging_path', 'reason', 'invalid_path_format'));
  end if;

  v_capsule_id := split_part(p_staging_path, '/', 2)::uuid;
  v_path_uploader := split_part(p_staging_path, '/', 3)::uuid;

  if v_path_uploader is distinct from p_uploader then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('reason', 'path_uploader_mismatch'));
  end if;

  select * into v_contrib from public.capsule_contributions where id = p_contribution_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('contribution_id', p_contribution_id));
  end if;

  if v_contrib.capsule_id is distinct from v_capsule_id then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('reason', 'contribution_capsule_mismatch'));
  end if;

  if v_contrib.author_id is distinct from p_uploader then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('reason', 'not_author'));
  end if;

  v_cap := app.materialize_capsule(v_capsule_id);

  if v_cap.demo_scope <> 'none' then
    perform app.fail('TT_DEMO_UPLOADS_DISABLED', jsonb_build_object('capsule_id', v_capsule_id));
  end if;

  if v_cap.kind = 'personal' then
    if v_cap.owner_id is distinct from p_uploader then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', v_capsule_id));
    end if;
  else
    if not exists (
      select 1 from public.capsule_members m
      where m.capsule_id = v_cap.id
        and m.user_id = p_uploader          -- a capsule_members row IS accepted membership (no member_id or status column)
    ) then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', v_capsule_id));
    end if;
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  if (app.capsule_state(v_cap)).status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  select count(*) into v_asset_count
  from public.media_assets
  where contribution_id = p_contribution_id;

  if v_asset_count >= 5 then
    perform app.fail('TT_MEDIA_LIMIT', jsonb_build_object('max', 5, 'contribution_id', p_contribution_id));
  end if;

  select coalesce(
    (select enabled from private.media_runtime_config where id = 1),
    nullif(current_setting('app.media_uploads_enabled', true), '')::boolean,
    false
  ) into v_uploads_enabled;

  if not v_uploads_enabled then
    perform app.fail('TT_MEDIA_UNAVAILABLE', jsonb_build_object('reason', 'uploads_disabled'));
  end if;

  return jsonb_build_object('ok', true, 'capsule_id', v_capsule_id);
end $$;

revoke all on function private.finalize_precheck(uuid, uuid, text) from public, anon, authenticated;
grant execute on function private.finalize_precheck(uuid, uuid, text) to service_role;
comment on function private.finalize_precheck(uuid, uuid, text) is 'Pre-checks media finalization before download/decode. Service role only.';

-- 6. RPC: finalize_media_asset (Req 4.16, 4.21, 4.22, service role only)
create or replace function private.finalize_media_asset(
  p_uploader uuid,
  p_contribution_id uuid,
  p_staging_path text,
  p_final_path text,
  p_mime text,
  p_size int,
  p_width int,
  p_height int,
  p_checksum text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capsule_id uuid;
  v_path_uploader uuid;
  v_final_capsule_id uuid;
  v_final_contrib_id uuid;
  v_contrib public.capsule_contributions;
  v_cap public.capsules;
  v_cap_row public.capsules;
  v_now timestamptz;
  v_asset_count int;
  v_asset_id uuid;
  v_uploads_enabled boolean;
begin
  -- 1. Parameter validations
  if p_mime not in ('image/jpeg', 'image/png', 'image/webp') then
    perform app.fail('TT_MEDIA_TYPE', jsonb_build_object('mime', p_mime));
  end if;

  if p_size is null or p_size < 1 or p_size > 3145728 then
    perform app.fail('TT_MEDIA_TOO_LARGE', jsonb_build_object('size_bytes', p_size, 'max', 3145728));
  end if;

  if p_width is null or p_width < 1 or p_width > 2048
     or p_height is null or p_height < 1 or p_height > 2048
     or (p_width * p_height) > 4194304 then
    perform app.fail('TT_MEDIA_DIMENSIONS', jsonb_build_object('width', p_width, 'height', p_height));
  end if;

  if p_checksum is null or p_checksum !~ '^[0-9a-f]{64}$' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'checksum', 'reason', 'invalid_sha256'));
  end if;

  -- 2. Staging path validation: staging/<capsule_id>/<uploader>/<uuid>
  if p_staging_path is null or p_staging_path !~ '^staging/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'staging_path', 'reason', 'invalid_staging_path'));
  end if;

  v_capsule_id := split_part(p_staging_path, '/', 2)::uuid;
  v_path_uploader := split_part(p_staging_path, '/', 3)::uuid;

  if v_path_uploader is distinct from p_uploader then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('reason', 'staging_uploader_mismatch'));
  end if;

  -- 3. Final path validation: capsule/<capsule_id>/<contribution_id>/<uuid>.<ext>
  if p_final_path is null or p_final_path !~ '^capsule/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'final_path', 'reason', 'invalid_final_path'));
  end if;

  v_final_capsule_id := split_part(p_final_path, '/', 2)::uuid;
  v_final_contrib_id := split_part(p_final_path, '/', 3)::uuid;

  if v_final_capsule_id is distinct from v_capsule_id then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'final_path', 'reason', 'final_capsule_mismatch'));
  end if;

  if v_final_contrib_id is distinct from p_contribution_id then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'final_path', 'reason', 'final_contribution_mismatch'));
  end if;

  -- 4. Transactional re-checks with row locks
  select * into v_contrib
  from public.capsule_contributions
  where id = p_contribution_id
  for update;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('contribution_id', p_contribution_id));
  end if;

  if v_contrib.capsule_id is distinct from v_capsule_id then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('reason', 'contribution_capsule_mismatch'));
  end if;

  if v_contrib.author_id is distinct from p_uploader then
    perform app.fail('TT_NOT_AUTHOR', jsonb_build_object('reason', 'not_author'));
  end if;

  select * into v_cap_row
  from public.capsules
  where id = v_contrib.capsule_id
  for update;

  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('capsule_id', v_contrib.capsule_id));
  end if;

  if v_cap_row.demo_scope <> 'none' then
    perform app.fail('TT_DEMO_UPLOADS_DISABLED', jsonb_build_object('capsule_id', v_cap_row.id));
  end if;

  v_cap := app.materialize_capsule(v_contrib.capsule_id);

  if v_cap.kind = 'personal' then
    if v_cap.owner_id is distinct from p_uploader then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', v_cap.id));
    end if;
  else
    if not exists (
      select 1 from public.capsule_members m
      where m.capsule_id = v_cap.id
        and m.user_id = p_uploader          -- a capsule_members row IS accepted membership (no member_id or status column)
    ) then
      perform app.fail('TT_NOT_MEMBER', jsonb_build_object('capsule_id', v_cap.id));
    end if;
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);
  if (app.capsule_state(v_cap)).status <> 'FILLING' or v_now >= v_cap.sealing_deadline then
    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('status', v_cap.status));
  end if;

  select coalesce(
    (select enabled from private.media_runtime_config where id = 1),
    nullif(current_setting('app.media_uploads_enabled', true), '')::boolean,
    false
  ) into v_uploads_enabled;

  if not v_uploads_enabled then
    perform app.fail('TT_MEDIA_UNAVAILABLE', jsonb_build_object('reason', 'uploads_disabled'));
  end if;

  select count(*) into v_asset_count
  from public.media_assets
  where contribution_id = p_contribution_id;

  if v_asset_count >= 5 then
    perform app.fail('TT_MEDIA_LIMIT', jsonb_build_object('max', 5, 'contribution_id', p_contribution_id));
  end if;

  -- 5. Insert media asset
  insert into public.media_assets (
    contribution_id,
    bucket,
    storage_path,
    mime_type,
    size_bytes,
    width_px,
    height_px,
    checksum_sha256,
    created_at,
    demo_scope,
    sandbox_id
  ) values (
    p_contribution_id,
    'capsule-media',
    p_final_path,
    p_mime,
    p_size,
    p_width,
    p_height,
    p_checksum,
    v_now,
    'none',
    null
  ) returning id into v_asset_id;

  perform app.audit(
    'media.finalize',
    'media_assets',
    v_asset_id,
    jsonb_build_object('contribution_id', p_contribution_id, 'size_bytes', p_size, 'mime_type', p_mime),
    null,
    null
  );

  return jsonb_build_object('ok', true, 'asset_id', v_asset_id);
end $$;

revoke all on function private.finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text) from public, anon, authenticated;
grant execute on function private.finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text) to service_role;
comment on function private.finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text) is 'Atomically verifies and finalizes a media asset into media_assets table. Service role only.';
