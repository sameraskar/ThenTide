-- Purpose: Corrective migration for app.on_auth_user_created (0007): generated handles were truncated to 3 characters.
-- Requirements: 2.8 (profile created on sign-up with a handle derived from the email local part), 2.10 (handle format 3 to 30 characters, [a-z0-9_]).
-- Rollback: re-run the 0007 definition of app.on_auth_user_created() (restores the defect; not recommended).
--
-- Defect (confirmed 2026-11-23 against yozyuwvodwltxbzujofh): 0007 runs "v_base := rpad(v_base, 3, '_');" unconditionally. PostgreSQL rpad also TRUNCATES
-- a string longer than the target length (select rpad('tt77alpha', 3, '_') returns 'tt7'), so every generated handle was cut to its first 3 characters and
-- the collision loop then produced '<3 chars>_NNNN' handles. The intent (0007 header: "cut to 24, padded with '_' to 3") is padding only for short bases.
-- Found by profiles.test.sql assertions g6, g7, g9 and g10 (and the dependent a5 to a7, b7, c8, f4 to f6) in the first remote pgTAP run.
--
-- Change: the single statement above becomes "if length(v_base) < 3 then v_base := rpad(v_base, 3, '_'); end if;". Everything else is the 0007 body
-- verbatim: anonymous users skipped, local part lowercased, [^a-z0-9_] -> '_', cut to 24, 'user' for an empty base, plain handle first, then base + '_' + 4
-- digits for 30 attempts, then left(base, 21) + '_' + 8 hex, only the profiles_handle_lower unique violation retried, TT_INTERNAL after 60 attempts.
-- Maximum length stays 30 (24 + 1 + 4 and 21 + 1 + 8).
--
-- Security notes: CREATE OR REPLACE keeps the function oid, owner (postgres), ACL and the existing trigger on_auth_user_created on auth.users (no trigger DDL
-- here). SECURITY DEFINER and search_path '' are restated. The revoke below is a no-op restatement of 0007; no grant is added. Existing profiles are not
-- changed (the dev project has no real users; handles already generated elsewhere stay as they are and remain editable through update_profile).

create or replace function app.on_auth_user_created()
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
  if length(v_base) < 3 then
    v_base := rpad(v_base, 3, '_');
  end if;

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
comment on function app.on_auth_user_created() is 'Trigger function (AFTER INSERT on auth.users): creates the kind user profile with a generated unique handle (email local part, padded to 3 only when shorter; fixed in 0032); skips anonymous users. No API role has EXECUTE.';
