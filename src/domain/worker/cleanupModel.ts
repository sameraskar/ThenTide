// src/domain/worker/cleanupModel.ts
// Pure TypeScript reference model for cleanup eligibility selection (Req 4.24, 20.26, 20.34, 21.6; Property 46).

export interface UserCleanupCandidate {
  userId: string;
  isAnonymous: boolean;
  sandboxExpiresAt?: number | null;
  hasSandbox: boolean;
  hasForeignData: boolean;
  createdAt?: number;
}

export interface StagingObjectCandidate {
  name: string;
  createdAt: number;
}

/**
 * Evaluates whether an Auth user is eligible for automated deletion.
 * Invariants (Req 20.34):
 * - User must be anonymous.
 * - User's sandbox must be expired or deleted. If user has no sandbox, they must be >= 24h old.
 * - User must hold no data outside a sandbox across all 12 registered user reference columns.
 */
export function isUserEligibleForCleanup(user: UserCleanupCandidate, clock: number): boolean {
  if (!user.isAnonymous) {
    return false;
  }

  if (user.hasForeignData) {
    return false;
  }

  // If user still has an active (unexpired) sandbox, they are not eligible
  if (user.hasSandbox && user.sandboxExpiresAt !== undefined && user.sandboxExpiresAt !== null) {
    if (clock < user.sandboxExpiresAt) {
      return false;
    }
  }

  // If user has no sandbox, require minimum age of 24h to avoid race with new sandbox creation
  if (!user.hasSandbox && user.createdAt !== undefined) {
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;
    if (clock - user.createdAt < ONE_DAY_MS) {
      return false;
    }
  }

  return true;
}

/**
 * Evaluates whether a staged object in capsule-staging has expired (> 24 hours old).
 * Invariant (Req 4.24): threshold is exactly 24 hours (86,400,000 ms).
 */
export function isStagingObjectStale(
  obj: StagingObjectCandidate,
  clock: number,
  thresholdMs = 24 * 60 * 60 * 1000
): boolean {
  return clock - obj.createdAt > thresholdMs;
}
