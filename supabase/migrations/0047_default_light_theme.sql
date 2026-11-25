-- Migration: 0047_default_light_theme.sql
-- Purpose: Corrective replacement of app.on_auth_user_created() (replacing 0032_fix_handle_generation.sql) and public.profiles.theme_preference column default so newly registered users and omitted inserts default to 'light'::app.theme_preference instead of 'system'.
-- Existing profile rows are NOT updated, preserving every existing user's stored theme preference ('system', 'light', or 'dark').
-- Requirements: 2.8, 2.10, 18.4
-- Rollback: alter table public.profiles alter column theme_preference set default 'system'::app.theme_preference; and restore 0032_fix_handle_generation.sql definition of app.on_auth_user_created().

alter table public.profiles
  alter column theme_preference set default 'light'::app.theme_preference;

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
      values (new.id, new.id, 'user'::app.profile_kind, v_handle, v_handle, 'light'::app.theme_preference);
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
comment on function app.on_auth_user_created() is 'Trigger function (AFTER INSERT on auth.users): creates the kind user profile with a generated unique handle and default theme_preference light (0047, replacing 0032); skips anonymous users. No API role has EXECUTE.';
