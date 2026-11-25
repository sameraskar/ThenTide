// src/domain/vote/resolveEarlyOpen.ts
// Pure TypeScript reference model for early-opening vote resolution (Req 7.13, 7.14, 7.16, 7.17; design.md lines 451-452).
// Framework independent: no React, DOM, or Supabase dependencies.

import type { Decision, EarlyOpenStatus } from './types';

/**
 * Resolves the status of an Early_Open_Request given the frozen Member_Roster and recorded votes.
 *
 * Rules (Req 7.13, 7.14, 7.16, 7.17):
 * 1. If any member on the frozen roster has voted REJECT, status is 'REJECTED'.
 * 2. If every member on the frozen roster has voted ACCEPT, status is 'APPROVED'.
 * 3. If now >= expiresAt (and not rejected or fully accepted), status is 'EXPIRED'.
 * 4. Otherwise, status is 'PENDING'.
 *
 * Missing votes are treated as not accepted (Req 7.17). Votes by non-roster users are ignored.
 */
export function resolveEarlyOpen(
  roster: string[],
  votes: Map<string, Decision>,
  now: number,
  expiresAt: number
): EarlyOpenStatus {
  // If roster is empty (invalid group state), default to EXPIRED or REJECTED
  if (roster.length === 0) {
    return 'REJECTED';
  }

  // Check for any explicit REJECT from a frozen roster member (Req 7.13)
  for (const memberId of roster) {
    if (votes.get(memberId) === 'REJECT') {
      return 'REJECTED';
    }
  }

  // Check for unanimous ACCEPT from all frozen roster members (Req 7.14)
  let allAccepted = true;
  for (const memberId of roster) {
    if (votes.get(memberId) !== 'ACCEPT') {
      allAccepted = false;
      break;
    }
  }

  if (allAccepted) {
    return 'APPROVED';
  }

  // Check if request has reached or passed its expiry timestamp (Req 7.16)
  if (now >= expiresAt) {
    return 'EXPIRED';
  }

  return 'PENDING';
}
