-- Purpose: Foundation for the ThenTide database: schemas app and private, the 31 app.* enum types, default-privilege restrictions for anon/authenticated/public, and the helpers app.fail and app.audit.
-- Requirements: 27.1, 27.2, 27.5, 27.9, 14.13 (design.md: Data Models "Enumerated types", "Backend function conventions", RPC template).
-- Rollback: additive only. Before migration 0002 exists: drop function app.audit and app.fail, drop the 31 app.* types, drop schemas app and private, restore the default privileges (full script at the end of this file, commented out).
--
-- Review notes (read before approving):
--  * Extensions: none are added. pgcrypto is already installed in schema "extensions" (verified read-only through MCP on 2026-11-18),
--    so the statement below is a no-op there. pg_net, pg_cron, pgtap and uuid-ossp are NOT used (uuid-ossp is installed but the design
--    only needs gen_random_uuid(), which is built in).
--  * Schemas app and private are created WITHOUT "if not exists" so that a pre-existing object of that name stops the migration instead of
--    being adopted silently. Neither schema is exposed by the Data API (exposed schemas are public and graphql_public).
--  * No role in {public, anon, authenticated} receives USAGE on app or private here. The migrations that add the first RLS helper (app) and
--    the first worker function (private) grant exactly what those objects need (design: app helpers get USAGE + EXECUTE for anon and
--    authenticated; private.* is granted to service_role only).
--  * Default privileges (apply to objects later created by the migration role, which is postgres): anon and authenticated lose all default
--    table, sequence and function privileges in schemas public, app and private; PUBLIC loses the implicit EXECUTE on new functions for
--    every schema. Every future function therefore needs an explicit GRANT, and a forgotten REVOKE can no longer expose a SECURITY DEFINER
--    function. service_role defaults are not touched.
--  * Existing objects: public has no tables or sequences yet, so the two REVOKE ALL statements are no-ops here. The design also lists
--    "ALL FUNCTIONS IN SCHEMA public", which is deliberately NOT executed: the only function in public is the Supabase-managed event-trigger
--    function public.rls_auto_enable (RLS auto-enable), which must not be modified. Functions this project creates are covered by the
--    default privileges above and by explicit revokes in the migration that creates them.
--  * app.audit writes to public.audit_log, which is created by a later migration (task 5.6). plpgsql resolves table names when the function
--    runs, so this migration applies cleanly, but app.audit must not be called before audit_log exists. Nothing calls it before then.
--  * Execution role: this migration must run as postgres. The first statement below stops the migration before any change if
--    current_user is anything else, because the default-privilege statements apply to the role that runs them and the global
--    "revoke execute on functions from public" would otherwise change the defaults of the wrong role (for example a Supabase-managed one).
--  * Future extensions: because PUBLIC no longer receives EXECUTE on new functions created by postgres, any later migration that installs an
--    extension as postgres must review and grant the function privileges that anon, authenticated or service_role need, and verify them
--    afterwards (the existing pgcrypto functions keep their current grants; existing functions are not affected).

-- Precondition: fail fast, before any change, unless the migration runs as postgres.
DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'migration 0001_extensions must run as postgres, but current_user is %',
      current_user
      USING ERRCODE = 'P0001';
  END IF;
END
$$;

create extension if not exists pgcrypto with schema extensions;

create schema app;
create schema private;
revoke all on schema app from public, anon, authenticated;
revoke all on schema private from public, anon, authenticated;
comment on schema app is 'ThenTide helper, guard and trigger functions. Not exposed through the Data API.';
comment on schema private is 'ThenTide worker-only functions (service_role). Not exposed through the Data API.';

-- Enumerated types (design.md, Data Models). Enum values cannot be removed once used, so they follow the design exactly.
create type app.capsule_kind        as enum ('personal','group','annual');
create type app.capsule_status      as enum ('DRAFT','FILLING','SEALED','OPENED','CANCELLED');
create type app.visibility          as enum ('PRIVATE','GROUP_PRIVATE','PUBLIC_ON_OPENING');
create type app.filling_window      as enum ('P7D','P30D');
create type app.opening_horizon     as enum ('P30D','P6M','P1Y','P3Y','P5Y');
create type app.contribution_type   as enum ('text','prediction','photo','source_link','video_link');
create type app.invitation_status   as enum ('INVITED','ACCEPTED','DECLINED','EXPIRED');
create type app.eor_status          as enum ('PENDING','APPROVED','REJECTED','EXPIRED');
create type app.vote_decision       as enum ('ACCEPT','REJECT');
create type app.event_category      as enum ('world_international','politics_policy','local_community','sports',
  'science_research','technology_innovation','business_economy','entertainment','movies_tv_music',
  'culture_society','gaming','education','environment_climate','personal_milestones','other');   -- Req 8.2
create type app.event_status        as enum ('scheduled','live','ended','archived');               -- curation status; phase is derived
create type app.event_phase         as enum ('BEFORE','DURING','AFTER');
create type app.event_record_kind   as enum ('prediction','live_experience','event_reflection');
create type app.prediction_subkind  as enum ('prediction','expectation');
create type app.metadata_status     as enum ('pending','ok','metadata_unavailable','user_entered');
create type app.ai_status           as enum ('pending','ready','unavailable','failed','not_requested');
create type app.ai_job_type         as enum ('capture_snapshot','opening_presentation');
create type app.ai_job_status       as enum ('queued','running','awaiting_retry','deferred','succeeded','failed','unavailable','not_requested');
create type app.ai_classification   as enum ('factual_claim','opinion','prediction','personal_experience','insufficient_evidence');
create type app.evidence_label      as enum ('SUPPORTED_BY_AVAILABLE_SOURCES','CONTRADICTED_BY_AVAILABLE_SOURCES',
  'DISPUTED_OR_CONTESTED','UNVERIFIED','INSUFFICIENT_EVIDENCE');
create type app.outcome_label       as enum ('measurable','subjective','unresolved');
create type app.notification_type   as enum ('capsule_invitation','contract_acceptance','contract_decline',
  'contract_version_proposed','group_contributions','early_open_request','early_open_outcome','capsule_sealed',
  'capsule_cancelled','capsule_opened','event_activity','then_now_reflection','content_check_notice');
create type app.report_category     as enum ('harassment_abuse','hate_discrimination','privacy_violation','illegal_content','spam','other');
create type app.report_status       as enum ('OPEN','RESOLVED','DISMISSED');
create type app.moderation_state    as enum ('visible','restricted','quarantined');
create type app.moderation_action   as enum ('restrict','quarantine','dismiss');
create type app.content_check       as enum ('pending','passed','failed');
create type app.demo_scope          as enum ('none','showcase','template','sandbox');
create type app.profile_kind        as enum ('user','demo_persona','demo_operator');   -- demo_operator: profile row created by demo_start for an anonymous Demo_Session_Identity, deleted with its Auth user
create type app.theme_preference    as enum ('system','light','dark');
create type app.target_type         as enum ('contribution','event_record','event_post','source_card','reflection','profile');

-- Default privileges (current role: postgres).
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges in schema app revoke all on tables from anon, authenticated;
alter default privileges in schema app revoke all on sequences from anon, authenticated;
alter default privileges in schema app revoke all on functions from anon, authenticated;
alter default privileges in schema private revoke all on tables from anon, authenticated;
alter default privileges in schema private revoke all on sequences from anon, authenticated;
alter default privileges in schema private revoke all on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;

-- Existing objects in public (none today; see review notes about functions).
revoke all on all tables in schema public from anon, authenticated, public;
revoke all on all sequences in schema public from anon, authenticated, public;

-- app.fail(code, detail): raises SQLSTATE P0001 with MESSAGE = code and DETAIL = detail::text (design: Backend function
-- conventions). The exception aborts the whole transaction, so a failed validation leaves stored data unchanged (Req 27.8).
-- SECURITY INVOKER: it touches no table. Callable from the SECURITY DEFINER RPCs (they run as the owner); no API role has EXECUTE.
create function app.fail(p_code text, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = 'P0001',
    message = coalesce(nullif(btrim(p_code), ''), 'TT_INTERNAL'),
    detail = coalesce(p_detail, '{}'::jsonb)::text;
end
$$;
revoke all on function app.fail(text, jsonb) from public, anon, authenticated;
comment on function app.fail(text, jsonb) is 'Raises SQLSTATE P0001, MESSAGE = code, DETAIL = detail::text. Internal helper; no API role has EXECUTE.';

-- app.audit(action, target_type, target_id, metadata [, actor_kind, sandbox_id]): appends one row to public.audit_log in the
-- caller's transaction, so a failed insert fails the whole operation (Req 14.13, 27.32). The first four arguments are the form used
-- by the design's RPC template (for example app.audit('seal', 'capsule', v_id, jsonb_build_object(...))).
--   actor_id   = auth.uid() (null for service_role / worker calls)
--   actor_kind = p_actor_kind when given ('user','admin','system','demo_operator','demo_persona'), otherwise derived:
--                no auth.uid() -> 'system'; anonymous Auth session -> 'demo_operator'; anything else -> 'user'.
--                Admin RPCs pass 'admin' explicitly (the design's app.is_admin() helper arrives in a later migration).
--   demo_scope / sandbox_id = 'sandbox' and p_sandbox_id when a sandbox id is given, otherwise 'none' and null.
-- SECURITY DEFINER so the insert works although no API role has any privilege on audit_log. No API role has EXECUTE.
create function app.audit(
  p_action text,
  p_target_type text,
  p_target_id uuid default null,
  p_metadata jsonb default '{}'::jsonb,
  p_actor_kind text default null,
  p_sandbox_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_kind text;
begin
  if p_action is null or btrim(p_action) = '' or p_target_type is null or btrim(p_target_type) = '' then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('audit', 'action and target_type are required')));
  end if;

  v_kind := coalesce(
    p_actor_kind,
    case
      when v_uid is null then 'system'
      when coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then 'demo_operator'
      else 'user'
    end
  );
  if v_kind not in ('user', 'admin', 'system', 'demo_operator', 'demo_persona') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('actor_kind', 'unknown')));
  end if;

  insert into public.audit_log (actor_id, actor_kind, action, target_type, target_id, metadata, demo_scope, sandbox_id)
  values (
    v_uid,
    v_kind,
    p_action,
    p_target_type,
    p_target_id,
    coalesce(p_metadata, '{}'::jsonb),
    case when p_sandbox_id is null then 'none'::app.demo_scope else 'sandbox'::app.demo_scope end,
    p_sandbox_id
  );
end
$$;
revoke all on function app.audit(text, text, uuid, jsonb, text, uuid) from public, anon, authenticated;
comment on function app.audit(text, text, uuid, jsonb, text, uuid) is 'Appends one row to public.audit_log in the caller transaction. Requires audit_log (task 5.6). Internal helper; no API role has EXECUTE.';

-- ROLLBACK (not executed; valid only while no later migration depends on these objects):
--   drop function app.audit(text, text, uuid, jsonb, text, uuid);
--   drop function app.fail(text, jsonb);
--   drop type app.target_type, app.theme_preference, app.profile_kind, app.demo_scope, app.content_check, app.moderation_action,
--     app.moderation_state, app.report_status, app.report_category, app.notification_type, app.outcome_label, app.evidence_label,
--     app.ai_classification, app.ai_job_status, app.ai_job_type, app.ai_status, app.metadata_status, app.prediction_subkind,
--     app.event_record_kind, app.event_phase, app.event_status, app.event_category, app.vote_decision, app.eor_status,
--     app.invitation_status, app.contribution_type, app.opening_horizon, app.filling_window, app.visibility, app.capsule_status,
--     app.capsule_kind;
--   drop schema app;
--   drop schema private;
--   alter default privileges grant execute on functions to public;
--   alter default privileges in schema public grant truncate, references, trigger, maintain on tables to anon, authenticated;
--   (the original public default entries for anon and authenticated were: tables Dxtm = TRUNCATE, REFERENCES, TRIGGER, MAINTAIN)
--   pgcrypto is left installed (it pre-existed).