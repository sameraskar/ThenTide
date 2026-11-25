// src/domain/worker/dueWorkerModel.test.ts
// Task 17.6: Property 27 - Due_Worker runs are idempotent (Req 3.6, 3.14, 21.5, 21.6, 21.9, 21.13)
// Verifies that executing transitions k = 1 to 4 times over generated data yields identical state.

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { evaluateDueTransition, type CapsuleModel } from './dueWorkerModel';

describe('Property 27: Due_Worker Idempotency (Pure Model)', () => {
  const capsuleArb: fc.Arbitrary<CapsuleModel> = fc.record({
    id: fc.uuid(),
    kind: fc.constantFrom<'personal' | 'group'>('personal', 'group'),
    status: fc.constantFrom<'FILLING' | 'SEALED'>('FILLING', 'SEALED'),
    sealing_deadline: fc.integer({ min: 1000, max: 2000 }),
    opens_at: fc.integer({ min: 2001, max: 5000 }),
    member_count: fc.integer({ min: 0, max: 10 }),
    sealed_at: fc.constant(null),
    opened_at: fc.constant(null),
    cancelled_at: fc.constant(null),
  });

  it('Running transitions k = 1 to 4 times produces identical final state (Idempotence)', () => {
    fc.assert(
      fc.property(capsuleArb, fc.integer({ min: 500, max: 6000 }), fc.integer({ min: 1, max: 4 }), (initial, clock, k) => {
        // Run once
        const firstRun = evaluateDueTransition(initial, clock);

        // Run k additional times
        let subsequent = firstRun.capsule;
        for (let i = 1; i <= k; i++) {
          const next = evaluateDueTransition(subsequent, clock);
          subsequent = next.capsule;
          // Subsequent executions must not apply further state modifications
          expect(next.transitionApplied).toBe(false);
        }

        // Final state after k runs must strictly equal state after 1 run
        expect(subsequent).toEqual(firstRun.capsule);
      }),
      { numRuns: 100 }
    );
  });

  it('Sealing at deadline sets sealed_at equal to sealing_deadline', () => {
    const personalCapsule: CapsuleModel = {
      id: 'cap-1',
      kind: 'personal',
      status: 'FILLING',
      sealing_deadline: 1000,
      opens_at: 5000,
      member_count: 1,
    };

    const result = evaluateDueTransition(personalCapsule, 1500);
    expect(result.capsule.status).toBe('SEALED');
    expect(result.capsule.sealed_at).toBe(personalCapsule.sealing_deadline);
  });

  it('Group with < 2 members at deadline cancels, setting cancelled_at to sealing_deadline', () => {
    const groupUnderMin: CapsuleModel = {
      id: 'group-1',
      kind: 'group',
      status: 'FILLING',
      sealing_deadline: 1000,
      opens_at: 5000,
      member_count: 1, // < 2
    };

    const result = evaluateDueTransition(groupUnderMin, 1500);
    expect(result.capsule.status).toBe('CANCELLED');
    expect(result.capsule.cancelled_at).toBe(groupUnderMin.sealing_deadline);
  });

  it('Sealed capsule past opens_at transitions to OPENED', () => {
    const sealedCap: CapsuleModel = {
      id: 'cap-2',
      kind: 'personal',
      status: 'SEALED',
      sealing_deadline: 1000,
      opens_at: 2000,
      member_count: 1,
      sealed_at: 1000,
    };

    const result = evaluateDueTransition(sealedCap, 2500);
    expect(result.capsule.status).toBe('OPENED');
    expect(result.capsule.opened_at).toBe(2500);
  });
});
