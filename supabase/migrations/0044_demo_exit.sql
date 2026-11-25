-- Migration: 0044_demo_exit.sql
-- Purpose: Add public.demo_exit(uuid) RPC to allow an operator to explicitly retire their active Demo_Sandbox without client-side deletion.
-- Requirements: 20.9, 20.16, 20.26, 20.34, 27.5
-- Rollback: drop function if exists public.demo_exit(uuid);

-- RPC: public.demo_exit(p_sandbox_id uuid)
-- Owner-authorized explicit exit from an interactive Demo_Sandbox.
-- Retires the sandbox by setting retired_at = now() (never deletes records or enables sandbox_purge;
-- physical deletion remains restricted to the trusted worker private.process_due_sandboxes).
create or replace function public.demo_exit(p_sandbox_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.demo_sandboxes;
  v_retired_at timestamptz := now();
begin
  -- 1. Operator ownership check (active = owned by auth.uid(), unexpired, unretired).
  perform app.require_demo_operator(p_sandbox_id);

  -- 2. Lock the sandbox row and re-verify active state to prevent concurrent exit/reset races.
  select * into s
  from public.demo_sandboxes
  where id = p_sandbox_id
  for update;

  if not found or s.retired_at is not null or s.expires_at <= v_retired_at then
    perform app.fail('TT_DEMO_NOT_OWNER', '{}'::jsonb);
  end if;

  -- 3. Retire the sandbox explicitly (UPDATE only; never delete).
  update public.demo_sandboxes
  set retired_at = v_retired_at
  where id = p_sandbox_id;

  return jsonb_build_object(
    'success', true,
    'sandbox_id', p_sandbox_id,
    'retired_at', v_retired_at
  );
end $$;

revoke all on function public.demo_exit(uuid) from public, anon, authenticated;
grant execute on function public.demo_exit(uuid) to anon, authenticated;
comment on function public.demo_exit(uuid) is 'Explicitly retires the caller''s active Demo_Sandbox (sets retired_at without deleting records; trusted worker purges retired sandboxes later). app.require_demo_operator is the gate.';
