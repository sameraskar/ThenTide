-- Purpose: Allow showcase-scope event-parent source cards to be read by anon and authenticated callers.
-- Requirements: 27.13 (source card visibility), 11.24, 27.24, 25.1 to 25.10 (showcase demo experience).
-- Rollback: drop policy if exists source_cards_select on public.source_cards; and re-create 0039 policy.
--
-- Background: In migration 0039, the event-parent branch of source_cards_select checked:
-- exists (select 1 from public.events e where e.id = source_cards.event_id and e.demo_scope in ('none', 'showcase') ...)
-- but on source_cards itself required:
-- and (demo_scope = 'none' or (sandbox_id is not null and app.owns_active_sandbox(sandbox_id)))
-- which inadvertently excluded cards with demo_scope = 'showcase'.
-- This migration updates the policy so showcase event cards are visible to anonymous and authenticated visitors.

drop policy if exists source_cards_select on public.source_cards;
create policy source_cards_select on public.source_cards
  for select
  to anon, authenticated
  using (
    moderation_state <> 'quarantined'
    and (
      -- 1. Contribution parent: follows can_read_payload (sealed barrier applies)
      (
        contribution_id is not null
        and app.can_read_payload(contribution_id)
      )
      -- 2. Event parent: an event the caller can read in the same scope, and only while the card itself is visible (Req 27.13)
      or (
        contribution_id is null
        and event_id is not null
        and moderation_state = 'visible'::app.moderation_state
        and exists (
          select 1 from public.events e
          where e.id = source_cards.event_id
            and (
              e.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
              or (e.demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(e.sandbox_id))
            )
        )
        and (
          demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
          or (sandbox_id is not null and app.owns_active_sandbox(sandbox_id))
        )
      )
    )
  );
