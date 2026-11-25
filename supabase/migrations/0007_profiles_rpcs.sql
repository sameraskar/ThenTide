-- Purpose: Profile creation and profile RPCs: trigger app.on_auth_user_created on auth.users (handle generation, skips anonymous users), public.update_profile (whole-edit validation with per-field errors), public.acknowledge_event_room_notice, view public.public_profiles (public Profile fields for everybody), the public avatars Storage bucket (3 MB, jpeg/png/webp) and its owner-only INSERT policy on storage.objects, as specified in design.md ("Profiles and auth" RPC table, "Backend function conventions", Storage layout table, RLS matrix row profiles).
-- Requirements: 2.8, 2.9, 2.10, 2.11, 2.15, 2.16, 27.10, 27.12 (also 27.15 through acknowledge_event_room_notice).
-- Rollback: additive only. Drop the storage policy, delete the avatars bucket only if it is empty and only if this migration created it (the DO block records nothing about that; use the Storage API, never SQL delete on storage.objects), revoke the grants, drop the view, the two RPCs, the trigger on auth.users and its function (commented script at the end of this file). Existing profiles rows created by the trigger are kept (they belong to 0002).
--
-- OWNER REVIEW REQUIRED (three operations outside schema public; the local guard flags them as DESTRUCTIVE or REVIEW findings; none of them removes or changes data):
--   1. AUTH SCHEMA DDL: "create trigger on_auth_user_created after insert on auth.users ..." attaches a trigger to the Supabase-managed table auth.users.
--      The design requires it (trigger app.on_auth_user_created, "Profiles and auth"). It only reacts to INSERTs of new Auth users; it changes no auth column,
--      constraint or existing row. If the trigger function raises, the sign-up fails (no auth user is created), so the function retries on handle collisions
--      and raises only after 60 attempts. Creating a trigger on auth.users requires owning the table; on hosted Supabase the migration role postgres can.
--      If that fails ("must be owner of relation users") the whole migration rolls back and nothing is applied.
--   2. STORAGE DML: one DO block inserts the public bucket avatars (id avatars, file_size_limit 3145728, allowed_mime_types image/jpeg, image/png, image/webp) only if
--      no bucket with that id exists. The design requires the bucket (Storage layout table: avatars, public, 3 MB, same MIME list). If a bucket avatars already exists,
--      the block compares public (must be true), file_size_limit (must be 3145728) and allowed_mime_types (must be exactly that set, order-insensitive; null is
--      incompatible) and RAISES P0001 ('migration 0007_profiles_rpcs: existing storage bucket avatars is incompatible: <property> is <actual>, expected <expected>')
--      on any difference, which rolls the whole migration back. An existing bucket is never updated and never silently accepted. Nothing else is inserted, updated or
--      deleted in storage.*.
--   3. STORAGE DDL: one policy on storage.objects (avatars_insert_own, INSERT for authenticated; plain CREATE POLICY, so an existing policy of that name makes the
--      migration fail). No SELECT, UPDATE or DELETE policy on avatars.
--
-- SECURITY-RELEVANT STATEMENTS (read before approving):
--   * No table privilege is granted or revoked on public.profiles here. 0005 grants authenticated column-level SELECT on profiles and no write privilege;
--     this migration does not rely on any anon or authenticated table grant on profiles. All profile writes go through the two SECURITY DEFINER RPCs below
--     (and the Auth trigger), which run as postgres and bypass RLS as the table owner.
--   * EXECUTE on public.update_profile(text, text, text, text, text) and public.acknowledge_event_room_notice(): authenticated ONLY. Both are revoked first
--     from public, anon and authenticated (0001 default privileges already withhold PUBLIC EXECUTE). Both start with app.require_full_user() (anonymous
--     sessions get TT_SIGN_IN_REQUIRED, signed-in callers without a kind = 'user' profile get TT_FORBIDDEN) and act only on the row whose auth_user_id = auth.uid().
--     No parameter names a user, profile id, role or status: the caller cannot edit another profile (Req 27.12, 2.15, 2.16).
--   * app.on_auth_user_created is SECURITY DEFINER with search_path '' and has NO EXECUTE grant for any API role (trigger functions need none to fire).
--   * View public.public_profiles is owned by postgres and is NOT security_invoker (security_invoker is left off on purpose, so it needs no SELECT privilege
--     of anon or authenticated on public.profiles). It is created WITH (security_barrier = true) so that a caller-supplied function in a filter cannot see rows
--     before the view predicate runs. It exposes only id, handle, display_name, bio, avatar_path, created_at and demo_scope, and only these rows:
--     demo_scope 'none' with kind 'user', demo_scope 'showcase' with kind 'demo_persona', and demo_scope 'sandbox' rows only while app.owns_active_sandbox(sandbox_id)
--     is true for the caller. Template rows are never shown. SELECT on the view is granted to anon and authenticated (revoked from public first).
--     Supabase's advisor will report this as a "security definer view" (lint 0010); that is the intended design here, see deviation 3.
--   * Storage: bucket avatars is PUBLIC (a public bucket serves object URLs without any policy, so there is no SELECT policy and the bucket cannot be listed through
--     the Storage API by clients). The only client policy is INSERT for authenticated with check: bucket avatars, app.is_full_user(), and an object name of the form
--     <auth.uid()>/<uuid>.<jpg|jpeg|png|webp>. There is no UPDATE and no DELETE policy, so a client can neither overwrite nor remove an object.
--
-- Review notes:
--  * Depends on 0001 (applied: app.fail, enums), 0002 (public.profiles and its unique index profiles_handle_lower), 0004 (app.is_full_user, app.require_full_user,
--    USAGE on schema app for authenticated) and 0005 (app.owns_active_sandbox). 0006 (frozen-demo trigger on profiles) is not required: the trigger tt10_profiles_frozen_demo
--    lets demo_scope 'none' rows through, and this migration writes only such rows. Also needs the Supabase-managed objects auth.users (column is_anonymous),
--    storage.buckets and storage.objects; a precondition block checks that they exist. No extension is added or used; pg_net, pg_cron and pgtap are not used.
--  * Execution role: must run as postgres (precondition block).
--  * Design deviation 1 (update_profile semantics): the design lists the five parameters but not what a missing value means. All five default to null and null means
--    "keep the stored value"; for p_avatar_path the empty string '' removes the avatar. The whole edit is validated together and any failure rejects it (Req 2.11).
--    p_display_name is trimmed (btrim) before the 1 to 50 length check and stored trimmed, so a name of spaces is rejected. The handle is not normalized: it must
--    already match ^[a-z0-9_]{3,30}$ (the client lowercases), uniqueness is case-insensitive (profiles_handle_lower).
--  * Design deviation 2 (error detail): TT_VALIDATION detail is {"fields": {...}} with keys handle ('format' | 'taken'), displayName ('length'), bio ('length'),
--    avatarPath ('path' | 'missing' | 'size' | 'type'), theme ('invalid'). The design shows handle and displayName and "..."; avatarPath and theme are the remaining
--    fields. A race on the handle (unique violation at UPDATE) is reported as handle 'taken' as well.
--  * Design deviation 3 (view): the design says "public columns via view public_profiles" without defining it. The column list and row rules above are this
--    migration's reading of Req 27.10 (handle, display name, avatar, bio public for every actor) plus demo labelling (demo_scope, Req 20.5). id is included because
--    public author links (Public_Output rows, Event_Records) need a stable profile reference; for kind 'user' it equals the Auth user id, which 0005 already exposes
--    to authenticated through capsule_contributions.author_id for Public_Output rows.
--  * Design deviation 4 (avatar rules): the design says the avatar path must be under <uid>/, the object must exist in bucket avatars, size <= 3 MB and MIME in the list,
--    read from storage.objects.metadata (keys size and mimetype). The function additionally requires the name <uid>/<uuid>.<jpg|jpeg|png|webp>, matching the storage policy.
--    An unchanged avatar_path is not re-checked. A replaced avatar leaves the old object in the bucket: removal needs the Storage API with the service role (a later
--    cleanup task); no client delete policy exists.
--  * Design deviation 5 (public bucket and listing): the design table says SELECT "public". That is the public flag of the bucket; no SELECT policy is created, which
--    also prevents listing all avatars. Remove the flag later if avatars should become signed-URL only.
--  * Known gap (not in this task): the trigger fires on INSERT of auth.users only and skips anonymous users. An anonymous identity that is later converted to an email
--    account (updateUser) is not an INSERT, so it gets no profile from this trigger. The design gives such an identity a demo_operator profile through demo_start only.
--  * No audit row is written: the design lists no side effects for update_profile and acknowledge_event_room_notice.
--  * No profile data is validated for content (blocklist) here; the design requires none for profiles.

-- Precondition: fail fast, before any change, unless the migration runs as postgres.
DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'migration 0007_profiles_rpcs must run as postgres, but current_user is %',
      current_user
      USING ERRCODE = 'P0001';
  END IF;
END
$$;

-- Precondition: the objects this migration references must exist (0002, 0004, 0005 and the Supabase-managed auth and storage tables).
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NULL
     OR to_regprocedure('app.require_full_user()') IS NULL
     OR to_regprocedure('app.is_full_user()') IS NULL
     OR to_regprocedure('app.owns_active_sandbox(uuid)') IS NULL
     OR to_regprocedure('app.fail(text, jsonb)') IS NULL
     OR to_regclass('auth.users') IS NULL
     OR to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION
      'migration 0007_profiles_rpcs needs 0002, 0004, 0005 applied and the auth and storage schemas present'
      USING ERRCODE = 'P0001';
  END IF;
END
$$;

-- 1. Profile creation on sign-up (Req 2.8) -----------------------------------------------------------------------------------------------------

-- app.on_auth_user_created(): AFTER INSERT on auth.users. Skips anonymous users. Otherwise creates the profile (id = auth user id, kind 'user', theme 'system',
-- display name = handle) with a unique handle: the email local part lowercased, characters outside [a-z0-9_] replaced by '_', cut to 24, padded with '_' to 3.
-- First try the plain handle, then base + '_' + 4 random digits; after 30 failed tries a longer random suffix (8 hex characters, still <= 30 characters).
-- A unique violation on the handle index is caught per attempt (this also covers two sign-ups racing for the same handle); any other error is re-raised.
create function app.on_auth_user_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_handle text;
  v_attempt int := 0;
  v_constraint text;
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;

  v_base := regexp_replace(lower(split_part(coalesce(new.email, ''), '@', 1)), '[^a-z0-9_]', '_', 'g');
  v_base := left(v_base, 24);
  if v_base = '' then
    v_base := 'user';
  end if;
  v_base := rpad(v_base, 3, '_');

  loop
    v_attempt := v_attempt + 1;
    v_handle := case
      when v_attempt = 1 then v_base
      when v_attempt <= 31 then v_base || '_' || lpad(floor(random() * 10000)::int::text, 4, '0')
      else left(v_base, 21) || '_' || substr(md5(random()::text || clock_timestamp()::text), 1, 8)
    end;

    begin
      insert into public.profiles (id, auth_user_id, kind, handle, display_name, theme_preference)
      values (new.id, new.id, 'user'::app.profile_kind, v_handle, v_handle, 'system'::app.theme_preference);
      return new;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint is distinct from 'profiles_handle_lower' then
        raise;
      end if;
      if v_attempt >= 60 then
        perform app.fail('TT_INTERNAL', jsonb_build_object('reason', 'handle_generation_exhausted'));
      end if;
    end;
  end loop;
end
$$;
revoke all on function app.on_auth_user_created() from public, anon, authenticated;
comment on function app.on_auth_user_created() is 'Trigger function (AFTER INSERT on auth.users): creates the kind user profile with a generated unique handle; skips anonymous users. No API role has EXECUTE.';

-- OWNER REVIEW: DDL on the auth schema (see header, point 1).
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app.on_auth_user_created();

-- 2. update_profile (Req 2.9, 2.10, 2.11, 2.15, 2.16, 27.12) ----------------------------------------------------------------------------------

-- public.update_profile(p_handle, p_display_name, p_bio, p_avatar_path, p_theme): edits the caller's own profile. Null keeps a value; '' for p_avatar_path removes
-- the avatar (deviation 1). Every field is validated first; any failure raises TT_VALIDATION with {"fields": {...}} and stores nothing (deviation 2).
create function public.update_profile(
  p_handle text default null,
  p_display_name text default null,
  p_bio text default null,
  p_avatar_path text default null,
  p_theme text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cur public.profiles%rowtype;
  v_row public.profiles%rowtype;
  v_fields jsonb := '{}'::jsonb;
  v_handle text;
  v_name text;
  v_bio text;
  v_avatar text;
  v_theme app.theme_preference;
  v_meta jsonb;
  v_size bigint;
  v_mime text;
begin
  perform app.require_full_user();

  select p.* into v_cur
  from public.profiles p
  where p.auth_user_id = v_uid
    and p.kind = 'user'::app.profile_kind
    and p.demo_scope = 'none'::app.demo_scope
  for update;
  if not found then
    perform app.fail('TT_FORBIDDEN', '{}'::jsonb);
  end if;

  v_handle := v_cur.handle;
  v_name := v_cur.display_name;
  v_bio := v_cur.bio;
  v_avatar := v_cur.avatar_path;
  v_theme := v_cur.theme_preference;

  -- handle (Req 2.8, 2.9)
  if p_handle is not null then
    if p_handle !~ '^[a-z0-9_]{3,30}$' then
      v_fields := v_fields || jsonb_build_object('handle', 'format');
    elsif exists (
      select 1 from public.profiles o
      where lower(o.handle) = lower(p_handle) and o.id <> v_cur.id
    ) then
      v_fields := v_fields || jsonb_build_object('handle', 'taken');
    else
      v_handle := p_handle;
    end if;
  end if;

  -- display name (Req 2.10)
  if p_display_name is not null then
    if char_length(btrim(p_display_name)) between 1 and 50 then
      v_name := btrim(p_display_name);
    else
      v_fields := v_fields || jsonb_build_object('displayName', 'length');
    end if;
  end if;

  -- bio (Req 2.10)
  if p_bio is not null then
    if char_length(p_bio) <= 280 then
      v_bio := p_bio;
    else
      v_fields := v_fields || jsonb_build_object('bio', 'length');
    end if;
  end if;

  -- theme preference (Req 2.10)
  if p_theme is not null then
    if p_theme in ('system', 'light', 'dark') then
      v_theme := p_theme::app.theme_preference;
    else
      v_fields := v_fields || jsonb_build_object('theme', 'invalid');
    end if;
  end if;

  -- avatar (Req 2.10): '' removes; an unchanged path is not re-checked; otherwise <uid>/<uuid>.<ext>, existing object in bucket avatars, <= 3 MB, allowed MIME
  if p_avatar_path is not null then
    if p_avatar_path = '' then
      v_avatar := null;
    elsif p_avatar_path is not distinct from v_cur.avatar_path then
      v_avatar := p_avatar_path;
    elsif split_part(p_avatar_path, '/', 1) <> v_uid::text
       or p_avatar_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$' then
      v_fields := v_fields || jsonb_build_object('avatarPath', 'path');
    else
      select o.metadata into v_meta
      from storage.objects o
      where o.bucket_id = 'avatars' and o.name = p_avatar_path;
      if not found then
        v_fields := v_fields || jsonb_build_object('avatarPath', 'missing');
      else
        v_size := case when (v_meta ->> 'size') ~ '^[0-9]{1,12}$' then (v_meta ->> 'size')::bigint else null end;
        v_mime := lower(coalesce(v_meta ->> 'mimetype', ''));
        if v_size is null or v_size < 1 or v_size > 3145728 then
          v_fields := v_fields || jsonb_build_object('avatarPath', 'size');
        elsif v_mime not in ('image/jpeg', 'image/png', 'image/webp') then
          v_fields := v_fields || jsonb_build_object('avatarPath', 'type');
        else
          v_avatar := p_avatar_path;
        end if;
      end if;
    end if;
  end if;

  if v_fields <> '{}'::jsonb then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', v_fields));
  end if;

  begin
    update public.profiles p
    set handle = v_handle,
        display_name = v_name,
        bio = v_bio,
        avatar_path = v_avatar,
        theme_preference = v_theme,
        updated_at = now()
    where p.id = v_cur.id
    returning p.* into v_row;
  exception when unique_violation then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('handle', 'taken')));
  end;

  return jsonb_build_object(
    'ok', true,
    'profile', jsonb_build_object(
      'id', v_row.id,
      'handle', v_row.handle,
      'display_name', v_row.display_name,
      'bio', v_row.bio,
      'avatar_path', v_row.avatar_path,
      'theme_preference', v_row.theme_preference,
      'updated_at', v_row.updated_at
    )
  );
end
$$;
revoke all on function public.update_profile(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.update_profile(text, text, text, text, text) to authenticated;
comment on function public.update_profile(text, text, text, text, text) is 'Edits the caller own profile (handle, display name, bio, avatar path, theme). Whole-edit validation, TT_VALIDATION with per-field detail. Null keeps a value; empty avatar path removes the avatar. EXECUTE for authenticated only.';

-- 3. acknowledge_event_room_notice (Req 27.15) --------------------------------------------------------------------------------------------------

-- public.acknowledge_event_room_notice(): sets profiles.event_room_notice_ack_at to now() the first time; later calls change nothing and return the stored time.
create function public.acknowledge_event_room_notice()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ack timestamptz;
begin
  perform app.require_full_user();

  update public.profiles p
  set event_room_notice_ack_at = now(),
      updated_at = now()
  where p.auth_user_id = v_uid
    and p.kind = 'user'::app.profile_kind
    and p.demo_scope = 'none'::app.demo_scope
    and p.event_room_notice_ack_at is null
  returning p.event_room_notice_ack_at into v_ack;

  if not found then
    select p.event_room_notice_ack_at into v_ack
    from public.profiles p
    where p.auth_user_id = v_uid
      and p.kind = 'user'::app.profile_kind
      and p.demo_scope = 'none'::app.demo_scope;
    if not found then
      perform app.fail('TT_FORBIDDEN', '{}'::jsonb);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'event_room_notice_ack_at', v_ack);
end
$$;
revoke all on function public.acknowledge_event_room_notice() from public, anon, authenticated;
grant execute on function public.acknowledge_event_room_notice() to authenticated;
comment on function public.acknowledge_event_room_notice() is 'Sets the caller event_room_notice_ack_at once (idempotent). EXECUTE for authenticated only.';

-- 4. Public profile view (Req 27.10) ------------------------------------------------------------------------------------------------------------

-- public.public_profiles: public Profile fields for every actor. Owned by postgres, definer semantics (deviation 3), so it needs no table privilege of anon or
-- authenticated on public.profiles. Rows: real users, showcase personas, and the caller's own active sandbox rows (personas and operator profile).
create view public.public_profiles
with (security_barrier = true)
as
select
  p.id,
  p.handle,
  p.display_name,
  p.bio,
  p.avatar_path,
  p.created_at,
  p.demo_scope
from public.profiles p
where (p.demo_scope = 'none'::app.demo_scope and p.kind = 'user'::app.profile_kind)
   or (p.demo_scope = 'showcase'::app.demo_scope and p.kind = 'demo_persona'::app.profile_kind)
   or (p.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(p.sandbox_id));
revoke all on public.public_profiles from public, anon, authenticated;
grant select on public.public_profiles to anon, authenticated;
comment on view public.public_profiles is 'Public Profile fields (id, handle, display name, bio, avatar path, created_at, demo_scope) of real users, showcase personas and the caller own sandbox profiles. Definer view by design; no table privilege on profiles needed. SELECT for anon and authenticated.';

-- 5. Avatars bucket and policy (Req 2.10) -------------------------------------------------------------------------------------------------------

-- OWNER REVIEW: DML on storage.buckets (see header, point 2). Public bucket, 3 MB, image/jpeg, image/png, image/webp.
-- Fail-safe (remediation A4): if the bucket id avatars does not exist it is inserted; if it exists, public, file_size_limit and allowed_mime_types (as a SET, order
-- insensitive; null is incompatible) are compared with the required values and any difference raises P0001, which rolls the whole migration back. An existing bucket
-- is never updated and never silently accepted. One DO block (atomic with the rest of the migration). The block records nothing about whether it created the bucket.
DO $$
DECLARE
  v_public boolean;
  v_limit bigint;
  v_mimes text[];
BEGIN
  SELECT b.public, b.file_size_limit, b.allowed_mime_types
    INTO v_public, v_limit, v_mimes
  FROM storage.buckets b
  WHERE b.id = 'avatars';

  IF NOT FOUND THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('avatars', 'avatars', true, 3145728, ARRAY['image/jpeg', 'image/png', 'image/webp']);
  ELSE
    IF v_public IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'migration 0007_profiles_rpcs: existing storage bucket avatars is incompatible: public is %, expected true',
        coalesce(v_public::text, 'null')
        USING ERRCODE = 'P0001';
    END IF;
    IF v_limit IS DISTINCT FROM 3145728 THEN
      RAISE EXCEPTION
        'migration 0007_profiles_rpcs: existing storage bucket avatars is incompatible: file_size_limit is %, expected 3145728',
        coalesce(v_limit::text, 'null')
        USING ERRCODE = 'P0001';
    END IF;
    IF v_mimes IS NULL
       OR NOT (v_mimes @> ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
               AND v_mimes <@ ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]) THEN
      RAISE EXCEPTION
        'migration 0007_profiles_rpcs: existing storage bucket avatars is incompatible: allowed_mime_types is %, expected {image/jpeg,image/png,image/webp}',
        coalesce(v_mimes::text, 'null')
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
END
$$;

-- OWNER REVIEW: DDL on storage.objects (see header, point 3). Client INSERT only, into the caller's own folder, name <uid>/<uuid>.<ext>. No SELECT, UPDATE or DELETE policy.
create policy avatars_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and app.is_full_user()
    and split_part(name, '/', 1) = (select auth.uid())::text
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'
  );

-- ROLLBACK (not executed; valid only while nothing depends on these objects):
--   drop policy avatars_insert_own on storage.objects;
--   (drop the bucket only if empty and only if you created it: the DO block records nothing about whether it inserted the bucket or found a compatible existing one.
--    Remove it through the Storage API with the service role; never delete from storage.objects or storage.buckets by SQL)
--   revoke select on public.public_profiles from anon, authenticated;
--   drop view public.public_profiles;
--   drop function public.acknowledge_event_room_notice();
--   drop function public.update_profile(text, text, text, text, text);
--   drop trigger on_auth_user_created on auth.users;
--   drop function app.on_auth_user_created();
