-- Migration: 0027_moderation_reports.sql
-- Remediation 2026-11-22 (KH-11, KH-13, KH-14): app.can_read_target is no longer defined here (single definition in 0025, with events visibility taken from the 0020 events_select predicate
-- instead of the non-existent events.is_visible, and the reflection branch on contribution_reflections); the report and inspection code reads public.contribution_reflections (there is no
-- capsule_reflections table); the content_check_notice payload uses the keys allowed by app.payload_keys_allowed (target_type, target_id, capsule_id, reason).
-- Purpose: Reports, moderation actions, content checks and admin review RPCs (Tasks 27.1, 27.2, 27.3)
-- Requirements: 3.20, 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10, 19.11, 19.12, 19.13, 19.14, 19.15, 19.16, 27.18, 27.30, 27.31, 27.32, 27.33, 27.34, 27.35, 27.36, 27.37, 27.43, 27.44, 27.45
-- Rollback: drop function if exists public.admin_dismiss_report(uuid); drop function if exists public.admin_moderate(uuid, text, text); drop function if exists public.admin_authorize_media_view(uuid, uuid, text); drop function if exists public.admin_inspect_reported_contribution(uuid, text); drop function if exists public.admin_get_report_target(uuid); drop function if exists public.admin_list_reports(timestamptz, int); drop function if exists public.report_content(text, uuid, text, text); drop function if exists app.check_contribution_public_release(uuid); drop function if exists app.content_check_name(text, text, int); drop table if exists public.moderation_actions cascade; drop table if exists public.reports cascade;

-- 1. Reports Table (Req 19.1, 19.2, 19.4, 27.30, 27.31; design lines 1625-1638)
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid null references public.profiles(id),   -- null for system content-check reports (Req 19.12)
  source text not null default 'user' check (source in ('user', 'system_content_check')),
  target_type app.target_type not null,
  target_id uuid not null,
  category app.report_category not null,
  comment text not null default '' check (char_length(comment) <= 1000),   -- Req 19.3
  status app.report_status not null default 'OPEN',
  created_at timestamptz not null default now(),
  resolved_at timestamptz null,
  check ((source = 'user') = (reporter_id is not null))
);

create unique index if not exists reports_one_open on public.reports (reporter_id, target_type, target_id)
  where status = 'OPEN';  -- Req 19.4

create index if not exists reports_open_created on public.reports (created_at asc, id asc)
  where status = 'OPEN';  -- Req 19.5 review queue ordering

create index if not exists reports_reporter on public.reports (reporter_id, created_at);
create index if not exists reports_target on public.reports (target_type, target_id);

-- 2. Moderation Actions Table (Req 19.7, 19.8, 27.32, 27.33; design lines 1639-1648)
create table if not exists public.moderation_actions (         -- append-only, Admin read only (Req 27.32)
  id uuid primary key default gen_random_uuid(),
  moderator_id uuid not null references public.profiles(id),
  report_id uuid null references public.reports(id),
  target_type app.target_type not null,
  target_id uuid not null,
  action app.moderation_action not null,
  reason text not null check (char_length(reason) between 1 and 500),
  previous_state app.moderation_state not null,
  resulting_state app.moderation_state not null,
  created_at timestamptz not null default now()
);

create index if not exists moderation_actions_created on public.moderation_actions (created_at desc);
create index if not exists moderation_actions_target on public.moderation_actions (target_type, target_id);

-- 3. Row Level Security and Table Grants (Req 27.1, 27.2, 27.30, 27.31, 27.32, 27.33)
alter table public.reports enable row level security;
revoke all on table public.reports from public, anon, authenticated;
grant select on table public.reports to authenticated;

drop policy if exists reports_select on public.reports;
create policy reports_select on public.reports
  for select to authenticated
  using (reporter_id = auth.uid() or app.is_admin());

alter table public.moderation_actions enable row level security;
revoke all on table public.moderation_actions from public, anon, authenticated;
grant select on table public.moderation_actions to authenticated;

drop policy if exists moderation_actions_select_admin on public.moderation_actions;
create policy moderation_actions_select_admin on public.moderation_actions
  for select to authenticated
  using (app.is_admin());

-- 4. Content Check Functions (Req 19.11, 19.16; Task 27.3)
-- Detects disallowed URL schemes (any scheme other than http/https), length violations, and blocklist terms.
create or replace function app.content_check_name(
  p_text text,
  p_url text default null,
  p_max_len int default null
)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  -- 1. Disallowed URL schemes check (Req 19.11: any scheme other than http or https)
  if p_url is not null and btrim(p_url) <> '' then
    if p_url ~* '^\s*(javascript|data|file|blob|vbscript|ftp|about):' or p_url !~* '^\s*https?://' then
      return 'disallowed_url_scheme';
    end if;
  end if;

  if p_text is not null and btrim(p_text) <> '' then
    if p_text ~* '\m(javascript|data|file|blob|vbscript):' then
      return 'disallowed_url_scheme';
    end if;
  end if;

  -- 2. Length limits check (Req 19.11)
  if p_max_len is not null and p_text is not null then
    if char_length(p_text) > p_max_len then
      return 'length_limit_exceeded';
    end if;
  end if;

  -- 3. Admin-maintained content blocklist check (Req 19.11; public.content_blocklist)
  if p_text is not null and btrim(p_text) <> '' then
    if exists (
      select 1 from public.content_blocklist b
      where p_text ilike ('%' || b.term || '%')
    ) then
      return 'blocklist_match';
    end if;
  end if;

  if p_url is not null and btrim(p_url) <> '' then
    if exists (
      select 1 from public.content_blocklist b
      where p_url ilike ('%' || b.term || '%')
    ) then
      return 'blocklist_match';
    end if;
  end if;

  return null;
end $$;

-- Internal helper: only SECURITY DEFINER RPCs call it (they run as the owner). No API role needs EXECUTE (it reads public.content_blocklist).
revoke all on function app.content_check_name(text, text, int) from public, anon, authenticated;

-- Helper boolean content check wrapper. REPLACES app.content_check(text, text) of 0010: the old two-argument overload is dropped first, because (text, text) and
-- (text, text, int default null) side by side make every app.content_check(a) or (a, b) call fail with 'function is not unique'. Existing 1- and 2-argument callers (0022, 0025) resolve to this one.
drop function if exists app.content_check(text, text);
create or replace function app.content_check(
  p_text text,
  p_url text default null,
  p_max_len int default null
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select app.content_check_name(p_text, p_url, p_max_len) is null;
$$;

revoke all on function app.content_check(text, text, int) from public, anon, authenticated;

-- 5. Target readability dispatcher: app.can_read_target is defined ONCE, in 0025_source_cards.sql (remediation 2026-11-22, KH-13/KH-14). It keeps the Admin rule for quarantined
-- targets and the profile branch that used to be redefined here; report_content below and the 0026 AI policies call it.

-- 6. RPC: report_content (Req 19.1, 19.2, 19.3, 19.4, 19.13, 27.14)
create or replace function public.report_content(
  p_target_type text,
  p_target_id uuid,
  p_category text,
  p_comment text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author_id uuid;
  v_report_id uuid;
  v_cat app.report_category;
  v_type app.target_type;
begin
  -- 1. Full user required; anonymous sessions rejected (Req 27.14)
  perform app.require_full_user();

  -- 2. Validate category (Req 19.1, 19.3)
  if p_category not in ('harassment_abuse', 'hate_discrimination', 'privacy_violation', 'illegal_content', 'spam', 'other') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'category', 'reason', 'invalid_category'));
  end if;
  v_cat := p_category::app.report_category;

  -- 3. Validate target type
  if p_target_type not in ('contribution', 'capsule_contribution', 'event_record', 'event_post', 'source_card', 'reflection', 'profile') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'target_type', 'reason', 'invalid_target_type'));
  end if;
  if p_target_type = 'capsule_contribution' then
    v_type := 'contribution'::app.target_type;
  else
    v_type := p_target_type::app.target_type;
  end if;

  -- 4. Validate comment length <= 1000 characters (Req 19.3)
  if char_length(coalesce(p_comment, '')) > 1000 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'comment', 'reason', 'length_exceeds_1000'));
  end if;

  -- 5. Validate target readability by caller (Req 19.13: reject if not authorized to read)
  if not app.can_read_target(p_target_type, p_target_id) then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'target_not_readable'));
  end if;

  -- 6. Check author: cannot report own content (Req 19.1)
  if v_type = 'contribution' then
    select author_id into v_author_id from public.capsule_contributions where id = p_target_id;
  elsif v_type = 'event_record' then
    select author_id into v_author_id from public.event_records where id = p_target_id;
  elsif v_type = 'event_post' then
    select author_id into v_author_id from public.event_posts where id = p_target_id;
  elsif v_type = 'source_card' then
    select author_id into v_author_id from public.source_cards where id = p_target_id;
  elsif v_type = 'reflection' then
    select author_id into v_author_id from public.contribution_reflections where id = p_target_id;
  elsif v_type = 'profile' then
    v_author_id := p_target_id;
  end if;

  if v_author_id is not null and v_author_id = auth.uid() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'cannot_report_own_content'));
  end if;

  -- 7. Duplicate check: reject duplicate OPEN report by same reporter on same target (Req 19.4)
  if exists (
    select 1 from public.reports
    where reporter_id = auth.uid()
      and target_type = v_type
      and target_id = p_target_id
      and status = 'OPEN'
  ) then
    perform app.fail('TT_ALREADY_REPORTED', jsonb_build_object('reason', 'duplicate_open_report'));
  end if;

  -- 8. Insert report row
  insert into public.reports (
    reporter_id,
    source,
    target_type,
    target_id,
    category,
    comment,
    status
  ) values (
    auth.uid(),
    'user',
    v_type,
    p_target_id,
    v_cat,
    coalesce(p_comment, ''),
    'OPEN'
  ) returning id into v_report_id;

  -- 9. Audit log entry
  perform app.audit(
    'report_submitted',
    v_type::text,
    p_target_id,
    jsonb_build_object('report_id', v_report_id, 'category', p_category)
  );

  return jsonb_build_object('success', true, 'report_id', v_report_id);
end $$;

revoke all on function public.report_content(text, uuid, text, text) from public, anon;
grant execute on function public.report_content(text, uuid, text, text) to authenticated;

-- 7. RPC: admin_list_reports (Req 19.5, 19.6, 27.36)
-- OPEN reports ordered by timestamp oldest first, paginated at 20 per page.
create or replace function public.admin_list_reports(
  p_cursor timestamptz default null,
  p_limit int default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_reports jsonb;
  v_has_more boolean := false;
  v_next_cursor timestamptz := null;
  v_rows record;
  v_list jsonb[] := array[]::jsonb[];
  v_count int := 0;
begin
  -- 1. Admin check (Req 19.6, 27.36)
  if not app.is_admin() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'admin_required'));
  end if;

  for v_rows in
    select
      r.id,
      r.reporter_id,
      r.source,
      r.target_type,
      r.target_id,
      r.category,
      r.comment,
      r.status,
      r.created_at,
      p.handle as reporter_handle,
      p.display_name as reporter_display_name
    from public.reports r
    left join public.profiles p on p.id = r.reporter_id
    where r.status = 'OPEN'
      and (p_cursor is null or r.created_at > p_cursor)
    order by r.created_at asc, r.id asc
    limit v_limit + 1
  loop
    v_count := v_count + 1;
    if v_count <= v_limit then
      v_list := array_append(v_list, jsonb_build_object(
        'id', v_rows.id,
        'reporter_id', v_rows.reporter_id,
        'source', v_rows.source,
        'target_type', v_rows.target_type,
        'target_id', v_rows.target_id,
        'category', v_rows.category,
        'comment', v_rows.comment,
        'status', v_rows.status,
        'created_at', v_rows.created_at,
        'reporter_handle', v_rows.reporter_handle,
        'reporter_display_name', v_rows.reporter_display_name
      ));
      v_next_cursor := v_rows.created_at;
    else
      v_has_more := true;
    end if;
  end loop;

  return jsonb_build_object(
    'items', coalesce(to_jsonb(v_list), '[]'::jsonb),
    'has_more', v_has_more,
    'next_cursor', case when v_has_more then v_next_cursor else null end
  );
end $$;

revoke all on function public.admin_list_reports(timestamptz, int) from public, anon;
grant execute on function public.admin_list_reports(timestamptz, int) to authenticated;

-- 8. RPC: admin_get_report_target (Req 27.36, 27.37; design line 632)
-- Returns report metadata and target for non-contribution targets; for contribution targets, returns redirect.
create or replace function public.admin_get_report_target(p_report_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.reports;
  v_target jsonb;
  v_source_card public.source_cards;
begin
  -- 1. Admin check (Req 19.6, 27.36)
  if not app.is_admin() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'admin_required'));
  end if;

  select * into r from public.reports where id = p_report_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'report_not_found'));
  end if;

  -- Contribution targets MUST use the dedicated inspect RPC (Req 27.36, 27.37, 27.43)
  if r.target_type = 'contribution' then
    return jsonb_build_object(
      'report', to_jsonb(r),
      'target_type', r.target_type,
      'target_id', r.target_id,
      'use_inspect_rpc', true
    );
  elsif r.target_type = 'source_card' then
    select * into v_source_card from public.source_cards where id = r.target_id;
    if not found then
      perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'target_not_found'));
    end if;
    if v_source_card.contribution_id is not null then
      return jsonb_build_object(
        'report', to_jsonb(r),
        'target_type', r.target_type,
        'target_id', r.target_id,
        'use_inspect_rpc', true
      );
    else
      return jsonb_build_object(
        'report', to_jsonb(r),
        'target_type', r.target_type,
        'target_id', r.target_id,
        'use_inspect_rpc', false,
        'target', to_jsonb(v_source_card)
      );
    end if;
  elsif r.target_type = 'event_record' then
    select to_jsonb(rec) into v_target from public.event_records rec where rec.id = r.target_id;
    return jsonb_build_object(
      'report', to_jsonb(r),
      'target_type', r.target_type,
      'target_id', r.target_id,
      'use_inspect_rpc', false,
      'target', v_target
    );
  elsif r.target_type = 'event_post' then
    select to_jsonb(p) into v_target from public.event_posts p where p.id = r.target_id;
    return jsonb_build_object(
      'report', to_jsonb(r),
      'target_type', r.target_type,
      'target_id', r.target_id,
      'use_inspect_rpc', false,
      'target', v_target
    );
  elsif r.target_type = 'reflection' then
    select to_jsonb(ref) into v_target from public.contribution_reflections ref where ref.id = r.target_id;
    return jsonb_build_object(
      'report', to_jsonb(r),
      'target_type', r.target_type,
      'target_id', r.target_id,
      'use_inspect_rpc', false,
      'target', v_target
    );
  elsif r.target_type = 'profile' then
    select to_jsonb(prof) into v_target from public.profiles prof where prof.id = r.target_id;
    return jsonb_build_object(
      'report', to_jsonb(r),
      'target_type', r.target_type,
      'target_id', r.target_id,
      'use_inspect_rpc', false,
      'target', v_target
    );
  end if;

  return jsonb_build_object('report', to_jsonb(r), 'target_type', r.target_type, 'target_id', r.target_id, 'use_inspect_rpc', false);
end $$;

revoke all on function public.admin_get_report_target(uuid) from public, anon;
grant execute on function public.admin_get_report_target(uuid) to authenticated;

-- 9. Dedicated Report-Review Inspection RPC: admin_inspect_reported_contribution (Req 3.20, 19.10, 19.14, 27.43, 27.44, 27.45; design lines 644-672)
create or replace function public.admin_inspect_reported_contribution(p_report_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.reports;
  c public.capsule_contributions;
  v_len int := char_length(btrim(coalesce(p_reason, '')));
begin
  -- 1. Admin role (admin_users), from auth.uid() only; anonymous sessions and demo identities fail
  if not app.is_admin() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'admin_required'));
  end if;

  -- 2. reason 1..500 (after trimming)
  if v_len < 1 or char_length(p_reason) > 500 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('reason', 'length')));
  end if;

  -- 3. report: lock row; must be OPEN and a contribution target; sandbox/showcase/template rows are refused
  select * into r from public.reports where id = p_report_id for update;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'report_not_found'));
  end if;
  if r.status <> 'OPEN' then
    perform app.fail('TT_REPORT_NOT_OPEN', jsonb_build_object('reason', 'report_not_open'));
  end if;
  if r.target_type <> 'contribution' then
    perform app.fail('TT_REPORT_TARGET_MISMATCH', jsonb_build_object('reason', 'target_is_not_contribution'));
  end if;

  -- 4. exactly the reported contribution, nothing else is selected
  select * into c from public.capsule_contributions where id = r.target_id and demo_scope = 'none';
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'contribution_not_found'));
  end if;

  -- 5. audit in the same transaction BEFORE returning content; if this insert fails the call fails
  perform app.audit(
    'admin_inspect_contribution',
    'contribution',
    c.id,
    jsonb_build_object(
      'admin', auth.uid(),
      'report_id', r.id,
      'reason', p_reason,
      'capsule_effective_status', (app.capsule_state((select cap from public.capsules cap where cap.id = c.capsule_id))).status
    )
  );

  -- 6. return only this contribution: metadata, payload, media descriptors (no signed URL here)
  return jsonb_build_object(
    'contribution', to_jsonb(c),
    'payload', (select to_jsonb(p) from public.contribution_payloads p where p.contribution_id = c.id),
    'source_card', (select to_jsonb(s) from public.source_cards s where s.contribution_id = c.id),
    'media', (
      select coalesce(jsonb_agg(jsonb_build_object('asset_id', m.id, 'mime', m.mime_type, 'width', m.width_px, 'height', m.height_px)), '[]'::jsonb)
      from public.media_assets m where m.contribution_id = c.id
    )
  );
end $$;

revoke all on function public.admin_inspect_reported_contribution(uuid, text) from public, anon;
grant execute on function public.admin_inspect_reported_contribution(uuid, text) to authenticated;

-- 10. Companion Media Authorization RPC: admin_authorize_media_view (Req 4.12, 19.10, 27.43; design line 674)
create or replace function public.admin_authorize_media_view(
  p_report_id uuid,
  p_asset_id uuid,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.reports;
  m public.media_assets;
  v_len int := char_length(btrim(coalesce(p_reason, '')));
begin
  -- 1. Admin check
  if not app.is_admin() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'admin_required'));
  end if;

  -- 2. Reason 1..500
  if v_len < 1 or char_length(p_reason) > 500 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('reason', 'length')));
  end if;

  -- 3. Report OPEN on contribution
  select * into r from public.reports where id = p_report_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'report_not_found'));
  end if;
  if r.status <> 'OPEN' then
    perform app.fail('TT_REPORT_NOT_OPEN', jsonb_build_object('reason', 'report_not_open'));
  end if;
  if r.target_type <> 'contribution' then
    perform app.fail('TT_REPORT_TARGET_MISMATCH', jsonb_build_object('reason', 'target_is_not_contribution'));
  end if;

  -- 4. Media asset belongs to the reported contribution
  select * into m from public.media_assets where id = p_asset_id and contribution_id = r.target_id;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'media_asset_not_found_on_contribution'));
  end if;

  -- 5. Audit in same transaction
  perform app.audit(
    'admin_inspect_media',
    'media_asset',
    m.id,
    jsonb_build_object(
      'admin', auth.uid(),
      'report_id', r.id,
      'contribution_id', r.target_id,
      'reason', p_reason
    )
  );

  -- 6. Return storage path only
  return m.storage_path;
end $$;

revoke all on function public.admin_authorize_media_view(uuid, uuid, text) from public, anon;
grant execute on function public.admin_authorize_media_view(uuid, uuid, text) to authenticated;

-- 11. RPC: admin_moderate (Req 19.7, 19.9, 19.10, 19.15, 27.32, 27.38)
create or replace function public.admin_moderate(
  p_report_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.reports;
  v_action app.moderation_action;
  v_new_state app.moderation_state;
  v_prev_state app.moderation_state := 'visible';
  v_len int := char_length(btrim(coalesce(p_reason, '')));
begin
  -- 1. Admin check
  if not app.is_admin() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'admin_required'));
  end if;

  -- 2. Validate action: restrict or quarantine (Req 19.7)
  if p_action not in ('restrict', 'quarantine') then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'action', 'reason', 'invalid_action'));
  end if;
  v_action := p_action::app.moderation_action;

  -- 3. Validate reason length 1..500
  if v_len < 1 or char_length(p_reason) > 500 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'reason', 'reason', 'length_between_1_and_500'));
  end if;

  -- 4. Lock report
  select * into r from public.reports where id = p_report_id for update;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'report_not_found'));
  end if;
  if r.status <> 'OPEN' then
    perform app.fail('TT_REPORT_NOT_OPEN', jsonb_build_object('reason', 'report_not_open'));
  end if;

  v_new_state := case when v_action = 'restrict' then 'restricted'::app.moderation_state else 'quarantined'::app.moderation_state end;

  -- 5. Apply visibility change to target
  if r.target_type = 'contribution' then
    select moderation_state into v_prev_state from public.capsule_contributions where id = r.target_id;
    update public.capsule_contributions set moderation_state = v_new_state where id = r.target_id;
  elsif r.target_type = 'event_record' then
    select moderation_state into v_prev_state from public.event_records where id = r.target_id;
    update public.event_records set moderation_state = v_new_state where id = r.target_id;
  elsif r.target_type = 'event_post' then
    select moderation_state into v_prev_state from public.event_posts where id = r.target_id;
    update public.event_posts set moderation_state = v_new_state where id = r.target_id;
  elsif r.target_type = 'source_card' then
    select moderation_state into v_prev_state from public.source_cards where id = r.target_id;
    update public.source_cards set moderation_state = v_new_state where id = r.target_id;
  elsif r.target_type = 'reflection' then
    -- Reflections (the Now side of Then_vs_Now): visibility change only. app.guard_reflection_state (0006) lets an UPDATE through only when every column except
    -- moderation_state is unchanged, and this statement writes no other column. The reflection body stays retained and unmodified (Req 19.9, 19.15).
    select moderation_state into v_prev_state from public.contribution_reflections where id = r.target_id;
    update public.contribution_reflections set moderation_state = v_new_state where id = r.target_id;
  end if;

  -- 6. Insert moderation action audit row (Req 19.7, 27.32)
  insert into public.moderation_actions (
    moderator_id,
    report_id,
    target_type,
    target_id,
    action,
    reason,
    previous_state,
    resulting_state
  ) values (
    auth.uid(),
    r.id,
    r.target_type,
    r.target_id,
    v_action,
    p_reason,
    coalesce(v_prev_state, 'visible'::app.moderation_state),
    v_new_state
  );

  -- 7. Update report to RESOLVED
  update public.reports
  set status = 'RESOLVED',
      resolved_at = now()
  where id = r.id;

  -- 8. Audit log entry
  perform app.audit(
    'admin_moderate',
    r.target_type::text,
    r.target_id,
    jsonb_build_object(
      'report_id', r.id,
      'action', p_action,
      'reason', p_reason,
      'previous_state', v_prev_state,
      'resulting_state', v_new_state
    )
  );

  return jsonb_build_object('success', true, 'action', p_action, 'resulting_state', v_new_state);
end $$;

revoke all on function public.admin_moderate(uuid, text, text) from public, anon;
grant execute on function public.admin_moderate(uuid, text, text) to authenticated;

-- 12. RPC: admin_dismiss_report (Req 19.8; design line 636)
create or replace function public.admin_dismiss_report(p_report_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.reports;
begin
  -- 1. Admin check
  if not app.is_admin() then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'admin_required'));
  end if;

  -- 2. Lock report
  select * into r from public.reports where id = p_report_id for update;
  if not found then
    perform app.fail('TT_NOT_FOUND', jsonb_build_object('reason', 'report_not_found'));
  end if;
  if r.status <> 'OPEN' then
    perform app.fail('TT_REPORT_NOT_OPEN', jsonb_build_object('reason', 'report_not_open'));
  end if;

  -- 3. Update report to DISMISSED; target visibility is unchanged (Req 19.8)
  update public.reports
  set status = 'DISMISSED',
      resolved_at = now()
  where id = r.id;

  -- 4. Record dismissal in moderation_actions
  insert into public.moderation_actions (
    moderator_id,
    report_id,
    target_type,
    target_id,
    action,
    reason,
    previous_state,
    resulting_state
  ) values (
    auth.uid(),
    r.id,
    r.target_type,
    r.target_id,
    'dismiss'::app.moderation_action,
    'dismissed',
    'visible'::app.moderation_state,
    'visible'::app.moderation_state
  );

  -- 5. Audit entry
  perform app.audit(
    'admin_dismiss_report',
    r.target_type::text,
    r.target_id,
    jsonb_build_object('report_id', r.id)
  );

  return jsonb_build_object('success', true);
end $$;

revoke all on function public.admin_dismiss_report(uuid) from public, anon;
grant execute on function public.admin_dismiss_report(uuid) to authenticated;

-- 13. Public Release Check for Contributions (Req 19.11, 19.12; Task 27.3)
-- Evaluates content check on a contribution before public release at capsule opening.
-- If failing, withholds from Public_Output, creates system report OPEN, notifies author.
create or replace function app.check_contribution_public_release(p_contribution_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.capsule_contributions;
  p public.contribution_payloads;
  s public.source_cards;
  v_failed_check text;
begin
  select * into c from public.capsule_contributions where id = p_contribution_id;
  if not found then
    return false;
  end if;

  select * into p from public.contribution_payloads where contribution_id = p_contribution_id;
  select * into s from public.source_cards where contribution_id = p_contribution_id;

  -- Run content check on payload body and URLs
  v_failed_check := app.content_check_name(
    p.body_text,
    coalesce(s.url, p.video_url),
    10000
  );

  if v_failed_check is not null then
    -- Failing contribution withheld from Public_Output (Req 19.12)
    update public.capsule_contributions
    set content_check_status = 'failed'::app.content_check,
        moderation_state = 'restricted'::app.moderation_state
    where id = p_contribution_id;

    -- Create OPEN system report (Req 19.12)
    insert into public.reports (
      reporter_id,
      source,
      target_type,
      target_id,
      category,
      comment,
      status
    ) values (
      null,
      'system_content_check',
      'contribution'::app.target_type,
      p_contribution_id,
      'other'::app.report_category,
      'Public release content check failed: ' || v_failed_check,
      'OPEN'
    );

    -- Notify author (Req 19.12, 16.1)
    perform app.notify(
      c.author_id,
      'content_check_notice'::app.notification_type,
      -- keys allowed for content_check_notice by app.payload_keys_allowed (0013): target_type, target_id, capsule_id, reason
      jsonb_build_object(
        'target_type', 'contribution',
        'target_id', c.id,
        'capsule_id', c.capsule_id,
        'reason', v_failed_check
      ),
      'content_check:' || c.id,
      null,
      null,
      c.sandbox_id
    );

    return false;
  else
    -- Passing contribution marked passed and visible
    update public.capsule_contributions
    set content_check_status = 'passed'::app.content_check,
        moderation_state = 'visible'::app.moderation_state
    where id = p_contribution_id;

    return true;
  end if;
end $$;

revoke all on function app.check_contribution_public_release(uuid) from public, anon, authenticated;
