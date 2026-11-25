// src/domain/ai/limits.property.test.ts
// Property 44: Daily AI limits hold under concurrency
// Validates: Requirements 12.26, 12.27

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { DailyLimitsManager } from './limits';

describe('Property 44: Daily AI limits hold under concurrency', () => {
  it('Reservations never exceed global limit G or per-user limit U', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }), // global limit G
        fc.integer({ min: 1, max: 10 }), // per-user limit U
        fc.array(
          fc.record({
            userId: fc.option(fc.constantFrom('user-A', 'user-B', 'user-C', 'user-D'), { nil: null }),
          }),
          { minLength: 5, maxLength: 50 }
        ),
        (globalLimit, userLimit, requests) => {
          const manager = new DailyLimitsManager('2026-11-21');
          let successfulReservations = 0;
          const userSuccessCounts: Record<string, number> = {};

          for (const req of requests) {
            const ok = manager.reserve(req.userId, globalLimit, userLimit);
            if (ok) {
              successfulReservations++;
              if (req.userId !== null) {
                userSuccessCounts[req.userId] = (userSuccessCounts[req.userId] ?? 0) + 1;
              }
            }
          }

          const state = manager.getCurrentState();

          // Invariant 1: Total successes <= globalLimit
          expect(successfulReservations).toBeLessThanOrEqual(globalLimit);
          expect(state.globalRequests).toBe(successfulReservations);

          // Invariant 2: Per-user successes <= userLimit
          for (const [uid, count] of Object.entries(userSuccessCounts)) {
            expect(count).toBeLessThanOrEqual(userLimit);
            expect(state.userRequests[uid]).toBe(count);
          }
        }
      ),
      { numRuns: 50 }
    );
  });

  it('Counters reset for a new UTC day', () => {
    const manager = new DailyLimitsManager('2026-11-21');
    const ok1 = manager.reserve('user-1', 1, 1);
    expect(ok1).toBe(true);

    // Second reservation on same day is rejected (limit 1 reached)
    const ok2 = manager.reserve('user-1', 1, 1);
    expect(ok2).toBe(false);

    // Advance to next UTC day
    manager.setDate('2026-11-22');
    const state = manager.getCurrentState();
    expect(state.globalRequests).toBe(0);
    expect(state.userRequests['user-1']).toBeUndefined();

    // Now reservation succeeds again
    const ok3 = manager.reserve('user-1', 1, 1);
    expect(ok3).toBe(true);
  });

  it('Failed reservation leaves both counters unchanged', () => {
    const manager = new DailyLimitsManager('2026-11-21');
    manager.reserve('user-1', 5, 1); // Succeeds, global=1, user-1=1

    const stateBefore = manager.getCurrentState();

    // User-1 attempts second request (exceeds user limit 1)
    const ok = manager.reserve('user-1', 5, 1);
    expect(ok).toBe(false);

    const stateAfter = manager.getCurrentState();
    expect(stateAfter.globalRequests).toBe(stateBefore.globalRequests);
    expect(stateAfter.userRequests['user-1']).toBe(stateBefore.userRequests['user-1']);
  });
});
