-- Purpose: Fix status serialization in list_my_group_capsules so that the enum label text is returned instead of the composite tuple.
-- Requirements: 1 ("The Groups tab lists Group_Capsules and Invitations"), 27.21.
-- Rollback: re-run the 0040 definition of public.list_my_group_capsules().
--
-- Background: In migration 0040, app.capsule_state(c)::text serialized the composite row app.capsule_state_t
-- into "(STATUS,,,)" instead of the status field. This corrective migration (replaces 0040) extracts (app.capsule_state(c)).status::text.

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
      (app.capsule_state(c)).status::text as status,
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
