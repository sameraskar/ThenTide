-- Purpose: Identity helpers (app.is_full_user, app.is_admin, app.require_full_user, app.require_demo_operator), the Demo_Clock resolver (app.clock_for), UTC date arithmetic for opening horizons (app.add_horizon) and the derived Effective_Status functions (app.capsule_state with its result type app.capsule_state_t, app.invitation_state, app.eor_state, app.frozen_roster), as specified in design.md ("Backend function conventions", "Effective_Status derivation", "Clock resolution", "Function registry (b)").
-- Requirements: 3.6, 3.13, 5.9, 5.11, 6.10, 7.23, 20.20, 21.13, 25.9, 25.10, 25.11, 25.12, 25.13 (also 3.7, 5.19, 6.14, 20.2, 20.31 through the rules the functions implement).
-- Rollback: additive only. Revoke the grants, drop the ten functions in reverse order and the composite type, then (only if no later migration relies on it) revoke USAGE on schema app from anon and authenticated. Full commented script at the end of this file.
--
-- Remediation 2026-11-22 (KH-4): app.require_demo_operator also requires demo_sandboxes.retired_at is null (a retired sandbox is never usable; column added in 0002).
--
-- SECURITY-RELEVANT PRIVILEGE CHANGE (read before approving):
--   * This migration runs "grant usage on schema app to anon, authenticated". Migration 0001 deliberately gave no role USAGE on schema app.
--     The design requires it (Backend function conventions: "app.* helpers used inside RLS expressions get GRANT USAGE ON SCHEMA app and
--     EXECUTE to anon, authenticated") because RLS policy expressions run as the invoking role. It is the first USAGE grant on app.
--     What it exposes: only the functions that receive an explicit EXECUTE grant below. Default privileges from 0001 withhold EXECUTE on every
--     function in app from anon, authenticated and PUBLIC, and app.fail and app.audit carry an explicit revoke, so nothing else in app becomes
--     callable. Schema app is not an exposed Data API schema, so PostgREST cannot call these functions; they are reachable only from RLS
--     policy expressions, storage policies and SECURITY DEFINER functions.
--   * EXECUTE granted to anon and authenticated (exactly the registry entry for the app read helpers):
--       app.is_full_user(), app.is_admin(), app.clock_for(uuid), app.capsule_state(public.capsules),
--       app.invitation_state(public.invitations), app.eor_state(public.early_open_requests), app.frozen_roster(uuid).
--   * NO API role gets EXECUTE on: app.require_full_user(), app.require_demo_operator(uuid) (internal guards listed in the registry without a
--     client grant) and app.add_horizon(timestamptz, app.opening_horizon) (see deviation 1). No grant is given to service_role either.
--   * Every function: "set search_path = ''", fully schema-qualified references, explicit "revoke all ... from public, anon, authenticated"
--     before the grants. Because 0001 revoked default PUBLIC EXECUTE, a missing grant fails closed.
--
-- Review notes:
--  * Depends on 0001 (applied), 0002 and 0003 (must be applied first): public.profiles, public.admin_users, public.demo_sandboxes, public.capsules,
--    public.capsule_contract_versions, public.capsule_members, public.invitations, public.early_open_requests and the enums app.capsule_status,
--    app.capsule_kind, app.opening_horizon, app.invitation_status, app.eor_status, app.demo_scope, app.profile_kind. app.fail comes from 0001.
--    No extension is added or used; pg_net, pg_cron and pgtap are not used.
--  * Execution role: must run as postgres (the first statement stops the migration otherwise). The SECURITY DEFINER functions read tables that have
--    RLS enabled and no policy; they work because the owner (postgres) bypasses RLS. A different owner would return no rows.
--  * Effective_Status is computed from the database clock (now()) or the sandbox clock and from row data. Nothing here writes a status; no scheduler,
--    pg_cron or pg_net is involved (Req 21.13).
--  * Demo clock (Req 20.20): app.clock_for(null) returns now() without reading any table. Callers pass the row's sandbox_id; the Effective_Status
--    functions pass it only when the row's demo_scope is 'sandbox' (a row with another scope can never reach a sandbox clock, even if sandbox_id were
--    set by mistake; the 0002 and 0003 check constraints already force sandbox_id to be null unless demo_scope = 'sandbox').
--  * Design deviation 1 (add_horizon is SECURITY INVOKER): the design defines app.add_horizon (authoritative; task 5.7 was amended to match in remediation A5)
--    as a pure IMMUTABLE SQL function without SECURITY DEFINER, and it is not in the function registry (the registry test asserts that an unlisted
--    SECURITY DEFINER function does not exist). It touches no table, so definer rights would add nothing. It is called only by SECURITY DEFINER code
--    (capsule_state and the seal RPCs), so it has no client grant. Its search_path is set to ''.
--  * Design deviation 2 (add_horizon): the 'P30D' branch is computed on the UTC timestamp ((p_ts at time zone 'UTC') + 720 hours, back to timestamptz)
--    instead of "timestamptz + interval '720 hours'". Same instant (hours are absolute), but the whole function now visibly avoids session time zone
--    dependence and is safely IMMUTABLE. Month and year branches are exactly the design text (convert to timestamp at UTC, add the interval,
--    convert back); PostgreSQL clamps a missing day to the month end (31 Jan + 1 month, 29 Feb + 1 year = 28 Feb) and keeps the time of day.
--  * Design deviation 3 (capsule_state): the design's sketch returns row constructors with untyped literals and assigns CASE results of unknown literals
--    to enum fields. The code below uses explicit casts and a typed composite variable to avoid implicit-conversion failures. Two defensive additions:
--    the opening horizon of a group capsule falls back to capsules.opening_horizon (which mirrors the in-force version, 0002) if the in-force version
--    row cannot be found; the sandbox clock is used only for demo_scope = 'sandbox'. Behaviour for every consistent row is the design behaviour.
--  * Design deviation 4 (showcase and template rows): the design states that capsule_state returns the persisted status for showcase and template
--    rows (fixed snapshots, Req 20.2). invitation_state and eor_state follow the same rule (return the persisted status, evaluate no clock); otherwise
--    a seeded showcase Early_Open_Request or Invitation would expire against the real clock and break the fixed snapshot. Confirmed (remediation A5):
--    Req 20.2 says "SHALL evaluate no clock for Showcase_Demo records"; design.md now states the rule for both functions.
--  * app.frozen_roster(capsule_id) returns setof uuid (user ids of the capsule_members rows). The design describes it as "capsule_members of the
--    capsule" and uses it as count(app.frozen_roster(capsule)); a user-id set serves counting, membership tests and joins. It reads capsule_members
--    (not capsule_roster_snapshots), as in the design: changes to the roster are rejected at and after the deadline.
--  * Error codes used by the guards: TT_SIGN_IN_REQUIRED (no identity, or an anonymous session on a full-user path), TT_FORBIDDEN (signed in but no
--    kind='user' profile), TT_DEMO_NOT_OWNER (not the owner of an unexpired sandbox). Sandbox expiry is checked against the real clock, because
--    expires_at = created_at + 24 h of wall time (0002), never against the Demo_Clock.
--  * app.is_anon_session() and app.uid() from the design's identity list are not created: the task lists ten functions, and the anonymous check is
--    inlined (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)), the same expression the design gives and 0001 uses. A later migration can add
--    the two wrappers if wanted.
--  * Not created here: app.event_phase, predictions_frozen, allowed_record_kind (event tables, task 19.1), app.materialize_capsule (task 5.12 or later),
--    read helpers is_audience and can_read_* (task 5.10), policies and table grants.

-- Precondition: fail fast, before any change, unless the migration runs as postgres.
DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'migration 0004_helpers_effective_status must run as postgres, but current_user is %',
      current_user
      USING ERRCODE = 'P0001';
  END IF;
END
$$;

-- 1. Schema access for RLS helpers (security-relevant, see header) ------------------------------------------------------------------------------

grant usage on schema app to anon, authenticated;

-- 2. Result type of app.capsule_state ------------------------------------------------------------------------------------------------------------

create type app.capsule_state_t as (
  status app.capsule_status,
  sealed_at timestamptz,
  opens_at timestamptz,
  clock timestamptz
);

-- 3. Pure date arithmetic (Req 25.9 to 25.13) ---------------------------------------------------------------------------------------------------

-- app.add_horizon(p_ts, p_h): the Opening_Timestamp for a sealing timestamp and a horizon. P30D is exactly 720 hours. P6M, P1Y, P3Y, P5Y use calendar
-- arithmetic on the UTC wall-clock timestamp, which keeps the UTC time of day and clamps the day to the last day of the target month. Independent of
-- the session TimeZone. SECURITY INVOKER (deviation 1): it reads no table. No API role has EXECUTE.
create function app.add_horizon(p_ts timestamptz, p_h app.opening_horizon)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select case p_h
    when 'P30D'::app.opening_horizon then ((p_ts at time zone 'UTC') + interval '720 hours') at time zone 'UTC'
    when 'P6M'::app.opening_horizon  then ((p_ts at time zone 'UTC') + interval '6 months') at time zone 'UTC'
    when 'P1Y'::app.opening_horizon  then ((p_ts at time zone 'UTC') + interval '1 year')   at time zone 'UTC'
    when 'P3Y'::app.opening_horizon  then ((p_ts at time zone 'UTC') + interval '3 years')  at time zone 'UTC'
    when 'P5Y'::app.opening_horizon  then ((p_ts at time zone 'UTC') + interval '5 years')  at time zone 'UTC'
  end
$$;
revoke all on function app.add_horizon(timestamptz, app.opening_horizon) from public, anon, authenticated;
comment on function app.add_horizon(timestamptz, app.opening_horizon) is 'Opening_Timestamp = sealing timestamp + horizon: P30D = 720 hours, months and years by UTC calendar arithmetic with month-end clamping. Internal; no API role has EXECUTE.';

-- 4. Clock resolution (Req 20.20) ---------------------------------------------------------------------------------------------------------------

-- app.clock_for(p_sandbox_id): now() when p_sandbox_id is null (no table read), otherwise the sandbox's Demo_Clock (null if the sandbox row does not exist).
create function app.clock_for(p_sandbox_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_sandbox_id is null then now()
    else (select s.clock_at from public.demo_sandboxes s where s.id = p_sandbox_id)
  end
$$;
revoke all on function app.clock_for(uuid) from public, anon, authenticated;
grant execute on function app.clock_for(uuid) to anon, authenticated;
comment on function app.clock_for(uuid) is 'now() for a null sandbox id (no table read), otherwise demo_sandboxes.clock_at. RLS helper; EXECUTE for anon and authenticated.';

-- 5. Identity helpers ---------------------------------------------------------------------------------------------------------------------------

-- app.is_full_user(): signed in (auth.uid() not null), not an anonymous Auth session, and a profiles row with kind = 'user' exists.
create function app.is_full_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and not coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
    and exists (
      select 1
      from public.profiles p
      where p.auth_user_id = auth.uid()
        and p.kind = 'user'::app.profile_kind
    )
$$;
revoke all on function app.is_full_user() from public, anon, authenticated;
grant execute on function app.is_full_user() to anon, authenticated;
comment on function app.is_full_user() is 'True for a signed-in, non-anonymous caller with a profiles row of kind user. RLS helper; EXECUTE for anon and authenticated.';

-- app.is_admin(): a full user whose id is present in admin_users (granted only by SQL, Req 27.34).
create function app.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_full_user()
    and exists (
      select 1
      from public.admin_users a
      where a.user_id = auth.uid()
    )
$$;
revoke all on function app.is_admin() from public, anon, authenticated;
grant execute on function app.is_admin() to anon, authenticated;
comment on function app.is_admin() is 'True for a full user listed in admin_users. RLS helper; EXECUTE for anon and authenticated.';

-- app.require_full_user(): guard that opens every non-demo RPC. Raises TT_SIGN_IN_REQUIRED (no identity or anonymous session) or TT_FORBIDDEN
-- (signed in, but no kind = 'user' profile). Internal: called by SECURITY DEFINER RPCs that run as the owner; no API role has EXECUTE.
create function app.require_full_user()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    perform app.fail('TT_SIGN_IN_REQUIRED', '{}'::jsonb);
  end if;
  if not app.is_full_user() then
    perform app.fail('TT_FORBIDDEN', '{}'::jsonb);
  end if;
  return;
end
$$;
revoke all on function app.require_full_user() from public, anon, authenticated;
comment on function app.require_full_user() is 'Guard: raises TT_SIGN_IN_REQUIRED or TT_FORBIDDEN unless the caller is a full user. Internal; no API role has EXECUTE.';

-- app.require_demo_operator(p_sandbox_id): guard for the demo_* RPCs. The caller (a full user or an anonymous Demo_Session_Identity) must own the sandbox
-- and the sandbox must not be expired (real clock). Raises TT_SIGN_IN_REQUIRED without an identity, otherwise TT_DEMO_NOT_OWNER. Internal; no API EXECUTE.
create function app.require_demo_operator(p_sandbox_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    perform app.fail('TT_SIGN_IN_REQUIRED', '{}'::jsonb);
  end if;
  if p_sandbox_id is null or not exists (
    select 1
    from public.demo_sandboxes s
    where s.id = p_sandbox_id
      and s.owner_id = auth.uid()
      and s.expires_at > now()
      and s.retired_at is null
  ) then
    perform app.fail('TT_DEMO_NOT_OWNER', '{}'::jsonb);
  end if;
  return;
end
$$;
revoke all on function app.require_demo_operator(uuid) from public, anon, authenticated;
comment on function app.require_demo_operator(uuid) is 'Guard: raises TT_SIGN_IN_REQUIRED or TT_DEMO_NOT_OWNER unless the caller owns the unexpired sandbox. Internal; no API role has EXECUTE.';

-- 6. Effective_Status ---------------------------------------------------------------------------------------------------------------------------

-- app.capsule_state(c): derived status, sealed_at, opens_at and the clock used (Req 3.6, 3.13, 5.9, 5.11, 25). Showcase and template rows return the
-- persisted values with a null clock (Req 20.2). Otherwise the clock is now() or the sandbox clock. A FILLING capsule at or after its sealing_deadline
-- is derived as sealed at the deadline (sealed_at = sealing_deadline), or CANCELLED for a group with fewer than 2 members, and as OPENED once the
-- clock reaches the derived opens_at; a persisted SEALED capsule becomes OPENED at opens_at. Nothing is written.
create function app.capsule_state(c public.capsules)
returns app.capsule_state_t
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t timestamptz;
  s app.capsule_state_t;
  h app.opening_horizon;
  n int;
begin
  if c.demo_scope in ('showcase'::app.demo_scope, 'template'::app.demo_scope) then
    s.status := c.status;
    s.sealed_at := c.sealed_at;
    s.opens_at := c.opens_at;
    s.clock := null;
    return s;
  end if;

  t := app.clock_for(case when c.demo_scope = 'sandbox'::app.demo_scope then c.sandbox_id else null end);
  s.status := c.status;
  s.sealed_at := c.sealed_at;
  s.opens_at := c.opens_at;
  s.clock := t;

  if c.status = 'FILLING'::app.capsule_status and t >= c.sealing_deadline then
    if c.kind = 'group'::app.capsule_kind then
      select count(*) into n
      from public.capsule_members m
      where m.capsule_id = c.id;                                              -- roster cannot change after the deadline
      if n < 2 then
        s.status := 'CANCELLED'::app.capsule_status;
        s.sealed_at := null;
        s.opens_at := null;
        return s;
      end if;
      select v.opening_horizon into h
      from public.capsule_contract_versions v
      where v.capsule_id = c.id
        and v.version_no = c.in_force_version;                                -- in-force version cannot change after the deadline
      h := coalesce(h, c.opening_horizon);
    else
      h := c.opening_horizon;
    end if;
    s.sealed_at := c.sealing_deadline;                                        -- Req 3.6, 5.11
    s.opens_at := app.add_horizon(c.sealing_deadline, h);                     -- Req 25
    if t >= s.opens_at then
      s.status := 'OPENED'::app.capsule_status;
    else
      s.status := 'SEALED'::app.capsule_status;
    end if;
  elsif c.status = 'SEALED'::app.capsule_status and t >= c.opens_at then
    s.status := 'OPENED'::app.capsule_status;                                 -- Req 3.13
  end if;

  return s;
end
$$;
revoke all on function app.capsule_state(public.capsules) from public, anon, authenticated;
grant execute on function app.capsule_state(public.capsules) to anon, authenticated;
comment on function app.capsule_state(public.capsules) is 'Effective_Status of a capsule row from the database or sandbox clock; fixed for showcase and template rows. Writes nothing. RLS helper; EXECUTE for anon and authenticated.';

-- app.invitation_state(i): INVITED becomes EXPIRED when the clock has reached expires_at or the capsule is not effectively FILLING (Req 6.10, 6.14).
-- Other stored statuses are returned unchanged. Showcase and template rows return the stored status (deviation 4).
create function app.invitation_state(i public.invitations)
returns app.invitation_status
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t timestamptz;
  cap public.capsules;
  v_status app.capsule_status;
begin
  if i.status <> 'INVITED'::app.invitation_status
     or i.demo_scope in ('showcase'::app.demo_scope, 'template'::app.demo_scope) then
    return i.status;
  end if;

  t := app.clock_for(case when i.demo_scope = 'sandbox'::app.demo_scope then i.sandbox_id else null end);
  if t >= i.expires_at then
    return 'EXPIRED'::app.invitation_status;
  end if;

  select * into cap from public.capsules where id = i.capsule_id;
  if not found then
    return 'EXPIRED'::app.invitation_status;
  end if;
  v_status := (app.capsule_state(cap)).status;
  if v_status is distinct from 'FILLING'::app.capsule_status then
    return 'EXPIRED'::app.invitation_status;
  end if;

  return i.status;
end
$$;
revoke all on function app.invitation_state(public.invitations) from public, anon, authenticated;
grant execute on function app.invitation_state(public.invitations) to anon, authenticated;
comment on function app.invitation_state(public.invitations) is 'Effective status of an invitation: INVITED turns EXPIRED at expires_at or when the capsule is not effectively FILLING. RLS helper; EXECUTE for anon and authenticated.';

-- app.eor_state(r): PENDING becomes EXPIRED when the clock has reached expires_at (Req 7.23). Other stored statuses are returned unchanged.
-- Showcase and template rows return the stored status (deviation 4).
create function app.eor_state(r public.early_open_requests)
returns app.eor_status
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t timestamptz;
begin
  if r.status <> 'PENDING'::app.eor_status
     or r.demo_scope in ('showcase'::app.demo_scope, 'template'::app.demo_scope) then
    return r.status;
  end if;

  t := app.clock_for(case when r.demo_scope = 'sandbox'::app.demo_scope then r.sandbox_id else null end);
  if t >= r.expires_at then
    return 'EXPIRED'::app.eor_status;
  end if;

  return r.status;
end
$$;
revoke all on function app.eor_state(public.early_open_requests) from public, anon, authenticated;
grant execute on function app.eor_state(public.early_open_requests) to anon, authenticated;
comment on function app.eor_state(public.early_open_requests) is 'Effective status of an early-open request: PENDING turns EXPIRED at expires_at. RLS helper; EXECUTE for anon and authenticated.';

-- app.frozen_roster(p_capsule_id): user ids of the capsule_members rows. Equal to the roster at the sealing deadline because roster changes are
-- rejected at and after it (Req 5.20, 6.15).
create function app.frozen_roster(p_capsule_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id
  from public.capsule_members m
  where m.capsule_id = p_capsule_id
$$;
revoke all on function app.frozen_roster(uuid) from public, anon, authenticated;
grant execute on function app.frozen_roster(uuid) to anon, authenticated;
comment on function app.frozen_roster(uuid) is 'User ids of the capsule members (the frozen Member_Roster after the deadline). RLS helper; EXECUTE for anon and authenticated.';

-- ROLLBACK (not executed; valid only while no later migration (5.8 and following) depends on these objects):
--   revoke execute on function app.frozen_roster(uuid) from anon, authenticated;
--   revoke execute on function app.eor_state(public.early_open_requests) from anon, authenticated;
--   revoke execute on function app.invitation_state(public.invitations) from anon, authenticated;
--   revoke execute on function app.capsule_state(public.capsules) from anon, authenticated;
--   revoke execute on function app.is_admin() from anon, authenticated;
--   revoke execute on function app.is_full_user() from anon, authenticated;
--   revoke execute on function app.clock_for(uuid) from anon, authenticated;
--   drop function app.frozen_roster(uuid);
--   drop function app.eor_state(public.early_open_requests);
--   drop function app.invitation_state(public.invitations);
--   drop function app.capsule_state(public.capsules);
--   drop function app.require_demo_operator(uuid);
--   drop function app.require_full_user();
--   drop function app.is_admin();
--   drop function app.is_full_user();
--   drop function app.clock_for(uuid);
--   drop function app.add_horizon(timestamptz, app.opening_horizon);
--   drop type app.capsule_state_t;
--   revoke usage on schema app from anon, authenticated;     -- only if no later migration relies on it (restores the 0001 state)
