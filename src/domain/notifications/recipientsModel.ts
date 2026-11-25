// Pure reference model for notification recipient resolution and deduplication (Task 21.4, Property 21)
// Requirements: 7.7, 16.3, 16.4, 16.17, 21.9, 26.12, 26.13, 26.14, 26.16, 23.22

import type { NotificationType } from './types';

export interface RecipientResolutionInput {
  type: NotificationType;
  actorId: string;
  candidateRecipients: readonly string[];
  // Set of recipient IDs who already hold an unread notification for this dedupe_scope
  existingUnreadForScope?: ReadonlySet<string>;
}

/**
 * Resolves the final set of recipient user IDs for a given notification activity.
 * Reference rules:
 * 1. Actor exclusion: The acting user is excluded from recipients (Req 16.4),
 *    EXCEPT for early_open_request where the requester is included (Req 7.7).
 * 2. Deduplication while unread: For group_contributions and event_activity,
 *    any recipient who already holds an unread notification for the same scope
 *    is excluded from new delivery (Req 16.17, 26.13).
 * 3. Idempotency: Duplicate candidate IDs are collapsed to unique deliveries.
 */
export function resolveNotificationRecipients(input: RecipientResolutionInput): string[] {
  const { type, actorId, candidateRecipients, existingUnreadForScope } = input;
  const recipients = new Set<string>();

  for (const candidate of candidateRecipients) {
    if (!candidate) continue;

    // Rule 1: Actor exclusion
    if (candidate === actorId && type !== 'early_open_request') {
      continue;
    }

    // Rule 2: Dedupe while unread
    if (
      (type === 'group_contributions' || type === 'event_activity') &&
      existingUnreadForScope?.has(candidate)
    ) {
      continue;
    }

    recipients.add(candidate);
  }

  return Array.from(recipients).sort();
}
