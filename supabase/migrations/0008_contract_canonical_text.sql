-- Purpose: Canonical contract text generation and integrity trigger for contract versions
-- Requirements: 25.1, 25.5, 5.15, design.md "Contract canonical format"
-- Rollback: drop trigger if exists tt10_contract_canonical_guard on public.capsule_contract_versions; drop function if exists app.guard_contract_canonical_text(); drop function if exists app.contract_canonical_text;

-- Function generating the byte-identical canonical JSON text of a capsule contract version (Req 25.1, 25.5)
create or replace function app.contract_canonical_text(
  p_version int,
  p_filling_window app.filling_window,
  p_sealing_deadline timestamptz,
  p_opening_horizon app.opening_horizon,
  p_visibility app.visibility,
  p_allowed_types app.contribution_type[],
  p_linked_event_id uuid
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_types_json text;
  v_event_json text;
  v_deadline_iso text;
begin
  -- Format deadline in UTC with millisecond precision ending in Z
  v_deadline_iso := to_char(p_sealing_deadline at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  -- Sort allowed types strictly by canonical enum definition order without duplicates
  select coalesce(
    (
      select json_agg(t order by array_position(array['text'::app.contribution_type, 'prediction', 'photo', 'source_link', 'video_link'], t))::text
      from (select distinct unnest(p_allowed_types) as t) s
    ),
    '[]'
  ) into v_types_json;

  -- Event ID lowercase or null
  if p_linked_event_id is null then
    v_event_json := 'null';
  else
    v_event_json := '"' || lower(p_linked_event_id::text) || '"';
  end if;

  -- Return canonical JSON representation with keys in exact specification order and no insignificant whitespace
  return '{"schema":"tt-contract/1"'
    || ',"version":' || p_version::text
    || ',"fillingPeriod":"' || p_filling_window::text || '"'
    || ',"sealingDeadline":"' || v_deadline_iso || '"'
    || ',"openingHorizon":"' || p_opening_horizon::text || '"'
    || ',"visibility":"' || p_visibility::text || '"'
    || ',"allowedTypes":' || v_types_json
    || ',"linkedEventId":' || v_event_json
    || ',"earlyOpeningRule":"UNANIMOUS_ACCEPTED_MEMBERS"}';
end $$;

-- Trigger function enforcing canonical text and sha256 hash match on insert
create or replace function app.guard_contract_canonical_text()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_computed text;
  v_sha bytea;
begin
  v_computed := app.contract_canonical_text(
    NEW.version_no,
    NEW.filling_window,
    NEW.sealing_deadline,
    NEW.opening_horizon,
    NEW.visibility,
    NEW.allowed_types,
    NEW.linked_event_id
  );

  if NEW.canonical_text is distinct from v_computed then
    raise exception 'capsule_contract_versions: canonical_text does not match computed canonical contract text';
  end if;

  v_sha := extensions.digest(NEW.canonical_text, 'sha256');
  if NEW.canonical_sha256 is distinct from v_sha then
    raise exception 'capsule_contract_versions: canonical_sha256 does not match sha256 of canonical_text';
  end if;

  return NEW;
end $$;

create trigger tt10_contract_canonical_guard
  before insert on public.capsule_contract_versions
  for each row
  execute function app.guard_contract_canonical_text();

revoke all on function app.contract_canonical_text(int, app.filling_window, timestamptz, app.opening_horizon, app.visibility, app.contribution_type[], uuid) from public, anon, authenticated;
revoke all on function app.guard_contract_canonical_text() from public, anon, authenticated;

