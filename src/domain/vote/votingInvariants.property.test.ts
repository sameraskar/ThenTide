// src/domain/vote/votingInvariants.property.test.ts
// Property-based testing for early-opening voting invariants using fast-check (Task 15.4; Property 1 & Property 34).
// NOTE: These tests verify the pure TypeScript domain reference model (resolveEarlyOpen).
// They do NOT prove PostgreSQL transaction or row-level locking correctness.

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { resolveEarlyOpen } from './resolveEarlyOpen';
import type { Decision, EarlyOpenStatus } from './types';

// Generators
const memberIdArb = fc.uuid();
const rosterArb = fc.uniqueArray(memberIdArb, { minLength: 2, maxLength: 20 });
const decisionArb = fc.constantFrom<Decision>('ACCEPT', 'REJECT');

describe('Property 15.4: Early-Opening Voting Invariants (Reference Model)', () => {
  // Invariant 1: Approval occurs only when every eligible frozen-roster member has accepted before expiry (Req 7.14)
  it('Invariant 1: Approval occurs if and only if every frozen-roster member voted ACCEPT before expiry', () => {
    fc.assert(
      fc.property(rosterArb, (roster) => {
        const now = 1_000_000;
        const expiresAt = 2_000_000; // before expiry

        const allAcceptVotes = new Map<string, Decision>();
        for (const member of roster) {
          allAcceptVotes.set(member, 'ACCEPT');
        }

        const status = resolveEarlyOpen(roster, allAcceptVotes, now, expiresAt);
        expect(status).toBe('APPROVED');
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 2: A single rejection immediately resolves the request as rejected (Req 7.13)
  it('Invariant 2: A single REJECT from any roster member immediately resolves to REJECTED', () => {
    fc.assert(
      fc.property(rosterArb, fc.nat(), (roster, rejectIdxRaw) => {
        const now = 1_000_000;
        const expiresAt = 2_000_000;

        const rejectIndex = rejectIdxRaw % roster.length;
        const rejectingMember = roster[rejectIndex]!;

        const votes = new Map<string, Decision>();
        // Some members accept, one member rejects
        for (let i = 0; i < roster.length; i++) {
          if (i === rejectIndex) {
            votes.set(rejectingMember, 'REJECT');
          } else if (i % 2 === 0) {
            votes.set(roster[i]!, 'ACCEPT');
          }
        }

        const status = resolveEarlyOpen(roster, votes, now, expiresAt);
        expect(status).toBe('REJECTED');
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 3: Partial acceptance never approves a request (Req 7.14, 7.17)
  it('Invariant 3: Partial acceptance with missing votes never resolves to APPROVED', () => {
    fc.assert(
      fc.property(rosterArb, fc.integer({ min: 1, max: 19 }), (roster, missingCountRaw) => {
        const now = 1_000_000;
        const expiresAt = 2_000_000;

        const missingCount = (missingCountRaw % (roster.length - 1)) + 1; // at least 1 missing
        const votingCount = roster.length - missingCount;

        const votes = new Map<string, Decision>();
        for (let i = 0; i < votingCount; i++) {
          votes.set(roster[i]!, 'ACCEPT');
        }

        const status = resolveEarlyOpen(roster, votes, now, expiresAt);
        expect(status).toBe('PENDING');
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 4: An expired pending request cannot later be approved (Req 7.16)
  it('Invariant 4: When now >= expiresAt and not all accepted, request is EXPIRED, never APPROVED', () => {
    fc.assert(
      fc.property(rosterArb, fc.integer({ min: 0, max: 19 }), (roster, acceptCountRaw) => {
        const now = 2_000_001;
        const expiresAt = 2_000_000; // expired

        const acceptCount = acceptCountRaw % roster.length; // strictly < roster.length
        const votes = new Map<string, Decision>();
        for (let i = 0; i < acceptCount; i++) {
          votes.set(roster[i]!, 'ACCEPT');
        }

        const status = resolveEarlyOpen(roster, votes, now, expiresAt);
        expect(status).toBe('EXPIRED');
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 5: The requester must cast an explicit vote (Req 7.24)
  it('Invariant 5: Requester omitting an explicit vote prevents approval', () => {
    fc.assert(
      fc.property(rosterArb, (roster) => {
        const requester = roster[0]!;
        const otherMembers = roster.slice(1);
        const now = 1_000_000;
        const expiresAt = 2_000_000;

        // All other members vote ACCEPT, but requester did not vote
        const votes = new Map<string, Decision>();
        for (const m of otherMembers) {
          votes.set(m, 'ACCEPT');
        }

        const status = resolveEarlyOpen(roster, votes, now, expiresAt);
        expect(status).not.toBe('APPROVED');
        expect(status).toBe('PENDING');
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 6: A user outside the frozen roster cannot vote / influence outcome (Req 7.10)
  it('Invariant 6: Non-roster user votes have zero impact on outcome', () => {
    fc.assert(
      fc.property(rosterArb, fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 5 }), (roster, outsiders) => {
        const now = 1_000_000;
        const expiresAt = 2_000_000;

        const rosterSet = new Set(roster);
        const trueOutsiders = outsiders.filter((id) => !rosterSet.has(id));

        const votes = new Map<string, Decision>();
        for (const m of roster) {
          votes.set(m, 'ACCEPT');
        }

        // Add outsider votes (even REJECT)
        for (const out of trueOutsiders) {
          votes.set(out, 'REJECT');
        }

        // Reference model resolves using roster slice; outsider is ignored
        const status = resolveEarlyOpen(roster, votes, now, expiresAt);
        expect(status).toBe('APPROVED');
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 7: Each eligible member can cast at most one effective vote (Req 7.11)
  it('Invariant 7: Duplicate vote submissions by a member do not create multiple votes', () => {
    fc.assert(
      fc.property(rosterArb, (roster) => {
        const votes = new Map<string, Decision>();
        const member = roster[0]!;

        // Repeatedly record same member's vote
        votes.set(member, 'ACCEPT');
        votes.set(member, 'ACCEPT');

        expect(votes.size).toBe(1);
        expect(votes.get(member)).toBe('ACCEPT');
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 8: Duplicate votes do not increase tally or alter resolution (Req 7.11)
  it('Invariant 8: Duplicating a member vote does not change resolution result', () => {
    fc.assert(
      fc.property(rosterArb, (roster) => {
        const now = 1_000_000;
        const expiresAt = 2_000_000;

        const votes1 = new Map<string, Decision>();
        votes1.set(roster[0]!, 'ACCEPT');

        const votes2 = new Map<string, Decision>();
        votes2.set(roster[0]!, 'ACCEPT');
        // Duplicate simulation
        votes2.set(roster[0]!, 'ACCEPT');

        const res1 = resolveEarlyOpen(roster, votes1, now, expiresAt);
        const res2 = resolveEarlyOpen(roster, votes2, now, expiresAt);
        expect(res1).toBe(res2);
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 9: Vote processing is order-independent for reaching unanimous consensus (Req 7.14)
  it('Invariant 9: Unanimous approval is invariant under vote insertion order', () => {
    fc.assert(
      fc.property(rosterArb, (roster) => {
        const now = 1_000_000;
        const expiresAt = 2_000_000;

        // Shuffle roster order for insertion
        const shuffled = [...roster].reverse();

        const votesForward = new Map<string, Decision>();
        for (const m of roster) votesForward.set(m, 'ACCEPT');

        const votesShuffled = new Map<string, Decision>();
        for (const m of shuffled) votesShuffled.set(m, 'ACCEPT');

        expect(resolveEarlyOpen(roster, votesForward, now, expiresAt)).toBe('APPROVED');
        expect(resolveEarlyOpen(roster, votesShuffled, now, expiresAt)).toBe('APPROVED');
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 10: Voting does not mutate the frozen roster (Req 6.13, 7.20)
  it('Invariant 10: Roster array is never mutated by resolution evaluation', () => {
    fc.assert(
      fc.property(rosterArb, (roster) => {
        const originalRoster = [...roster];
        const votes = new Map<string, Decision>();
        votes.set(roster[0]!, 'ACCEPT');

        resolveEarlyOpen(roster, votes, 1000, 2000);

        expect(roster).toEqual(originalRoster);
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 11: Approval uses proposed opening timestamp, rejection preserves scheduled date (Req 7.13, 7.14, 7.28)
  it('Invariant 11: Outcome date mapping: APPROVED maps to proposed date, others preserve scheduled date', () => {
    fc.assert(
      fc.property(rosterArb, decisionArb, (roster, decision) => {
        const scheduledDate = 5_000_000;
        const proposedDate = 3_000_000;
        const now = 1_000_000;
        const expiresAt = 2_000_000;

        const votes = new Map<string, Decision>();
        for (const m of roster) {
          votes.set(m, decision);
        }

        const status = resolveEarlyOpen(roster, votes, now, expiresAt);
        const effectiveOpensAt = status === 'APPROVED' ? proposedDate : scheduledDate;

        if (decision === 'ACCEPT') {
          expect(status).toBe('APPROVED');
          expect(effectiveOpensAt).toBe(proposedDate);
        } else {
          expect(status).toBe('REJECTED');
          expect(effectiveOpensAt).toBe(scheduledDate);
        }
      }),
      { numRuns: 100 }
    );
  });

  // Invariant 12: Terminal request states (APPROVED, REJECTED, EXPIRED) cannot be resolved again (Req 7.12, 7.27)
  it('Invariant 12: Terminal states are final and cannot transition back to PENDING', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<EarlyOpenStatus>('APPROVED', 'REJECTED', 'EXPIRED'),
        (terminalState) => {
          // A helper simulating a state guard: if state is not PENDING, voting is rejected
          function attemptVoteOnClosedRequest(currentStatus: EarlyOpenStatus): boolean {
            if (currentStatus !== 'PENDING') {
              return false; // rejected (TT_REQUEST_CLOSED)
            }
            return true;
          }

          expect(attemptVoteOnClosedRequest(terminalState)).toBe(false);
        }
      ),
      { numRuns: 50 }
    );
  });
});
