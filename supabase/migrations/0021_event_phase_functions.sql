-- Purpose: Event phase, predictions frozen, and allowed record kind derivation functions (Task 19.2)
-- Requirements: 9.1, 9.2, 9.5, 9.14, 9.22, 9.23
-- Rollback: drop function if exists app.allowed_record_kind(public.events, timestamptz); drop function if exists app.predictions_frozen(public.events, timestamptz); drop function if exists app.event_phase(public.events, timestamptz);

-- 1. app.event_phase(p_event, p_clock) (Req 9.1, 9.22, 9.23)
create or replace function app.event_phase(
  p_event public.events,
  p_clock timestamptz default null
)
returns app.event_phase
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_clock timestamptz;
begin
  -- Showcase demo rows return the fixed snapshot phase without clock evaluation (Req 9.23)
  if p_event.demo_scope = 'showcase' and p_event.snapshot_phase is not null then
    return p_event.snapshot_phase;
  end if;

  v_clock := coalesce(p_clock, app.clock_for(p_event.sandbox_id));

  if v_clock < p_event.starts_at then
    return 'BEFORE'::app.event_phase;
  elsif v_clock <= p_event.ends_at then
    return 'DURING'::app.event_phase;
  else
    return 'AFTER'::app.event_phase;
  end if;
end $$;

-- 2. app.predictions_frozen(p_event, p_clock) (Req 9.2, 9.5)
create or replace function app.predictions_frozen(
  p_event public.events,
  p_clock timestamptz default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_clock timestamptz;
begin
  if p_event.demo_scope = 'showcase' and p_event.snapshot_phase is not null then
    return p_event.snapshot_phase in ('DURING'::app.event_phase, 'AFTER'::app.event_phase);
  end if;

  v_clock := coalesce(p_clock, app.clock_for(p_event.sandbox_id));
  return v_clock >= p_event.prediction_cutoff_at;
end $$;

-- 3. app.allowed_record_kind(p_event, p_clock) (Req 9.4, 9.6, 9.9, 9.11, 9.12, 9.13, 9.14)
create or replace function app.allowed_record_kind(
  p_event public.events,
  p_clock timestamptz default null
)
returns app.event_record_kind
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_clock timestamptz;
begin
  if p_event.demo_scope = 'showcase' and p_event.snapshot_phase is not null then
    case p_event.snapshot_phase
      when 'BEFORE'::app.event_phase then
        return 'prediction'::app.event_record_kind;
      when 'DURING'::app.event_phase then
        return 'live_experience'::app.event_record_kind;
      when 'AFTER'::app.event_phase then
        return 'event_reflection'::app.event_record_kind;
      else
        return null;
    end case;
  end if;

  v_clock := coalesce(p_clock, app.clock_for(p_event.sandbox_id));

  if v_clock < p_event.prediction_cutoff_at then
    return 'prediction'::app.event_record_kind;
  elsif v_clock >= p_event.starts_at and v_clock <= p_event.ends_at then
    return 'live_experience'::app.event_record_kind;
  elsif v_clock > p_event.ends_at then
    return 'event_reflection'::app.event_record_kind;
  else
    -- Between prediction_cutoff_at and starts_at: predictions are frozen, live experience not yet open
    return null;
  end if;
end $$;

-- 4. Permissions & Grants (design lines 2820-2821)
revoke all on function app.event_phase(public.events, timestamptz) from public, anon, authenticated;
grant execute on function app.event_phase(public.events, timestamptz) to anon, authenticated;

revoke all on function app.predictions_frozen(public.events, timestamptz) from public, anon, authenticated;
grant execute on function app.predictions_frozen(public.events, timestamptz) to anon, authenticated;

revoke all on function app.allowed_record_kind(public.events, timestamptz) from public, anon, authenticated;
grant execute on function app.allowed_record_kind(public.events, timestamptz) to anon, authenticated;
