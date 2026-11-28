-- Purpose: Corrective migration for public.get_timeline (0011): duplicate and foreign Timeline items, wrong Past/Now/Future placement, empty Events filter
-- (found 2026-11-26, judge-experience review).
-- Requirements: 17.1 (Past / Now / Future by timestamp; Future holds the opening points of SEALED capsules and the Sealing_Deadlines of FILLING capsules),
-- 17.4 (filters All, Mine, Groups, Events; Events shows Event_Records linked to an Event), 17.10 (only Personal_Capsules the User owns, Group_Capsules where
-- the User is a member, and Event_Records the User authored; exclude every other Capsule), 20.27 (sandbox records only for their operator), 20.5,
-- 27.18/27.19 (no payloads; capsule metadata only).
-- Rollback: re-run the 0011 definition of public.get_timeline (restores the defects).
--
-- Defects of the 0011 body, confirmed against the hosted data on 2026-11-26 (read-only):
--   1. No demo-scope predicate. Every OPENED PUBLIC_ON_OPENING capsule of ANY owner was included, so every user's Timeline showed the Showcase capsules and
--      the Demo_Template capsule "Personal Solstice Time Capsule" (template rows must never be visible), and a sandbox operator additionally saw the
--      capsules of a RETIRED sandbox next to the active one (the due-worker had not purged it). Same titles therefore appeared twice
--      ("Project Milestone Horizons", "Interactive Team Retrospective", "Personal Solstice Time Capsule"). Including other users' capsules also contradicts
--      Req 17.10.
--   2. The timestamp was coalesce(sealed_at, created_at) and the kind came from the STORED status: a SEALED capsule was placed at its sealing time (always
--      Past) instead of its opening point (Future), and FILLING capsules at their creation time instead of their Sealing_Deadline.
--   3. Events filter: only capsules with a draft_event_id; no Event_Record was ever returned, so the filter was always empty.
--
-- Change (same signature; the same jsonb item keys plus one optional key, sandboxClockAt):
--   * capsules: caller is the owner or a capsule_members row, and the row is scope none or belongs to the caller's ACTIVE sandbox
--     (app.owns_active_sandbox). Showcase, template, retired/expired sandbox and other users' capsules are excluded.
--   * effective state from app.capsule_state (Demo_Clock for sandbox rows). timestamp: SEALED -> opening point (effective opens_at); OPENED -> opens_at;
--     FILLING -> sealing_deadline; CANCELLED -> cancelled_at (else created_at); DRAFT -> created_at. kind from the effective status.
--   * eventId of a capsule: in-force event_id, else draft_event_id.
--   * event records (kind 'event_record'): records the caller authored, moderation_state visible, scope none or the caller's active sandbox; title = event
--     title, summary = the record body (Event_Records are public content). Source_Cards are not added (documented as deferred).
--   * filters: Mine = capsules the caller owns + own event records; Groups = group capsules; Events = event records + capsules linked to an event.
--   * sandboxClockAt (added key): the Demo_Clock for sandbox rows, null otherwise. The client groups a sandbox item into Past / Now / Future against
--     that clock and every other item against real time (owner decision 2026-11-26; Req 17.1 semantics, Req 20.11). Existing keys are unchanged.
--   * order by timestamp desc, id desc; page size unchanged (1 to 50, default 20); p_cursor is still accepted and still unused (as in 0011).
-- SECURITY DEFINER with search_path '' as before; EXECUTE restated for authenticated only. This only narrows which capsules are returned and adds the
-- caller's own public event records; no table, policy or grant changes.

create or replace function public.get_timeline(
  p_filter text default 'All',
  p_cursor text default null,
  p_limit int default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_filter text := coalesce(p_filter, 'All');
  v_results jsonb;
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;

  with cap_items as (
    select
      c.id::text as id,
      case st.status
        when 'OPENED'::app.capsule_status then 'capsule_opened'
        when 'SEALED'::app.capsule_status then 'capsule_sealed'
        else 'capsule_created'
      end as kind,
      case st.status
        when 'SEALED'::app.capsule_status then st.opens_at
        when 'OPENED'::app.capsule_status then coalesce(st.opens_at, c.opened_at, c.created_at)
        when 'FILLING'::app.capsule_status then coalesce(c.sealing_deadline, c.created_at)
        when 'CANCELLED'::app.capsule_status then coalesce(c.cancelled_at, c.created_at)
        else c.created_at
      end as ts,
      c.title,
      c.description as summary,
      c.id::text as capsule_id,
      c.kind::text as capsule_kind,
      c.owner_id::text as author_id,
      p.handle as author_handle,
      p.display_name as author_display_name,
      (c.owner_id = v_uid) as is_own,
      coalesce(c.event_id, c.draft_event_id)::text as event_id,
      null::text as event_title,
      case when c.demo_scope = 'sandbox'::app.demo_scope then st.clock end as sandbox_clock_at
    from public.capsules c
    cross join lateral app.capsule_state(c) as st
    left join public.profiles p on p.id = c.owner_id
    where (
        c.demo_scope = 'none'::app.demo_scope
        or (c.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(c.sandbox_id))
      )
      and (
        c.owner_id = v_uid
        or exists (select 1 from public.capsule_members m where m.capsule_id = c.id and m.user_id = v_uid)
      )
  ),
  record_items as (
    select
      r.id::text as id,
      'event_record' as kind,
      r.created_at as ts,
      e.title,
      left(r.body, 280) as summary,
      null::text as capsule_id,
      null::text as capsule_kind,
      r.author_id::text as author_id,
      p.handle as author_handle,
      p.display_name as author_display_name,
      true as is_own,
      r.event_id::text as event_id,
      e.title as event_title,
      case when r.demo_scope = 'sandbox'::app.demo_scope then app.clock_for(r.sandbox_id) end as sandbox_clock_at
    from public.event_records r
    join public.events e on e.id = r.event_id
    left join public.profiles p on p.id = r.author_id
    where r.author_id = v_uid
      and r.moderation_state = 'visible'::app.moderation_state
      and (
        r.demo_scope = 'none'::app.demo_scope
        or (r.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(r.sandbox_id))
      )
  ),
  items as (
    select * from cap_items
    union all
    select * from record_items
  )
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', i.id,
             'kind', i.kind,
             'timestamp', i.ts,
             'title', i.title,
             'summary', i.summary,
             'capsuleId', i.capsule_id,
             'capsuleKind', i.capsule_kind,
             'authorId', i.author_id,
             'authorHandle', i.author_handle,
             'authorDisplayName', i.author_display_name,
             'isOwn', i.is_own,
             'eventId', i.event_id,
             'eventTitle', i.event_title,
             'sandboxClockAt', i.sandbox_clock_at
           ) order by i.ts desc, i.id desc), '[]'::jsonb)
    into v_results
  from (
    select *
    from items
    where v_filter = 'All'
       or (v_filter = 'Mine' and is_own)
       or (v_filter = 'Groups' and capsule_kind = 'group')
       or (v_filter = 'Events' and event_id is not null)
    order by ts desc, id desc
    limit v_limit
  ) i;

  return v_results;
end $$;

revoke all on function public.get_timeline(text, text, int) from public, anon, authenticated;
grant execute on function public.get_timeline(text, text, int) to authenticated;