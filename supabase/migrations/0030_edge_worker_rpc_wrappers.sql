-- Purpose: Service-role-only public wrappers (public.worker_*) for the Edge Function RPC targets that exist only in schema private or app, plus one narrow audit wrapper for fetch-source-metadata.
-- Requirements: 4.24, 11.23, 12.20, 12.26, 12.27, 20.26, 20.34, 21.1, 21.6, 27.5, 27.9, 23.47 (design.md: Edge Functions, Due_Worker steps, "Function registry"; EXTERNAL_FETCH_ENABLED, AI_ENABLED and MEDIA_UPLOADS_ENABLED stay false).
-- Rollback: additive only. drop function if exists public.worker_audit_source_fetch(uuid, text, jsonb); public.worker_finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text); public.worker_finalize_precheck(uuid, uuid, text); public.worker_keepalive(); public.worker_ai_reserve(uuid, int, int); public.worker_claim_ai_jobs(int); public.worker_list_orphan_media_objects(interval); public.worker_list_stale_staging_objects(interval); public.worker_record_anonymous_user_deleted(uuid); public.worker_list_expired_anonymous_users(int); public.worker_process_due_sandboxes(int); public.worker_process_due_transitions(int). Full script at the end of this file, commented out.

-- Review notes (read before approving):
--  * Problem. The Edge Functions call supabase.rpc('<name>') with a service-role client and no db.schema option, so PostgREST resolves the name in schema public. The targets exist only in
--    private (process_due_transitions, process_due_sandboxes, list_expired_anonymous_users, record_anonymous_user_deleted, list_stale_staging_objects, list_orphan_media_objects,
--    claim_ai_jobs, ai_reserve, finalize_precheck, finalize_media_asset) or app (keepalive; audit). service_role has no USAGE on schemas private or app (0001 revokes them; this migration
--    does not change that), so every call fails as deployed.
--  * Fix. One thin SECURITY DEFINER wrapper per target in schema public, named public.worker_<target>, with IDENTICAL parameter names, types, defaults and return type, whose body only
--    calls the schema-qualified internal function. No dynamic SQL, no dispatcher, no generic passthrough, no "grant usage on schema". The internal functions, their grants and their own
--    checks are untouched (0001 to 0029 are not modified).
--  * Authorization (defence in depth). (1) EXECUTE is revoked from public, anon and authenticated and granted to service_role only; an authenticated call stops at 42501 before the body
--    runs. (2) Each body first checks coalesce(auth.jwt() ->> 'role', '') = 'service_role' and otherwise raises TT_FORBIDDEN (reason worker_only) through app.fail. app.fail is SECURITY INVOKER
--    with EXECUTE for its owner postgres only; the wrappers are SECURITY DEFINER and owned by postgres (precondition below), so the call works, exactly as in 0006 and the RPCs of 0007 and later.
--  * Sandbox purge gate. private.enable_exception('sandbox_purge', ...) (0006) requires coalesce(auth.jwt() ->> 'role', '') = 'service_role'. auth.jwt() reads the request.jwt.claims setting that
--    PostgREST sets once per request from the signed JWT. SECURITY DEFINER changes the current user and search_path, not custom settings, so the claims seen inside the wrapper and inside the nested
--    private.process_due_sandboxes are the same service-role claims; the gate keeps working and still refuses every other caller. The wrapper adds no way to reach the purge token.
--  * Volatility. Every internal function is VOLATILE (no stable/immutable clause); every wrapper is VOLATILE too (the default). PostgREST therefore calls them with POST, as the Edge Functions do.
--  * Audit (fetch-source-metadata). app.audit(text, text, uuid, jsonb, text, uuid) has no API EXECUTE and the function called an 'audit' RPC with non-existent argument names (p_target_table, p_diff).
--    public.worker_audit_source_fetch(p_source_card_id, p_outcome, p_metadata) replaces it: fixed action prefix 'source_metadata.', fixed target_type 'source_cards', actor_kind 'system',
--    p_outcome in an allow-list (today only network_error, the one audit the call site writes for Req 11.23), the source card must exist (TT_NOT_FOUND), the sandbox id is taken from the card,
--    p_metadata must be a JSON object of at most 1024 characters whose keys are in an allow-list (category, scheme, hostname, at; no query string, no body, no URL path).
--  * Execution role: must run as postgres (precondition block), like 0001 to 0007.

-- Precondition: fail fast, before any change, unless the migration runs as postgres.
DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'migration 0030_edge_worker_rpc_wrappers must run as postgres, but current_user is %',
      current_user
      USING ERRCODE = 'P0001';
  END IF;
END
$$;

-- 1. due-worker: process_due_transitions (private.process_due_transitions(int) returns jsonb, 0018)
create or replace function public.worker_process_due_transitions(p_limit int default 500)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return private.process_due_transitions(p_limit);
end $$;
revoke all on function public.worker_process_due_transitions(int) from public, anon, authenticated;
grant execute on function public.worker_process_due_transitions(int) to service_role;
comment on function public.worker_process_due_transitions(int) is 'Service-role wrapper for private.process_due_transitions(int) (Due_Worker transitions). Called by the due-worker Edge Function.';

-- 2. due-worker: process_due_sandboxes (private.process_due_sandboxes(int) returns jsonb, 0019)
create or replace function public.worker_process_due_sandboxes(p_limit int default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return private.process_due_sandboxes(p_limit);
end $$;
revoke all on function public.worker_process_due_sandboxes(int) from public, anon, authenticated;
grant execute on function public.worker_process_due_sandboxes(int) to service_role;
comment on function public.worker_process_due_sandboxes(int) is 'Service-role wrapper for private.process_due_sandboxes(int). The sandbox_purge gate inside still checks the service_role JWT claim, which this wrapper does not alter. Called by the due-worker Edge Function.';

-- 3. due-worker: list_expired_anonymous_users (private.list_expired_anonymous_users(int) returns table (user_id uuid), 0019)
create or replace function public.worker_list_expired_anonymous_users(p_limit int default 50)
returns table (user_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return query select * from private.list_expired_anonymous_users(p_limit);
end $$;
revoke all on function public.worker_list_expired_anonymous_users(int) from public, anon, authenticated;
grant execute on function public.worker_list_expired_anonymous_users(int) to service_role;
comment on function public.worker_list_expired_anonymous_users(int) is 'Service-role wrapper for private.list_expired_anonymous_users(int). Called by the due-worker Edge Function.';

-- 4. due-worker: record_anonymous_user_deleted (private.record_anonymous_user_deleted(uuid) returns void, 0019)
create or replace function public.worker_record_anonymous_user_deleted(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  perform private.record_anonymous_user_deleted(p_user_id);
end $$;
revoke all on function public.worker_record_anonymous_user_deleted(uuid) from public, anon, authenticated;
grant execute on function public.worker_record_anonymous_user_deleted(uuid) to service_role;
comment on function public.worker_record_anonymous_user_deleted(uuid) is 'Service-role wrapper for private.record_anonymous_user_deleted(uuid) (dequeue plus audit row). Called by the due-worker Edge Function.';

-- 5. due-worker: list_stale_staging_objects (private.list_stale_staging_objects(interval) returns table (name text, bucket_id text), 0019)
create or replace function public.worker_list_stale_staging_objects(p_older_than interval default interval '24 hours')
returns table (name text, bucket_id text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return query select * from private.list_stale_staging_objects(p_older_than);
end $$;
revoke all on function public.worker_list_stale_staging_objects(interval) from public, anon, authenticated;
grant execute on function public.worker_list_stale_staging_objects(interval) to service_role;
comment on function public.worker_list_stale_staging_objects(interval) is 'Service-role wrapper for private.list_stale_staging_objects(interval). Called by the due-worker Edge Function.';

-- 6. due-worker: list_orphan_media_objects (private.list_orphan_media_objects(interval) returns table (name text, bucket_id text), 0019)
create or replace function public.worker_list_orphan_media_objects(p_older_than interval default interval '1 hour')
returns table (name text, bucket_id text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return query select * from private.list_orphan_media_objects(p_older_than);
end $$;
revoke all on function public.worker_list_orphan_media_objects(interval) from public, anon, authenticated;
grant execute on function public.worker_list_orphan_media_objects(interval) to service_role;
comment on function public.worker_list_orphan_media_objects(interval) is 'Service-role wrapper for private.list_orphan_media_objects(interval). Called by the due-worker Edge Function.';

-- 7. ai-worker: claim_ai_jobs (private.claim_ai_jobs(int) returns setof public.ai_jobs, 0026)
create or replace function public.worker_claim_ai_jobs(p_limit int default 10)
returns setof public.ai_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return query select * from private.claim_ai_jobs(p_limit);
end $$;
revoke all on function public.worker_claim_ai_jobs(int) from public, anon, authenticated;
grant execute on function public.worker_claim_ai_jobs(int) to service_role;
comment on function public.worker_claim_ai_jobs(int) is 'Service-role wrapper for private.claim_ai_jobs(int). Called by the ai-worker Edge Function (AI_ENABLED stays false).';

-- 8. ai-worker: ai_reserve (private.ai_reserve(uuid, int, int) returns boolean, 0026)
create or replace function public.worker_ai_reserve(p_user uuid, p_global_limit int, p_user_limit int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return private.ai_reserve(p_user, p_global_limit, p_user_limit);
end $$;
revoke all on function public.worker_ai_reserve(uuid, int, int) from public, anon, authenticated;
grant execute on function public.worker_ai_reserve(uuid, int, int) to service_role;
comment on function public.worker_ai_reserve(uuid, int, int) is 'Service-role wrapper for private.ai_reserve(uuid, int, int) (atomic daily AI quota reservation). Called by the ai-worker Edge Function.';

-- 9. keepalive (app.keepalive() returns jsonb, 0019)
create or replace function public.worker_keepalive()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return app.keepalive();
end $$;
revoke all on function public.worker_keepalive() from public, anon, authenticated;
grant execute on function public.worker_keepalive() to service_role;
comment on function public.worker_keepalive() is 'Service-role wrapper for app.keepalive() (read-only server time). Called by the keepalive Edge Function.';

-- 10. finalize-media: finalize_precheck (private.finalize_precheck(uuid, uuid, text) returns jsonb, 0012)
create or replace function public.worker_finalize_precheck(p_uploader uuid, p_contribution_id uuid, p_staging_path text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return private.finalize_precheck(p_uploader, p_contribution_id, p_staging_path);
end $$;
revoke all on function public.worker_finalize_precheck(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.worker_finalize_precheck(uuid, uuid, text) to service_role;
comment on function public.worker_finalize_precheck(uuid, uuid, text) is 'Service-role wrapper for private.finalize_precheck(uuid, uuid, text). Called by the finalize-media Edge Function (MEDIA_UPLOADS_ENABLED stays false; the internal function still refuses while uploads are disabled).';

-- 11. finalize-media: finalize_media_asset (private.finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text) returns jsonb, 0012)
create or replace function public.worker_finalize_media_asset(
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
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;
  return private.finalize_media_asset(p_uploader, p_contribution_id, p_staging_path, p_final_path, p_mime, p_size, p_width, p_height, p_checksum);
end $$;
revoke all on function public.worker_finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text) from public, anon, authenticated;
grant execute on function public.worker_finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text) to service_role;
comment on function public.worker_finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text) is 'Service-role wrapper for private.finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text). Called by the finalize-media Edge Function (MEDIA_UPLOADS_ENABLED stays false).';

-- 12. fetch-source-metadata: narrow audit wrapper (app.audit(text, text, uuid, jsonb, text, uuid), 0001; Req 11.23)
-- Not a passthrough: fixed action prefix and target_type, actor_kind 'system', allow-listed outcome and metadata keys, bounded size.
create or replace function public.worker_audit_source_fetch(p_source_card_id uuid, p_outcome text, p_metadata jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb := coalesce(p_metadata, '{}'::jsonb);
  v_sandbox uuid;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'worker_only'));
  end if;

  if p_source_card_id is null then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('p_source_card_id', 'required')));
  end if;

  if p_outcome is null or p_outcome <> all (array['network_error']) then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('p_outcome', 'unknown')));
  end if;

  if jsonb_typeof(v_meta) <> 'object' or length(v_meta::text) > 1024 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('p_metadata', 'must be a JSON object of at most 1024 characters')));
  end if;

  if exists (select 1 from jsonb_object_keys(v_meta) as k(key) where k.key <> all (array['category', 'scheme', 'hostname', 'at'])) then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('p_metadata', 'unknown key')));
  end if;

  select s.sandbox_id into v_sandbox from public.source_cards s where s.id = p_source_card_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('source_card_id', p_source_card_id));
  end if;

  perform app.audit('source_metadata.' || p_outcome, 'source_cards', p_source_card_id, v_meta, 'system', v_sandbox);
end $$;
revoke all on function public.worker_audit_source_fetch(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.worker_audit_source_fetch(uuid, text, jsonb) to service_role;
comment on function public.worker_audit_source_fetch(uuid, text, jsonb) is 'Service-role audit writer for fetch-source-metadata: action source_metadata.<outcome>, target_type source_cards, actor_kind system; outcome, metadata keys and size are allow-listed. Calls app.audit only.';

-- ROLLBACK (not executed; the Edge Functions must be reverted first):
--   drop function if exists public.worker_audit_source_fetch(uuid, text, jsonb);
--   drop function if exists public.worker_finalize_media_asset(uuid, uuid, text, text, text, int, int, int, text);
--   drop function if exists public.worker_finalize_precheck(uuid, uuid, text);
--   drop function if exists public.worker_keepalive();
--   drop function if exists public.worker_ai_reserve(uuid, int, int);
--   drop function if exists public.worker_claim_ai_jobs(int);
--   drop function if exists public.worker_list_orphan_media_objects(interval);
--   drop function if exists public.worker_list_stale_staging_objects(interval);
--   drop function if exists public.worker_record_anonymous_user_deleted(uuid);
--   drop function if exists public.worker_list_expired_anonymous_users(int);
--   drop function if exists public.worker_process_due_sandboxes(int);
--   drop function if exists public.worker_process_due_transitions(int);
