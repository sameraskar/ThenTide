// src/domain/worker/cleanupModel.test.ts
// Task 17.7: Property 46 - Staging expiry and anonymous account cleanup selection (Req 4.24, 20.26, 20.34, 21.6, 23.47, 23.48)

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  isUserEligibleForCleanup,
  isStagingObjectStale,
  type UserCleanupCandidate,
  type StagingObjectCandidate,
} from './cleanupModel';

describe('Property 46: Cleanup Selection Invariants (Pure Model)', () => {
  const clock = 1_000_000_000;
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  it('Non-anonymous users are NEVER eligible for automated deletion', () => {
    fc.assert(
      fc.property(
        fc.record({
          userId: fc.uuid(),
          isAnonymous: fc.constant(false), // full user
          hasSandbox: fc.boolean(),
          sandboxExpiresAt: fc.integer({ min: 0, max: clock - 1 }), // expired
          hasForeignData: fc.boolean(),
        }),
        (user) => {
          expect(isUserEligibleForCleanup(user, clock)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Anonymous users holding foreign data outside a sandbox are NEVER deleted', () => {
    fc.assert(
      fc.property(
        fc.record({
          userId: fc.uuid(),
          isAnonymous: fc.constant(true),
          hasSandbox: fc.boolean(),
          sandboxExpiresAt: fc.integer({ min: 0, max: clock - 1 }),
          hasForeignData: fc.constant(true), // holds foreign data
        }),
        (user) => {
          expect(isUserEligibleForCleanup(user, clock)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Anonymous users with expired sandbox and no foreign data ARE selected for deletion', () => {
    const expiredUser: UserCleanupCandidate = {
      userId: 'user-expired',
      isAnonymous: true,
      hasSandbox: true,
      sandboxExpiresAt: clock - 1000, // expired
      hasForeignData: false,
    };

    expect(isUserEligibleForCleanup(expiredUser, clock)).toBe(true);
  });

  it('Anonymous users with active (unexpired) sandbox are NOT deleted', () => {
    const activeUser: UserCleanupCandidate = {
      userId: 'user-active',
      isAnonymous: true,
      hasSandbox: true,
      sandboxExpiresAt: clock + 5000, // active
      hasForeignData: false,
    };

    expect(isUserEligibleForCleanup(activeUser, clock)).toBe(false);
  });

  it('Anonymous users with no sandbox who are newly created (< 24h) are NOT deleted', () => {
    const recentUser: UserCleanupCandidate = {
      userId: 'user-recent',
      isAnonymous: true,
      hasSandbox: false,
      hasForeignData: false,
      createdAt: clock - 10_000, // only 10s old
    };

    expect(isUserEligibleForCleanup(recentUser, clock)).toBe(false);
  });

  it('Anonymous users with no sandbox who are aged (>= 24h) and hold no foreign data ARE deleted', () => {
    const agedUser: UserCleanupCandidate = {
      userId: 'user-aged',
      isAnonymous: true,
      hasSandbox: false,
      hasForeignData: false,
      createdAt: clock - (ONE_DAY_MS + 1000), // > 24h old
    };

    expect(isUserEligibleForCleanup(agedUser, clock)).toBe(true);
  });

  it('Staged objects older than 24h are marked stale; newer are kept', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 * ONE_DAY_MS }), (ageMs) => {
        const obj: StagingObjectCandidate = {
          name: 'staged-file.jpg',
          createdAt: clock - ageMs,
        };

        const isStale = isStagingObjectStale(obj, clock, ONE_DAY_MS);
        if (ageMs > ONE_DAY_MS) {
          expect(isStale).toBe(true);
        } else {
          expect(isStale).toBe(false);
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Cleanup idempotence: second run over retained elements deletes zero items', () => {
    const users: UserCleanupCandidate[] = [
      { userId: '1', isAnonymous: true, hasSandbox: true, sandboxExpiresAt: clock - 100, hasForeignData: false },
      { userId: '2', isAnonymous: false, hasSandbox: true, sandboxExpiresAt: clock - 100, hasForeignData: false },
      { userId: '3', isAnonymous: true, hasSandbox: true, sandboxExpiresAt: clock - 100, hasForeignData: true },
      { userId: '4', isAnonymous: true, hasSandbox: true, sandboxExpiresAt: clock + 100, hasForeignData: false },
    ];

    // First run
    const retainedAfterRun1 = users.filter((u) => !isUserEligibleForCleanup(u, clock));
    expect(retainedAfterRun1).toHaveLength(3); // users 2, 3, 4 retained

    // Second run over retained
    const eligibleInRun2 = retainedAfterRun1.filter((u) => isUserEligibleForCleanup(u, clock));
    expect(eligibleInRun2).toHaveLength(0); // Zero deleted in second run
  });
});
