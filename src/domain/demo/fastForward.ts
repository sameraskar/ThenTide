// src/domain/demo/fastForward.ts
// Pure logic for fast-forward bounds calculation, validation, and transition materialization
// Requirements: 20.11, 20.12, 20.13, 20.14, 20.15

import {
  DEMO_CONSTANTS,
  DEMO_ERROR_CODES,
  type DemoCapsuleState,
  type DemoEventState,
  type FastForwardEvaluation,
} from './types';

/**
 * Calculates the maximum permissible fast-forward target time for a Demo_Sandbox.
 *
 * Under Requirement 20.12 / Design:
 *   app.sandbox_ff_limit(sandbox) = greatest(
 *     max(effective opens_at of sandbox capsules),
 *     max(ends_at + 24 hours of sandbox events)
 *   )
 */
export function calculateFastForwardLimit(
  capsules: ReadonlyArray<{ opensAt?: string | null; effectiveOpensAt?: string | null }>,
  events: ReadonlyArray<{ endsAt: string }>
): Date {
  let maxCapsuleTime: number | null = null;
  for (const c of capsules) {
    const rawTime = c.effectiveOpensAt ?? c.opensAt;
    if (rawTime) {
      const ms = new Date(rawTime).getTime();
      if (!Number.isNaN(ms)) {
        if (maxCapsuleTime === null || ms > maxCapsuleTime) {
          maxCapsuleTime = ms;
        }
      }
    }
  }

  let maxEventLimit: number | null = null;
  const paddingMs = DEMO_CONSTANTS.FAST_FORWARD_EVENT_PADDING_HOURS * 60 * 60 * 1000;
  for (const e of events) {
    const endsMs = new Date(e.endsAt).getTime();
    if (!Number.isNaN(endsMs)) {
      const limitMs = endsMs + paddingMs;
      if (maxEventLimit === null || limitMs > maxEventLimit) {
        maxEventLimit = limitMs;
      }
    }
  }

  if (maxCapsuleTime !== null && maxEventLimit !== null) {
    return new Date(Math.max(maxCapsuleTime, maxEventLimit));
  }
  if (maxCapsuleTime !== null) {
    return new Date(maxCapsuleTime);
  }
  if (maxEventLimit !== null) {
    return new Date(maxEventLimit);
  }

  // Fallback if sandbox has no capsules and no events: 30 days from now
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
}

/**
 * Validates a fast-forward target time against the sandbox's current clock and upper limit.
 *
 * Requirements: 20.12, 20.13:
 * - target time must be strictly later than current Demo_Clock
 * - target time must be at most the fast-forward limit
 * - on invalid target, returns TT_DEMO_TARGET_INVALID and the clock stays unchanged.
 */
export function validateFastForwardTarget(
  currentClock: string | Date,
  targetTime: string | Date,
  limit: string | Date
): FastForwardEvaluation {
  const currentMs = new Date(currentClock).getTime();
  const targetMs = new Date(targetTime).getTime();
  const limitMs = new Date(limit).getTime();

  if (Number.isNaN(currentMs) || Number.isNaN(targetMs) || Number.isNaN(limitMs)) {
    return {
      valid: false,
      errorCode: DEMO_ERROR_CODES.TARGET_INVALID,
      message: 'Invalid timestamp format provided',
    };
  }

  if (targetMs <= currentMs) {
    return {
      valid: false,
      errorCode: DEMO_ERROR_CODES.TARGET_INVALID,
      message: 'Fast-forward target must be strictly later than current demo clock',
    };
  }

  if (targetMs > limitMs) {
    return {
      valid: false,
      errorCode: DEMO_ERROR_CODES.TARGET_INVALID,
      message: 'Fast-forward target exceeds the maximum sandbox limit',
    };
  }

  return {
    valid: true,
    newClock: new Date(targetMs).toISOString(),
  };
}

/**
 * Synchronously materializes lifecycle transitions when the demo clock advances to targetClock.
 *
 * Requirements 20.11, 20.15:
 * - Capsules whose opens_at is reached become OPENED.
 * - Event phases are derived against the advanced clock.
 */
export function materializeSandboxTransitions(
  targetClock: string | Date,
  capsules: ReadonlyArray<DemoCapsuleState>,
  events: ReadonlyArray<DemoEventState>
): {
  capsules: DemoCapsuleState[];
  events: DemoEventState[];
} {
  const targetMs = new Date(targetClock).getTime();

  const updatedCapsules: DemoCapsuleState[] = capsules.map((c) => {
    // If already OPENED or CANCELLED, state persists
    if (c.status === 'OPENED' || c.status === 'CANCELLED') {
      return { ...c };
    }

    // Check opening
    const openMs = (c.effectiveOpensAt ?? c.opensAt) ? new Date(c.effectiveOpensAt ?? c.opensAt!).getTime() : null;
    if (openMs !== null && targetMs >= openMs) {
      return {
        ...c,
        status: 'OPENED',
      };
    }

    // Check sealing
    const sealMs = c.sealingDeadline ? new Date(c.sealingDeadline).getTime() : null;
    if (c.status === 'FILLING' && sealMs !== null && targetMs >= sealMs) {
      return {
        ...c,
        status: 'SEALED',
      };
    }

    return { ...c };
  });

  const updatedEvents: DemoEventState[] = events.map((e) => {
    const startsMs = new Date(e.startsAt).getTime();
    const endsMs = new Date(e.endsAt).getTime();

    let derivedPhase: 'BEFORE' | 'DURING' | 'AFTER' = 'BEFORE';
    if (targetMs < startsMs) {
      derivedPhase = 'BEFORE';
    } else if (targetMs <= endsMs) {
      derivedPhase = 'DURING';
    } else {
      derivedPhase = 'AFTER';
    }

    return {
      ...e,
      phase: derivedPhase,
    };
  });

  return {
    capsules: updatedCapsules,
    events: updatedEvents,
  };
}
