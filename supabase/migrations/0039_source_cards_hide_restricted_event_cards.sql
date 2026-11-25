-- Purpose: Corrective migration: restricted Source_Cards of Event Rooms stayed readable by everybody (found 2026-11-23, privacy review).
-- Requirements: 27.13 ("every actor, including Anonymous_Visitors, [may] read Event_Records, Event_Posts, and the Source_Cards attached to them that are
-- not quarantined or restricted"), 19.7 (restrict applies a visibility change), 11.24, 27.24.
-- Rollback: drop the policy and re-create it with the 0025 text (restores the defect).
--
-- Defect (0025, policy source_cards_select): the predicate starts with "moderation_state <> 'quarantined'", so a card that an Admin RESTRICTED through
-- admin_moderate (0027, sets source_cards.moderation_state = 'restricted') kept being returned to anon and authenticated. Event_Records and Event_Posts
-- already require moderation_state = 'visible' (0020, 0037). Confirmed remotely in a rolled-back transaction: an event-parent card set to 'restricted'
-- was returned to anon (1 row).
--
-- Change: the event-parent branch additionally requires moderation_state = 'visible' (Req 27.13). Everything else is the 0025 text unchanged:
--  * the global "not quarantined" condition (Req 19.9) for both branches;
--  * the contribution-parent branch (app.can_read_payload, sealed barrier). Requirement 27.13 does not define 'restricted' for Capsule content, so its
--    effect on contribution-parent cards (audience vs. Public_Output) is left to an OPEN owner decision; this migration does not invent a rule for it;
--  * the event scope (none or showcase, or own active sandbox) and the card scope (none, or own active sandbox).
-- Only narrows what anon and authenticated can read; no grant changes. Admins read moderated cards through the admin RPCs (0027), not this policy.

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
      -- 2. Event parent: an event the caller can read in the same scope, and only while the card itself is visible (Req 27.13; 0039)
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
          demo_scope = 'none'
          or (sandbox_id is not null and app.owns_active_sandbox(sandbox_id))
        )
      )
    )
  );
