-- NOTE: public.get_capsule_overview(uuid) defined here is intentionally REPLACED by 0015_invitation_rpcs.sql (CREATE OR REPLACE, identical signature; the 0015 body is a superset that keeps the owner, member and public-opened views and adds the invitee view). Grants are restated there.
-- Purpose: Timeline and capsule overview read RPCs
-- Requirements: 17.1, 17.4, 17.7, 17.8, 17.9, 17.10, 17.11, 27.21
-- Rollback: drop function if exists public.get_timeline; drop function if exists public.get_capsule_overview;

-- RPC: get_capsule_overview (personal and general overview)
create or replace function public.get_capsule_overview(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_now timestamptz;
  v_contrib_count int;
  v_photo_count int;
  v_is_owner boolean;
  v_is_member boolean;
begin
  select * into v_cap from public.capsules where id = p_capsule_id;
  if not found then
    return null;
  end if;

  v_is_owner := (v_cap.owner_id = auth.uid());
  v_is_member := v_is_owner or exists (
    select 1 from public.capsule_members
    where capsule_id = p_capsule_id and user_id = auth.uid()
  );

  -- RLS check: caller must be member or audience of public opened capsule
  if not v_is_member and not (v_cap.visibility = 'PUBLIC_ON_OPENING' and v_cap.status = 'OPENED') then
    return null;
  end if;

  v_now := app.clock_for(v_cap.sandbox_id);

  select count(*) into v_contrib_count
  from public.capsule_contributions
  where capsule_id = p_capsule_id;

  select count(*) into v_photo_count
  from public.capsule_contributions
  where capsule_id = p_capsule_id and content_type = 'photo';

  return jsonb_build_object(
    'id', v_cap.id,
    'kind', v_cap.kind,
    'status', v_cap.status,
    'visibility', v_cap.visibility,
    'title', v_cap.title,
    'description', v_cap.description,
    'owner_id', v_cap.owner_id,
    'created_at', v_cap.created_at,
    'sealing_deadline', v_cap.sealing_deadline,
    'sealed_at', v_cap.sealed_at,
    'opens_at', v_cap.opens_at,
    'opening_horizon', v_cap.opening_horizon,
    'filling_window', v_cap.filling_window,
    'contribution_count', v_contrib_count,
    'photo_count', v_photo_count,
    'is_owner', v_is_owner,
    'is_member', v_is_member
  );
end $$;

-- RPC: get_timeline (Req 17.1, 17.4, 17.8)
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
  v_results jsonb;
begin
  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_results
  from (
    select
      c.id::text as id,
      case
        when c.status = 'OPENED' then 'capsule_opened'
        when c.status = 'SEALED' then 'capsule_sealed'
        else 'capsule_created'
      end as kind,
      coalesce(c.sealed_at, c.created_at) as timestamp,
      c.title,
      c.description as summary,
      c.id::text as "capsuleId",
      c.kind as "capsuleKind",
      c.owner_id::text as "authorId",
      p.handle as "authorHandle",
      p.display_name as "authorDisplayName",
      (c.owner_id = v_uid) as "isOwn",
      c.draft_event_id::text as "eventId"
    from public.capsules c
    left join public.profiles p on p.id = c.owner_id
    where (
      -- Accessibility condition
      c.owner_id = v_uid
      or (c.visibility = 'PUBLIC_ON_OPENING' and c.status = 'OPENED')
      or exists (select 1 from public.capsule_members m where m.capsule_id = c.id and m.user_id = v_uid)
    )
    and (
      p_filter = 'All'
      or (p_filter = 'Mine' and c.owner_id = v_uid)
      or (p_filter = 'Groups' and c.kind = 'group')
      or (p_filter = 'Events' and c.draft_event_id is not null)
    )
    order by c.created_at desc, c.id desc
    limit v_limit
  ) t;

  return v_results;
end $$;

revoke all on function public.get_capsule_overview(uuid) from public, anon, authenticated;
grant execute on function public.get_capsule_overview(uuid) to authenticated;

revoke all on function public.get_timeline(text, text, int) from public, anon, authenticated;
grant execute on function public.get_timeline(text, text, int) to authenticated;
