-- Purpose: Provide a secure read path for "Your Group Capsules" that returns only capsules created by or joined by the caller.
-- Requirements: 1 ("The Groups tab lists Group_Capsules and Invitations"), 5.1 to 5.3, 27.21 (no unauthorized leak of invitations, rosters, or other users' capsules).
-- Rollback: drop function if exists public.list_my_group_capsules();
--
-- Background: listUserGroupCapsules previously performed a direct table SELECT on public.capsules, which under capsules_select
-- also returned showcase group capsules and opened Public_Output group capsules of other users under "Your Group Capsules".
-- This function is a read-only SECURITY DEFINER RPC that returns exactly the group capsules where the authenticated caller
-- is the owner (creator) or an accepted member (capsule_members), within scope 'none' or the caller's active demo sandbox.

create or replace function public.list_my_group_capsules()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_results jsonb;
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into v_results
  from (
    select
      c.id,
      c.title,
      app.capsule_state(c)::text as status,
      c.visibility::text as visibility,
      c.sealing_deadline,
      c.opens_at,
      c.kind::text as kind,
      c.created_at
    from public.capsules c
    where c.kind = 'group'
      and (c.demo_scope = 'none' or app.owns_active_sandbox(c.sandbox_id))
      and (
        c.owner_id = v_uid
        or exists (
          select 1 from public.capsule_members cm
          where cm.capsule_id = c.id
            and cm.user_id = v_uid
        )
      )
    order by c.created_at desc
  ) r;

  return v_results;
end $$;

revoke all on function public.list_my_group_capsules() from public, anon, authenticated;
grant execute on function public.list_my_group_capsules() to authenticated;
comment on function public.list_my_group_capsules() is 'Lists group capsules where the authenticated caller is the creator or an accepted member. Returns no invitations, rosters or unconsented data. EXECUTE for authenticated only.';
