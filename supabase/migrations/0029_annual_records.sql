-- Purpose: Annual Record tables, eligibility check, and RPCs (Task 31.1)
-- Requirements: 22.1, 22.4, 22.5, 22.6, 22.7, 22.10; design lines 1675-1693, 2815-2816
-- Rollback: drop function if exists public.admin_add_annual_item(int, uuid); drop function if exists public.get_annual_record(int); drop table if exists public.annual_record_items cascade; drop table if exists public.annual_records cascade; drop function if exists app.trg_check_annual_item_eligibility(); drop function if exists app.is_annual_item_eligible(uuid);

-- 1. Helper: app.is_annual_item_eligible(p_contribution_id uuid) (Req 22.4, 22.5, 22.6)
create or replace function app.is_annual_item_eligible(p_contribution_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_contrib public.capsule_contributions;
  v_cap public.capsules;
begin
  select * into v_contrib from public.capsule_contributions where id = p_contribution_id;
  if not found then
    return false;
  end if;

  select * into v_cap from public.capsules where id = v_contrib.capsule_id;
  if not found then
    return false;
  end if;

  return coalesce(
    v_cap.visibility = 'PUBLIC_ON_OPENING'::app.visibility
    and (app.capsule_state(v_cap)).status = 'OPENED'::app.capsule_status
    and v_contrib.publish_publicly = true
    and v_contrib.content_check_status = 'passed'::app.content_check
    and v_contrib.moderation_state = 'visible'::app.moderation_state
    and (
      v_contrib.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (v_contrib.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(v_contrib.sandbox_id))
    ),
    false
  );
end;
$$;

revoke all on function app.is_annual_item_eligible(uuid) from public, anon, authenticated;
grant execute on function app.is_annual_item_eligible(uuid) to anon, authenticated;
comment on function app.is_annual_item_eligible(uuid) is 'Evaluates whether a contribution is eligible for inclusion in an Annual Record: public capsule, opened, public consent granted, passed content checks, visible moderation state, and matching scope.';

-- 2. Table: public.annual_records (Req 22.1, 22.10; design lines 1676-1682)
create table public.annual_records (
  id uuid primary key default gen_random_uuid(),
  year int not null unique check (year between 1000 and 9999),
  capsule_id uuid not null unique references public.capsules(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  editorial_summary text not null default '' check (char_length(editorial_summary) <= 5000),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (demo_scope <> 'sandbox' or sandbox_id is not null)
);

alter table public.annual_records enable row level security;

create policy annual_records_select on public.annual_records
  for select to anon, authenticated
  using (
    demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
    or (sandbox_id is not null and app.owns_active_sandbox(sandbox_id))
  );

revoke all on public.annual_records from public, anon, authenticated;
grant select on public.annual_records to anon, authenticated;

-- 3. Table: public.annual_record_items (Req 22.1, 22.4, 22.5; design lines 1684-1690)
create table public.annual_record_items (
  annual_record_id uuid not null references public.annual_records(id) on delete cascade,
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  added_by uuid null references public.profiles(id),
  added_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  primary key (annual_record_id, contribution_id),
  check (demo_scope <> 'sandbox' or sandbox_id is not null)
);

alter table public.annual_record_items enable row level security;

create policy annual_record_items_select on public.annual_record_items
  for select to anon, authenticated
  using (
    (
      demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (sandbox_id is not null and app.owns_active_sandbox(sandbox_id))
    )
    and app.is_annual_item_eligible(contribution_id)
  );

revoke all on public.annual_record_items from public, anon, authenticated;
grant select on public.annual_record_items to anon, authenticated;

-- 4. Trigger: Insert-time eligibility and scope check on annual_record_items (Req 22.4, 22.5)
create or replace function app.trg_check_annual_item_eligibility()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec public.annual_records;
  v_contrib public.capsule_contributions;
begin
  select * into v_rec from public.annual_records where id = new.annual_record_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'TT_NOT_FOUND';
  end if;

  -- Verify scope matches annual record parent
  if new.demo_scope is distinct from v_rec.demo_scope or new.sandbox_id is distinct from v_rec.sandbox_id then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'scope_mismatch', 'table', 'annual_record_items'));
  end if;

  -- Verify eligibility
  if not app.is_annual_item_eligible(new.contribution_id) then
    raise exception using errcode = '22000', message = 'TT_NOT_ELIGIBLE';
  end if;

  -- Verify contribution demo_scope matches
  select * into v_contrib from public.capsule_contributions where id = new.contribution_id;
  if v_contrib.demo_scope is distinct from new.demo_scope then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'scope_mismatch', 'table', 'annual_record_items'));
  end if;

  return new;
end;
$$;

revoke all on function app.trg_check_annual_item_eligibility() from public, anon, authenticated;

create trigger annual_record_items_eligibility_trg
before insert or update on public.annual_record_items
for each row execute function app.trg_check_annual_item_eligibility();

-- 5. Attach frozen demo write blocking trigger (Req 20.4, 20.21)
create trigger tt10_annual_records_frozen_demo
before insert or update or delete on public.annual_records
for each row execute function app.block_frozen_demo_writes();

create trigger tt10_annual_record_items_frozen_demo
before insert or update or delete on public.annual_record_items
for each row execute function app.block_frozen_demo_writes();

-- 6. RPC: public.get_annual_record(p_year int) (Req 22.2, 22.4, 22.5, 22.8, 22.9, 22.11; design line 622, 2815)
create or replace function public.get_annual_record(p_year int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_record jsonb;
begin
  if p_year is null or p_year < 1000 or p_year > 9999 then
    return null;
  end if;

  select
    jsonb_build_object(
      'id', ar.id,
      'year', ar.year,
      'title', ar.title,
      'editorial_summary', ar.editorial_summary,
      'capsule_id', ar.capsule_id,
      'demo_scope', ar.demo_scope::text,
      'is_demo_data', (ar.demo_scope in ('showcase'::app.demo_scope, 'sandbox'::app.demo_scope)),
      'items', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', cc.id,
              'capsule_id', cc.capsule_id,
              'content_type', cc.content_type,
              'created_at', cc.created_at,
              'added_at', ari.added_at,
              'author', jsonb_build_object(
                'id', p.id,
                'handle', p.handle,
                'display_name', p.display_name,
                'avatar_url', p.avatar_path   -- profiles has avatar_path (a storage path), no avatar_url; the JSON key stays for the client type
              ),
              'body_text', cp.body_text
            ) order by ari.added_at asc, cc.id asc
          )
          from public.annual_record_items ari
          join public.capsule_contributions cc on cc.id = ari.contribution_id
          left join public.contribution_payloads cp on cp.contribution_id = cc.id
          left join public.profiles p on p.id = cc.author_id
          where ari.annual_record_id = ar.id
            and app.is_annual_item_eligible(cc.id)
        ),
        '[]'::jsonb
      )
    ) into v_record
  from public.annual_records ar
  where ar.year = p_year
    and (
      ar.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (ar.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(ar.sandbox_id))
    );

  return v_record;
end;
$$;

revoke all on function public.get_annual_record(int) from public, anon, authenticated;
grant execute on function public.get_annual_record(int) to anon, authenticated;
comment on function public.get_annual_record(int) is 'Fetches the Annual Record metadata and its public eligible contributions for the given year, filtering again at read time.';

-- 7. RPC: public.admin_add_annual_item(p_year int, p_contribution_id uuid) (Req 22.7; design line 2816)
create or replace function public.admin_add_annual_item(
  p_year int,
  p_contribution_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec_id uuid;
  v_scope app.demo_scope;
  v_sandbox uuid;
begin
  if not app.is_admin() then
    raise exception using errcode = '42501', message = 'TT_FORBIDDEN';
  end if;

  if p_year is null or p_year < 1000 or p_year > 9999 then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'year', 'message', 'Year must be a 4-digit integer'));
  end if;

  if p_contribution_id is null then
    perform app.fail('TT_VALIDATION', jsonb_build_object('field', 'contribution_id', 'message', 'Contribution ID required'));
  end if;

  select id, demo_scope, sandbox_id into v_rec_id, v_scope, v_sandbox
  from public.annual_records
  where year = p_year;

  if not found then
    raise exception using errcode = 'P0002', message = 'TT_NOT_FOUND';
  end if;

  if not app.is_annual_item_eligible(p_contribution_id) then
    raise exception using errcode = '22000', message = 'TT_NOT_ELIGIBLE';
  end if;

  insert into public.annual_record_items (
    annual_record_id,
    contribution_id,
    added_by,
    demo_scope,
    sandbox_id
  ) values (
    v_rec_id,
    p_contribution_id,
    auth.uid(),
    v_scope,
    v_sandbox
  ) on conflict (annual_record_id, contribution_id) do nothing;

  return jsonb_build_object(
    'success', true,
    'annual_record_id', v_rec_id,
    'contribution_id', p_contribution_id
  );
end;
$$;

revoke all on function public.admin_add_annual_item(int, uuid) from public, anon, authenticated;
grant execute on function public.admin_add_annual_item(int, uuid) to authenticated;
comment on function public.admin_add_annual_item(int, uuid) is 'Admin-only RPC to add an eligible public contribution to an Annual Record.';
