-- Migration: 0028_demo_sandbox_rpcs.sql
-- Purpose: Demo sandbox RPCs, template cloning, materialization, fast-forward, reset, and simulated actions (Task 29.2, 29.3)
-- Requirements: 20.6, 20.7, 20.8, 20.10, 20.11, 20.12, 20.13, 20.14, 20.15, 20.16, 20.17, 20.18, 20.19, 20.22, 20.23, 20.24, 20.25, 20.26, 20.27, 20.28, 20.29, 20.30, 20.31, 20.32, 21.12
-- Rollback: drop function if exists public.get_demo_session(uuid); drop function if exists public.demo_simulate_vote(uuid, uuid, uuid, text); drop function if exists public.demo_simulate_accept(uuid, uuid); drop function if exists public.demo_reset(uuid); drop function if exists public.demo_fast_forward(uuid, timestamptz); drop function if exists public.demo_start(); drop function if exists app.clone_template_into_sandbox(uuid); drop function if exists app.clone_event_id(uuid, uuid); drop function if exists app.clone_user_id(uuid, uuid, uuid); drop function if exists app.clone_id(uuid, uuid); drop function if exists app.materialize_sandbox(uuid); drop function if exists app.sandbox_ff_limit(uuid);
--
-- Remediation 2026-11-22 (KH-1..KH-4), owner-approved direction (docs/reports/KIRO_HANDOFF_RECONCILIATION.md section 5):
--  * KH-1: this file no longer redefines private.enable_exception. The single definition (0006) stores pg_current_xact_id() (xid8); the txid_current() bigint insert is gone.
--  * KH-2: no 'sandbox_reset' exception kind and no redefinition of app.guard_append_only (the 0006 version stays: DELETE of an append-only row only under the
--    worker-only sandbox_purge token). No RPC in this file deletes anything or enables sandbox_purge. A user may REQUEST a reset or a restart; only the trusted worker
--    (private.process_due_sandboxes, service_role) deletes sandbox rows.
--  * KH-3: demo_reset retires the old sandbox and creates a NEW sandbox for the same owner (same created_at and expires_at, template clock), then clones the template
--    through app.clone_template_into_sandbox in the SAME transaction. Any failure raises and rolls everything back: the old sandbox stays active, no empty sandbox exists.
--  * KH-4: expired sandboxes are denied immediately (expires_at checks in app.require_demo_operator, app.owns_active_sandbox and the RLS policy). demo_start retires the
--    caller's expired sandbox (UPDATE retired_at, never a delete) so the partial unique index (0002) admits a new sandbox; the 200 cap counts only active
--    (expires_at > now() and retired_at is null) sandboxes; the 24 h expiry is unchanged. The worker deletes expired and retired rows later.
--  * Client consequence (client step, not here): demo_reset returns a NEW sandbox_id (previous_sandbox_id is the retired one); the client must switch to it.
--    demo_fast_forward, demo_simulate_accept, demo_simulate_vote and app.sandbox_ff_limit take p_sandbox_id and work unchanged with the new id; they refuse the retired id.
--  * Follow-up 2026-11-22 (KH-9): the clone is rewritten against the real schema (0002, 0003, 0020, 0026) with derived keys (app.clone_id) and operator/event
--    remapping (app.clone_user_id, app.clone_event_id; personas are shared showcase-scope profiles and are not cloned); see the comment above app.clone_template_into_sandbox for the cloned and the not-cloned tables. demo_simulate_accept and
--    demo_simulate_vote used columns that do not exist (invitations.accepted_at, capsule_members.is_accepted/joined_at, vote text YES/NO against enum ACCEPT/REJECT, no capsule_id on
--    the vote); they now write the real columns. A repeated simulated vote is ignored (on conflict do nothing) because early_open_votes is append-only.
--  * Follow-up 2026-11-22 (KH-6): adds public.get_demo_session(p_sandbox_id) (section 9), the narrow read RPC behind the demo dashboard loaders; no column grant was added.
--  * Req 20.16 note: "restore the records and the Demo_Clock of the Demo_Operator's own Demo_Sandbox" is met by an equivalent sandbox of the same owner with the same
--    created_at/expires_at (no expiry extension); its id changes. The design rows for demo_start/demo_reset still describe deletion and must be updated (owner/design step).

-- 1. Template clone: app.clone_template_into_sandbox (Req 20.7, 20.8, 20.16). Internal; no API grant.
-- Follow-up 2026-11-22 (KH-9): every column list below matches the real tables (0002, 0003, 0020, 0026). New primary keys are DERIVED, not generated: app.clone_id(old, sandbox)
-- is a pure function of the template id and the sandbox id, so every foreign key between cloned rows (capsule, contribution, invitation, request, event) is remapped
-- consistently without a mapping table. References to the template operator placeholder become auth.uid(); every other profile reference is kept: personas are SHARED
-- persona profiles (scope showcase, design: persona IDs unchanged), so no persona row is cloned (app.clone_user_id); template events are remapped to the sandbox events
-- (app.clone_event_id), other event references are kept.
--   Cloned: events, event_records, capsules, capsule_contract_versions, contract_acceptances, invitations, capsule_members, capsule_roster_snapshots,
--   early_open_requests, early_open_votes, capsule_contributions, contribution_payloads, contribution_reflections, then_now_presentations.
--   NOT cloned (no template data today; each needs a design decision): media_assets (storage objects and the unique storage_path), notifications (generated at runtime),
--   event_posts, event_sources, event_follows, source_cards (capsule_contributions.source_item_* and event_records.saved_from_post_id are therefore set to null), AI tables,
--   reports, annual records.
-- The sandbox_clone token window covers all inserts. Order: events, capsules, contract versions, acceptances, invitations, members, roster snapshots, early-open
-- requests and votes, contributions, payloads, reflections, presentations. The commit-time roster check (tt50) therefore sees a complete, consistent set: snapshot rows are the
-- template rows verbatim (frozen_at = sealed_at, one per member).
create or replace function app.clone_id(p_old uuid, p_sandbox_id uuid)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p_old is null then null else md5(p_old::text || ':' || p_sandbox_id::text)::uuid end
$$;

revoke all on function app.clone_id(uuid, uuid) from public, anon, authenticated, service_role;
comment on function app.clone_id(uuid, uuid) is 'Deterministic new primary key of a template row inside a sandbox (md5 of old id and sandbox id as uuid). Internal clone helper; no API role has EXECUTE.';

create or replace function app.clone_user_id(p_old uuid, p_placeholder uuid, p_operator uuid)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p_old is not null and p_old = p_placeholder then p_operator else p_old end
$$;

revoke all on function app.clone_user_id(uuid, uuid, uuid) from public, anon, authenticated, service_role;
comment on function app.clone_user_id(uuid, uuid, uuid) is 'Maps the template operator placeholder to the operator; every other profile reference (shared personas) is kept. Internal clone helper; no API role has EXECUTE.';
create or replace function app.clone_event_id(p_old uuid, p_sandbox_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_old is null then null
    when exists (select 1 from public.events e where e.id = p_old and e.demo_scope = 'template'::app.demo_scope) then app.clone_id(p_old, p_sandbox_id)
    else p_old
  end
$$;

revoke all on function app.clone_event_id(uuid, uuid) from public, anon, authenticated, service_role;
comment on function app.clone_event_id(uuid, uuid) is 'Maps a template event reference to the sandbox event; other events are kept. Internal clone helper; no API role has EXECUTE.';

-- Clones the template records into the given sandbox. The sandbox must be the caller's ACTIVE sandbox (private.enable_exception checks app.owns_active_sandbox),
-- so a retired old sandbox must be retired BEFORE the new one is cloned (partial unique index, 0002).
create or replace function app.clone_template_into_sandbox(p_sandbox_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tmpl public.demo_templates;
  v_ph uuid;
  v_uid uuid := auth.uid();
  v_sfx text := substr(replace(p_sandbox_id::text, '-', ''), 1, 8);
begin
  if v_uid is null then
    perform app.fail('TT_SIGN_IN_REQUIRED', '{}'::jsonb);
  end if;

  select t.* into v_tmpl
  from public.demo_templates t
  join public.demo_sandboxes s on s.template_id = t.id
  where s.id = p_sandbox_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'template_not_found'));
  end if;
  v_ph := v_tmpl.operator_placeholder_id;

  perform private.enable_exception('sandbox_clone', p_sandbox_id);

  -- Events (before capsules: capsules, contract versions and contributions may reference them). The slug is unique, so it carries the sandbox suffix.
  insert into public.events (id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, status, outcome_summary, snapshot_phase, created_at, demo_scope, sandbox_id)
  select app.clone_id(e.id, p_sandbox_id), left(e.slug, 91) || '-' || v_sfx, e.title, e.category, e.starts_at, e.ends_at, e.prediction_cutoff_at, e.status,
         e.outcome_summary, e.snapshot_phase, e.created_at, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.events e
  where e.demo_scope = 'template'::app.demo_scope;

  update public.events c
  set parent_event_id = app.clone_id(t.parent_event_id, p_sandbox_id)
  from public.events t
  where t.demo_scope = 'template'::app.demo_scope
    and t.parent_event_id is not null
    and exists (select 1 from public.events pe where pe.id = t.parent_event_id and pe.demo_scope = 'template'::app.demo_scope)
    and c.id = app.clone_id(t.id, p_sandbox_id);

  insert into public.event_records (id, event_id, author_id, kind, prediction_subkind, body, created_at, edited_at, ai_status, moderation_state, demo_scope, sandbox_id, snapshot_phase)
  select app.clone_id(r.id, p_sandbox_id), app.clone_id(r.event_id, p_sandbox_id), app.clone_user_id(r.author_id, v_ph, v_uid), r.kind, r.prediction_subkind,
         r.body, r.created_at, r.edited_at, r.ai_status, r.moderation_state, 'sandbox'::app.demo_scope, p_sandbox_id, r.snapshot_phase
  from public.event_records r
  where r.demo_scope = 'template'::app.demo_scope;

  -- Capsules (parents of everything below). showcase_group_key and snapshot_label are showcase-only and stay null.
  insert into public.capsules (
    id, kind, owner_id, title, description, status, visibility, filling_window, opening_horizon, draft_allowed_types, draft_event_id, event_id,
    filling_started_at, sealing_deadline, sealed_at, opens_at, initial_opens_at, opened_at, cancelled_at, in_force_version, public_release_checked_at,
    created_at, demo_scope, sandbox_id
  )
  select app.clone_id(c.id, p_sandbox_id), c.kind, app.clone_user_id(c.owner_id, v_ph, v_uid), c.title, c.description, c.status, c.visibility,
         c.filling_window, c.opening_horizon, c.draft_allowed_types, app.clone_event_id(c.draft_event_id, p_sandbox_id), app.clone_event_id(c.event_id, p_sandbox_id),
         c.filling_started_at, c.sealing_deadline, c.sealed_at, c.opens_at, c.initial_opens_at, c.opened_at, c.cancelled_at, c.in_force_version,
         c.public_release_checked_at, c.created_at, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.capsules c
  where c.demo_scope = 'template'::app.demo_scope;

  -- Contract versions: primary key (capsule_id, version_no). canonical_text and canonical_sha256 are copied verbatim (trigger tt10_contract_canonical_guard recomputes
  -- and compares them); only when the version links an event is the text recomputed, because the linked event id is remapped and is part of the canonical text.
  insert into public.capsule_contract_versions (
    capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types, linked_event_id,
    proposed_by, created_at, demo_scope, sandbox_id
  )
  select app.clone_id(v.capsule_id, p_sandbox_id), v.version_no, ct.txt,
         case when v.linked_event_id is null then v.canonical_sha256 else sha256(convert_to(ct.txt, 'UTF8')) end,
         v.filling_window, v.sealing_deadline, v.opening_horizon, v.visibility, v.allowed_types, app.clone_event_id(v.linked_event_id, p_sandbox_id),
         app.clone_user_id(v.proposed_by, v_ph, v_uid), v.created_at, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.capsule_contract_versions v
  cross join lateral (
    select case when v.linked_event_id is null then v.canonical_text
                else app.contract_canonical_text(v.version_no, v.filling_window, v.sealing_deadline, v.opening_horizon, v.visibility, v.allowed_types,
                                                 app.clone_event_id(v.linked_event_id, p_sandbox_id)) end as txt
  ) ct
  where v.demo_scope = 'template'::app.demo_scope;

  -- Contract acceptances: primary key (capsule_id, version_no, user_id), foreign key to the contract version.
  insert into public.contract_acceptances (capsule_id, version_no, user_id, accepted_at, simulated, demo_scope, sandbox_id)
  select app.clone_id(a.capsule_id, p_sandbox_id), a.version_no, app.clone_user_id(a.user_id, v_ph, v_uid), a.accepted_at, a.simulated,
         'sandbox'::app.demo_scope, p_sandbox_id
  from public.contract_acceptances a
  where a.demo_scope = 'template'::app.demo_scope;

  -- Invitations (before members: capsule_members.invitation_id references them).
  insert into public.invitations (id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, responded_at, accepted_version, simulated, demo_scope, sandbox_id)
  select app.clone_id(i.id, p_sandbox_id), app.clone_id(i.capsule_id, p_sandbox_id), app.clone_user_id(i.invitee_id, v_ph, v_uid),
         app.clone_user_id(i.inviter_id, v_ph, v_uid), i.status, i.created_at, i.expires_at, i.responded_at, i.accepted_version, i.simulated,
         'sandbox'::app.demo_scope, p_sandbox_id
  from public.invitations i
  where i.demo_scope = 'template'::app.demo_scope;

  -- Members (before roster snapshots).
  insert into public.capsule_members (capsule_id, user_id, accepted_version, accepted_at, is_creator, invitation_id, demo_scope, sandbox_id)
  select app.clone_id(m.capsule_id, p_sandbox_id), app.clone_user_id(m.user_id, v_ph, v_uid), m.accepted_version, m.accepted_at, m.is_creator,
         app.clone_id(m.invitation_id, p_sandbox_id), 'sandbox'::app.demo_scope, p_sandbox_id
  from public.capsule_members m
  where m.demo_scope = 'template'::app.demo_scope;

  -- Roster snapshots: verbatim (frozen_at = sealed_at, one per member); completeness is verified at commit by the tt50 constraint triggers.
  insert into public.capsule_roster_snapshots (capsule_id, user_id, frozen_at, demo_scope, sandbox_id)
  select app.clone_id(s.capsule_id, p_sandbox_id), app.clone_user_id(s.user_id, v_ph, v_uid), s.frozen_at, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.capsule_roster_snapshots s
  where s.demo_scope = 'template'::app.demo_scope;

  -- Early-open requests and votes (votes: primary key (request_id, voter_id)).
  insert into public.early_open_requests (id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, closed_at, demo_scope, sandbox_id)
  select app.clone_id(r.id, p_sandbox_id), app.clone_id(r.capsule_id, p_sandbox_id), app.clone_user_id(r.requested_by, v_ph, v_uid), r.proposed_open_at,
         r.status, r.created_at, r.expires_at, r.closed_at, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.early_open_requests r
  where r.demo_scope = 'template'::app.demo_scope;

  insert into public.early_open_votes (request_id, capsule_id, voter_id, decision, voted_at, simulated, demo_scope, sandbox_id)
  select app.clone_id(v.request_id, p_sandbox_id), app.clone_id(v.capsule_id, p_sandbox_id), app.clone_user_id(v.voter_id, v_ph, v_uid), v.decision,
         v.voted_at, v.simulated, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.early_open_votes v
  where v.demo_scope = 'template'::app.demo_scope;

  -- Contributions (metadata) before payloads. source_item_type/source_item_id stay null (source cards are not cloned; the table check needs both or neither).
  insert into public.capsule_contributions (
    id, capsule_id, author_id, content_type, created_at, publish_publicly, ai_processing_consent, event_id, content_check_status, ai_status, moderation_state,
    demo_scope, sandbox_id
  )
  select app.clone_id(k.id, p_sandbox_id), app.clone_id(k.capsule_id, p_sandbox_id), app.clone_user_id(k.author_id, v_ph, v_uid), k.content_type,
         k.created_at, k.publish_publicly, k.ai_processing_consent, app.clone_event_id(k.event_id, p_sandbox_id), k.content_check_status, k.ai_status,
         k.moderation_state, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.capsule_contributions k
  where k.demo_scope = 'template'::app.demo_scope;

  -- Payloads: payload_sha256 is NOT NULL and is recomputed by the tt40 payload_hash trigger; the template value is copied.
  insert into public.contribution_payloads (contribution_id, body_text, video_url, image_description, payload_sha256, updated_at, demo_scope, sandbox_id)
  select app.clone_id(p.contribution_id, p_sandbox_id), p.body_text, p.video_url, p.image_description, p.payload_sha256, p.updated_at, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.contribution_payloads p
  where p.demo_scope = 'template'::app.demo_scope;

  insert into public.contribution_reflections (id, contribution_id, author_id, body, created_at, moderation_state, demo_scope, sandbox_id)
  select app.clone_id(r.id, p_sandbox_id), app.clone_id(r.contribution_id, p_sandbox_id), app.clone_user_id(r.author_id, v_ph, v_uid), r.body,
         r.created_at, r.moderation_state, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.contribution_reflections r
  where r.demo_scope = 'template'::app.demo_scope;

  -- Then_vs_Now presentations (0026): unique (contribution_id, prompt_version). The jsonb sections are copied verbatim.
  insert into public.then_now_presentations (
    id, contribution_id, known_then, happened_later, bigger_picture, perspectives, outcome, status, prompt_version, model, generated_at, is_demo_content,
    demo_scope, sandbox_id
  )
  select app.clone_id(t.id, p_sandbox_id), app.clone_id(t.contribution_id, p_sandbox_id), t.known_then, t.happened_later, t.bigger_picture, t.perspectives, t.outcome,
         t.status, t.prompt_version, t.model, t.generated_at, t.is_demo_content, 'sandbox'::app.demo_scope, p_sandbox_id
  from public.then_now_presentations t
  where t.demo_scope = 'template'::app.demo_scope;

  perform private.disable_exception('sandbox_clone', p_sandbox_id);
end $$;

revoke all on function app.clone_template_into_sandbox(uuid) from public, anon, authenticated, service_role;
comment on function app.clone_template_into_sandbox(uuid) is 'Clones the template records into the caller''s active sandbox under the sandbox_clone token (keys remapped with app.clone_id; personas are shared and not cloned). Internal; called only by demo_start and demo_reset; no API role has EXECUTE.';

-- 2. Fast-forward bound calculator: app.sandbox_ff_limit (Req 20.12, 20.13)
create or replace function app.sandbox_ff_limit(p_sandbox_id uuid)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_max_capsule timestamptz;
  v_max_event timestamptz;
begin
  select max(c.opens_at) into v_max_capsule
  from public.capsules c
  where c.sandbox_id = p_sandbox_id and c.demo_scope = 'sandbox';

  select max(e.ends_at + interval '24 hours') into v_max_event
  from public.events e
  where e.sandbox_id = p_sandbox_id and e.demo_scope = 'sandbox';

  if v_max_capsule is null and v_max_event is null then
    return now() + interval '30 days';
  end if;

  return greatest(coalesce(v_max_capsule, v_max_event), coalesce(v_max_event, v_max_capsule));
end $$;

revoke all on function app.sandbox_ff_limit(uuid) from public, anon, authenticated;
grant execute on function app.sandbox_ff_limit(uuid) to anon, authenticated;

-- 3. Synchronous Sandbox Materialization: app.materialize_sandbox (Req 20.11, 20.15)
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
begin
  select * into s from public.demo_sandboxes where id = p_sandbox_id;
  if not found then
    return;
  end if;

  -- 1. Advance capsules past deadlines / openings using Demo Clock
  for v_cap in
    select id, kind, status, sealing_deadline, opens_at
    from public.capsules
    where sandbox_id = p_sandbox_id and demo_scope = 'sandbox'
  loop
    -- Sealing transition
    if v_cap.status = 'FILLING' and v_cap.sealing_deadline <= s.clock_at then
      update public.capsules
      set status = 'SEALED',
          sealed_at = v_cap.sealing_deadline
      where id = v_cap.id;
    end if;

    -- Opening transition
    if v_cap.status = 'SEALED' and v_cap.opens_at <= s.clock_at then
      update public.capsules
      set status = 'OPENED',
          opened_at = s.clock_at,
          public_release_checked_at = s.clock_at
      where id = v_cap.id;
    end if;
  end loop;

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

-- 4. RPC: demo_start (Req 20.7, 20.8, 20.22, 20.23, 20.24)
create or replace function public.demo_start()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing record;
  v_active_count int;
  v_tmpl public.demo_templates;
  v_new_id uuid := gen_random_uuid();
begin
  -- 1. Serialized creation advisory lock (Req 20.24)
  perform pg_advisory_xact_lock(hashtext('thentide.demo_sandbox.create'));

  -- 2. Authentication check: registered full user or anonymous session
  if auth.uid() is null then
    perform app.fail('TT_SIGN_IN_REQUIRED', '{}'::jsonb);
  end if;

  -- 3. Return existing active sandbox if present (Req 20.22): unexpired and unretired
  select id, clock_at, expires_at into v_existing
  from public.demo_sandboxes
  where owner_id = auth.uid() and retired_at is null and expires_at > now();
  if found then
    return jsonb_build_object(
      'sandbox_id', v_existing.id,
      'clock_at', v_existing.clock_at,
      'expires_at', v_existing.expires_at,
      'reused', true
    );
  end if;

  -- 4. Capacity limit: 200 active sandboxes (Req 20.23, 20.24); retired and expired rows do not count
  select count(*) into v_active_count
  from public.demo_sandboxes
  where expires_at > now() and retired_at is null;
  if v_active_count >= 200 then
    perform app.fail('TT_DEMO_CAPACITY', jsonb_build_object('active', v_active_count, 'cap', 200));
  end if;

  -- 5. Retire the caller's own expired sandbox (UPDATE only, no deletion and no purge token: the trusted worker deletes it later).
  --    Required so the partial unique index demo_one_active_per_owner (retired_at is null) admits the new row.
  update public.demo_sandboxes
  set retired_at = now()
  where owner_id = auth.uid() and retired_at is null and expires_at <= now();

  -- 6. Ensure anonymous identity has a demo_operator profile (design line 2872)
  insert into public.profiles (id, auth_user_id, kind, handle, display_name, bio)
  values (
    auth.uid(),
    auth.uid(),
    'demo_operator'::app.profile_kind,
    'demo_' || substring(auth.uid()::text, 1, 8),
    'Demo Operator',
    'Interactive trial operator session.'
  )
  on conflict (id) do nothing;

  -- 7. Load active template
  select * into v_tmpl from public.demo_templates where id = 'thentide-v1' and is_active = true;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'template_not_found'));
  end if;

  -- 8. Insert new sandbox
  insert into public.demo_sandboxes (
    id, owner_id, template_id, clock_at, created_at, expires_at
  ) values (
    v_new_id, auth.uid(), v_tmpl.id, v_tmpl.initial_clock_at, now(), now() + interval '24 hours'
  );

  -- 9. Clone template data in FK order under the sandbox_clone token (Req 20.7, 20.8); a failure rolls back the whole call
  perform app.clone_template_into_sandbox(v_new_id);

  return jsonb_build_object(
    'sandbox_id', v_new_id,
    'clock_at', v_tmpl.initial_clock_at,
    'expires_at', now() + interval '24 hours',
    'reused', false
  );
end $$;

revoke all on function public.demo_start() from public, anon, authenticated;
grant execute on function public.demo_start() to anon, authenticated;

-- 5. RPC: demo_fast_forward (Req 20.12, 20.13, 20.14, 20.15)
create or replace function public.demo_fast_forward(
  p_sandbox_id uuid,
  p_target timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.demo_sandboxes;
  v_limit timestamptz;
begin
  -- 1. Operator ownership check (Req 20.9)
  perform app.require_demo_operator(p_sandbox_id);

  select * into s from public.demo_sandboxes where id = p_sandbox_id for update;
  if not found then
    perform app.fail('TT_DEMO_NOT_OWNER', '{}'::jsonb);
  end if;

  v_limit := app.sandbox_ff_limit(p_sandbox_id);

  -- 2. Target validation: later than current clock and within limit (Req 20.12, 20.13)
  if p_target <= s.clock_at or p_target > v_limit then
    perform app.fail('TT_DEMO_TARGET_INVALID', jsonb_build_object(
      'current_clock', s.clock_at,
      'target', p_target,
      'limit', v_limit
    ));
  end if;

  -- 3. Advance Demo Clock
  update public.demo_sandboxes
  set clock_at = p_target
  where id = p_sandbox_id;

  -- 4. Materialize transitions synchronously (Req 20.15)
  perform app.materialize_sandbox(p_sandbox_id);

  return jsonb_build_object('success', true, 'clock_at', p_target);
end $$;

revoke all on function public.demo_fast_forward(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.demo_fast_forward(uuid, timestamptz) to anon, authenticated;

-- 6. RPC: demo_reset (Req 20.16). Retire the old sandbox, create an equivalent NEW sandbox and clone, all in one transaction.
-- Never deletes and never enables sandbox_purge. The old sandbox and its rows are deleted later by the trusted worker.
create or replace function public.demo_reset(p_sandbox_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.demo_sandboxes;
  v_tmpl public.demo_templates;
  v_new_id uuid := gen_random_uuid();
begin
  -- 1. Operator check (owner, unexpired, unretired)
  perform app.require_demo_operator(p_sandbox_id);

  select * into s from public.demo_sandboxes where id = p_sandbox_id for update;
  if not found or s.retired_at is not null or s.expires_at <= now() then
    -- re-check after the row lock: a concurrent reset may have retired it
    perform app.fail('TT_DEMO_NOT_OWNER', '{}'::jsonb);
  end if;

  select * into v_tmpl from public.demo_templates where id = s.template_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'template_not_found'));
  end if;

  -- 2. Retire the old sandbox FIRST (partial unique index: one unretired row per owner; the clone token needs the new row to be the active one)
  update public.demo_sandboxes
  set retired_at = now()
  where id = p_sandbox_id;

  -- 3. New sandbox for the same owner: created_at and expires_at copied (no expiry extension), Demo_Clock = template initial clock
  insert into public.demo_sandboxes (id, owner_id, template_id, clock_at, created_at, expires_at)
  values (v_new_id, s.owner_id, s.template_id, v_tmpl.initial_clock_at, s.created_at, s.expires_at);

  -- 4. Clone the template into the new sandbox; any failure raises and rolls back the retirement and the insert (old sandbox stays active)
  perform app.clone_template_into_sandbox(v_new_id);

  return jsonb_build_object(
    'success', true,
    'sandbox_id', v_new_id,
    'clock_at', v_tmpl.initial_clock_at,
    'expires_at', s.expires_at,
    'previous_sandbox_id', p_sandbox_id
  );
end $$;

revoke all on function public.demo_reset(uuid) from public, anon, authenticated;
grant execute on function public.demo_reset(uuid) to anon, authenticated;

-- 7. RPC: demo_simulate_accept (Req 20.17, 20.18, 20.19)
create or replace function public.demo_simulate_accept(
  p_sandbox_id uuid,
  p_invitation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.demo_sandboxes;
  inv public.invitations;
  prof public.profiles;
  v_now timestamptz;
  v_version int;
begin
  perform app.require_demo_operator(p_sandbox_id);

  select * into s from public.demo_sandboxes where id = p_sandbox_id;
  v_now := s.clock_at;

  select * into inv from public.invitations
  where id = p_invitation_id and sandbox_id = p_sandbox_id and status = 'INVITED' for update;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'invitation_not_found'));
  end if;

  select * into prof from public.profiles where id = inv.invitee_id;
  if not found or prof.kind <> 'demo_persona' then
    perform app.fail('TT_DEMO_NOT_PERSONA', jsonb_build_object('invitee_id', inv.invitee_id));
  end if;

  -- Accept invitation
  select coalesce(c.in_force_version, 1) into v_version from public.capsules c where c.id = inv.capsule_id;

  update public.invitations
  set status = 'ACCEPTED'::app.invitation_status,
      responded_at = v_now,
      accepted_version = v_version,
      simulated = true
  where id = inv.id;

  -- Add to capsule members
  insert into public.capsule_members (
    capsule_id, user_id, accepted_version, accepted_at, is_creator, invitation_id, demo_scope, sandbox_id
  ) values (
    inv.capsule_id, inv.invitee_id, v_version, v_now, false, inv.id, 'sandbox', p_sandbox_id
  ) on conflict (capsule_id, user_id) do nothing;

  -- Record the simulated acceptance of the in-force version
  insert into public.contract_acceptances (
    capsule_id, version_no, user_id, accepted_at, simulated, demo_scope, sandbox_id
  ) values (
    inv.capsule_id, v_version, inv.invitee_id, v_now, true, 'sandbox', p_sandbox_id
  ) on conflict do nothing;

  return jsonb_build_object('success', true, 'simulated', true);
end $$;

revoke all on function public.demo_simulate_accept(uuid, uuid) from public, anon, authenticated;
grant execute on function public.demo_simulate_accept(uuid, uuid) to anon, authenticated;

-- 8. RPC: demo_simulate_vote (Req 20.17, 20.18, 20.19)
create or replace function public.demo_simulate_vote(
  p_sandbox_id uuid,
  p_request_id uuid,
  p_persona_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.demo_sandboxes;
  r public.early_open_requests;
  prof public.profiles;
  v_dec app.vote_decision;
  v_now timestamptz;
begin
  perform app.require_demo_operator(p_sandbox_id);

  select * into s from public.demo_sandboxes where id = p_sandbox_id;
  v_now := s.clock_at;

  select * into prof from public.profiles where id = p_persona_id;
  if not found or prof.kind <> 'demo_persona' then
    perform app.fail('TT_DEMO_NOT_PERSONA', jsonb_build_object('persona_id', p_persona_id));
  end if;

  select * into r from public.early_open_requests
  where id = p_request_id and sandbox_id = p_sandbox_id and status = 'PENDING' for update;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'request_not_found'));
  end if;

  -- The enum app.vote_decision is ACCEPT/REJECT; YES and NO are accepted as aliases.
  v_dec := case upper(coalesce(p_decision, ''))
             when 'ACCEPT' then 'ACCEPT'::app.vote_decision
             when 'YES' then 'ACCEPT'::app.vote_decision
             when 'REJECT' then 'REJECT'::app.vote_decision
             when 'NO' then 'REJECT'::app.vote_decision
             else null
           end;
  if v_dec is null then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'decision'));
  end if;

  -- early_open_votes is append-only (no UPDATE): a repeated vote of the same persona is ignored.
  insert into public.early_open_votes (
    request_id, capsule_id, voter_id, decision, voted_at, simulated, demo_scope, sandbox_id
  ) values (
    r.id, r.capsule_id, p_persona_id, v_dec, v_now, true, 'sandbox', p_sandbox_id
  ) on conflict (request_id, voter_id) do nothing;

  return jsonb_build_object('success', true, 'simulated', true);
end $$;

revoke all on function public.demo_simulate_vote(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.demo_simulate_vote(uuid, uuid, uuid, text) to anon, authenticated;

-- 9. RPC: get_demo_session (KH-6, follow-up 2026-11-22). Narrow read RPC for the Demo_Operator dashboard.
-- Why an RPC and no new grant: 0005 deliberately grants no sandbox_id, owner_id or effective-status column on capsules and demo_sandboxes, so the client cannot
-- filter capsules by sandbox_id. The RPC runs as the owner, calls app.require_demo_operator first (owner of an ACTIVE sandbox: unexpired and unretired;
-- otherwise TT_SIGN_IN_REQUIRED or TT_DEMO_NOT_OWNER) and filters strictly by sandbox_id = p_sandbox_id and demo_scope = 'sandbox'.
-- Returns {sandbox: {id, clock_at, created_at, expires_at}, capsules: [{id, kind, title, status, sealing_deadline, opens_at}], events: [{id, slug, title,
-- starts_at, ends_at, status, phase}], invitations: [{id, capsule_id, invitee_id, invitee_name, status}] (pending, invitee is a Demo_Persona),
-- early_open_requests: [{id, capsule_id, proposed_open_at, status, pending_persona_voter_ids}] (PENDING; persona members who have not voted).
-- status and opens_at of a capsule are the EFFECTIVE values (app.capsule_state, sandbox clock); phase of an event is app.event_phase on the sandbox clock.
-- Never returned: owner or author ids, contributions, payloads, consent flags, non-persona members or invitees, votes, other sandboxes.
create or replace function public.get_demo_session(p_sandbox_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.demo_sandboxes;
  v_capsules jsonb;
  v_events jsonb;
  v_invitations jsonb;
  v_requests jsonb;
begin
  perform app.require_demo_operator(p_sandbox_id);

  select * into s from public.demo_sandboxes where id = p_sandbox_id;
  if not found then
    perform app.fail('TT_DEMO_NOT_OWNER', '{}'::jsonb);
  end if;

  -- Pending invitations of the sandbox whose invitee is a Demo_Persona (the ids demo_simulate_accept needs). Persona ids and display names only.
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', i.id,
             'capsule_id', i.capsule_id,
             'invitee_id', i.invitee_id,
             'invitee_name', p.display_name,
             'status', i.status
           ) order by i.created_at, i.id), '[]'::jsonb)
    into v_invitations
  from public.invitations i
  join public.profiles p on p.id = i.invitee_id
  where i.sandbox_id = p_sandbox_id
    and i.demo_scope = 'sandbox'::app.demo_scope
    and i.status = 'INVITED'::app.invitation_status
    and p.kind = 'demo_persona'::app.profile_kind;

  -- Open (PENDING) early-open requests of the sandbox with the Demo_Persona members who have not voted yet (the ids demo_simulate_vote needs).
  -- Never returned: the requester, votes, decisions, or any non-persona member.
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', r.id,
             'capsule_id', r.capsule_id,
             'proposed_open_at', r.proposed_open_at,
             'status', r.status,
             'pending_persona_voter_ids', (
               select coalesce(jsonb_agg(m.user_id order by m.user_id), '[]'::jsonb)
               from public.capsule_members m
               join public.profiles mp on mp.id = m.user_id
               where m.capsule_id = r.capsule_id
                 and m.sandbox_id = p_sandbox_id
                 and mp.kind = 'demo_persona'::app.profile_kind
                 and not exists (
                   select 1 from public.early_open_votes v
                   where v.request_id = r.id and v.voter_id = m.user_id
                 )
             )
           ) order by r.created_at, r.id), '[]'::jsonb)
    into v_requests
  from public.early_open_requests r
  where r.sandbox_id = p_sandbox_id
    and r.demo_scope = 'sandbox'::app.demo_scope
    and r.status = 'PENDING'::app.eor_status;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', c.id,
             'kind', c.kind,
             'title', c.title,
             'status', st.status,
             'sealing_deadline', c.sealing_deadline,
             'opens_at', st.opens_at
           ) order by c.created_at, c.id), '[]'::jsonb)
    into v_capsules
  from public.capsules c
  cross join lateral app.capsule_state(c) as st
  where c.sandbox_id = p_sandbox_id
    and c.demo_scope = 'sandbox'::app.demo_scope;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', e.id,
             'slug', e.slug,
             'title', e.title,
             'starts_at', e.starts_at,
             'ends_at', e.ends_at,
             'status', e.status,
             'phase', app.event_phase(e, s.clock_at)
           ) order by e.starts_at, e.id), '[]'::jsonb)
    into v_events
  from public.events e
  where e.sandbox_id = p_sandbox_id
    and e.demo_scope = 'sandbox'::app.demo_scope;

  return jsonb_build_object(
    'sandbox', jsonb_build_object(
      'id', s.id,
      'clock_at', s.clock_at,
      'created_at', s.created_at,
      'expires_at', s.expires_at
    ),
    'capsules', v_capsules,
    'events', v_events,
    'invitations', v_invitations,
    'early_open_requests', v_requests
  );
end $$;

revoke all on function public.get_demo_session(uuid) from public, anon, authenticated;
grant execute on function public.get_demo_session(uuid) to anon, authenticated;
comment on function public.get_demo_session(uuid) is 'Dashboard read for the owner of an active (unexpired, unretired) Demo_Sandbox: sandbox clock, capsules with effective status and opens_at, events with phase. No payloads, consent flags or owner ids. EXECUTE for anon and authenticated like the other demo RPCs; app.require_demo_operator is the gate.';
