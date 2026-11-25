// src/domain/demo/demoIsolation.property.test.ts
// Property 25: Demo isolation
// Validates: Requirements 20.4, 20.9, 20.11, 20.14, 20.16, 20.20, 20.21, 20.22, 20.23, 20.25, 20.26, 20.29, 20.31, 23.14, 23.36, 23.37, 23.38, 23.40, 23.43

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  createInitialSystemState,
  startSandbox,
  fastForwardSandbox,
  resetSandbox,
  simulateAccept,
  simulateVote,
  addSandboxContribution,
  attemptWriteShowcase,
  attemptWriteOutsideSandbox,
  cleanupExpiredSandboxes,
  type DemoSystemState,
} from './demoIsolation';
import { DEMO_ERROR_CODES, type DemoActorKind } from './types';

describe('Property 25: Demo isolation', () => {
  it('preserves non-DEMO rows, showcase rows, and server time across arbitrary demo operations', () => {
    // Generate a list of random operations on sandbox A
    const operationsArb = fc.array(
      fc.record({
        type: fc.constantFrom('fastForward', 'reset', 'simulateAccept', 'simulateVote', 'contribute'),
        hoursForward: fc.integer({ min: 1, max: 200 }),
        voteDecision: fc.constantFrom<'accept' | 'reject'>('accept', 'reject'),
      }),
      { minLength: 1, maxLength: 20 }
    );

    fc.assert(
      fc.property(operationsArb, (ops) => {
        const state: DemoSystemState = createInitialSystemState();

        // Snapshot initial non-demo and showcase records and server time
        const initialNonDemoJson = JSON.stringify(state.nonDemo);
        const initialShowcaseJson = JSON.stringify(state.showcase);
        const initialServerTime = state.serverTime;

        // Start two independent sandboxes for two different operators
        const startA = startSandbox(state, 'operator-A', 'sandbox-A');
        const startB = startSandbox(state, 'operator-B', 'sandbox-B');
        expect(startA.success).toBe(true);
        expect(startB.success).toBe(true);

        const snapshotSandboxBJson = JSON.stringify(state.sandboxes.get('sandbox-B'));

        // Execute operations targeted exclusively at the operator A's active sandbox (a reset moves A to a NEW sandbox id)
        let idA = 'sandbox-A';
        for (const op of ops) {
          switch (op.type) {
            case 'fastForward': {
              const currentClockMs = new Date(state.sandboxes.get(idA)!.sandbox.clockAt).getTime();
              const target = new Date(currentClockMs + op.hoursForward * 3600 * 1000);
              expect(fastForwardSandbox(state, idA, 'operator-A', target).errorCode).not.toBe(DEMO_ERROR_CODES.NOT_OWNER);
              break;
            }
            case 'reset': {
              const previous = idA;
              const res = resetSandbox(state, previous, 'operator-A');
              expect(res.success).toBe(true);
              idA = res.sandboxId!;
              // the old sandbox is retired, never reusable, and its id is refused
              expect(state.sandboxes.get(previous)!.sandbox.retiredAt).toBeTruthy();
              expect(simulateAccept(state, previous, 'operator-A', 'inv-1', 'persona-maya', true).errorCode).toBe(DEMO_ERROR_CODES.NOT_OWNER);
              break;
            }
            case 'simulateAccept': {
              simulateAccept(state, idA, 'operator-A', 'inv-1', 'persona-maya', true);
              break;
            }
            case 'simulateVote': {
              simulateVote(state, idA, 'operator-A', 'req-1', 'persona-liam', op.voteDecision, true);
              break;
            }
            case 'contribute': {
              addSandboxContribution(state, idA, 'operator-A', `-cap-0`, 'Demo note', false);
              break;
            }
          }
        }

        // INVARIANT 1: Non-DEMO records remain 100% identical
        expect(JSON.stringify(state.nonDemo)).toBe(initialNonDemoJson);

        // INVARIANT 2: Showcase records remain 100% identical
        expect(JSON.stringify(state.showcase)).toBe(initialShowcaseJson);

        // INVARIANT 3: Server_Time is completely unaltered by demo operations
        expect(state.serverTime).toBe(initialServerTime);

        // INVARIANT 4: Sandbox B remains 100% identical to its initial state
        expect(JSON.stringify(state.sandboxes.get('sandbox-B'))).toBe(snapshotSandboxBJson);
      }),
      { numRuns: 50 }
    );
  });

  it('rejects showcase write attempts for all 5 actor types (Req 20.4, 23.36)', () => {
    const actorKinds: DemoActorKind[] = ['anonymous', 'user', 'demo_operator', 'admin', 'service_role'];

    for (const actor of actorKinds) {
      const res = attemptWriteShowcase(actor, 'showcase-cap-before');
      expect(res.success).toBe(false);
      expect(res.errorCode).toBe(DEMO_ERROR_CODES.READ_ONLY);
    }
  });

  it('rejects cross-sandbox fast-forward and reset from other operators or non-owners (Req 20.9, 20.14)', () => {
    const state = createInitialSystemState();
    startSandbox(state, 'operator-1', 'sb-1');
    startSandbox(state, 'operator-2', 'sb-2');

    // Operator 2 attempts to fast-forward Operator 1's sandbox
    const ffResult = fastForwardSandbox(state, 'sb-1', 'operator-2', '2026-06-05T00:00:00Z');
    expect(ffResult.valid).toBe(false);
    expect(ffResult.errorCode).toBe(DEMO_ERROR_CODES.NOT_OWNER);

    // Operator 2 attempts to reset Operator 1's sandbox
    const resetResult = resetSandbox(state, 'sb-1', 'operator-2');
    expect(resetResult.success).toBe(false);
    expect(resetResult.errorCode).toBe(DEMO_ERROR_CODES.NOT_OWNER);
  });

  it('enforces the 200 active sandbox capacity limit (Req 20.23, 20.24, 23.42)', () => {
    const state = createInitialSystemState();

    // Fill capacity with 200 distinct operators
    for (let i = 1; i <= 200; i++) {
      const res = startSandbox(state, `operator-${i}`, `sb-${i}`);
      expect(res.success).toBe(true);
    }

    // 201st operator is rejected with TT_DEMO_CAPACITY
    const overflowRes = startSandbox(state, 'operator-201', 'sb-201');
    expect(overflowRes.success).toBe(false);
    expect(overflowRes.errorCode).toBe(DEMO_ERROR_CODES.CAPACITY);
  });

  it('returns existing active sandbox when the same operator starts again (Req 20.22, 23.42)', () => {
    const state = createInitialSystemState();
    const firstStart = startSandbox(state, 'operator-xyz', 'sb-xyz');
    expect(firstStart.success).toBe(true);
    expect(firstStart.sandboxId).toBe('sb-xyz');

    const secondStart = startSandbox(state, 'operator-xyz', 'sb-different');
    expect(secondStart.success).toBe(true);
    // Must return original existing sandbox ID and not create a second one
    expect(secondStart.sandboxId).toBe('sb-xyz');
    expect(state.sandboxes.size).toBe(1);
  });

  it('denies requests on expired sandboxes (24h) and deletes only expired sandboxes on cleanup (Req 20.25, 20.26, 23.39)', () => {
    const state = createInitialSystemState('2026-06-01T12:00:00Z');
    startSandbox(state, 'operator-1', 'sb-1');

    // Advance server time past 24 hours
    state.serverTime = '2026-06-02T13:00:00Z'; // 25 hours later

    // Operations before cleanup must be denied with TT_DEMO_EXPIRED
    const ffRes = fastForwardSandbox(state, 'sb-1', 'operator-1', '2026-06-05T00:00:00Z');
    expect(ffRes.valid).toBe(false);
    expect(ffRes.errorCode).toBe(DEMO_ERROR_CODES.EXPIRED);

    const resetRes = resetSandbox(state, 'sb-1', 'operator-1');
    expect(resetRes.success).toBe(false);
    expect(resetRes.errorCode).toBe(DEMO_ERROR_CODES.EXPIRED);

    // Create a new fresh sandbox under current server time
    startSandbox(state, 'operator-2', 'sb-2');
    expect(state.sandboxes.size).toBe(2);

    // Run cleanup
    const cleanup = cleanupExpiredSandboxes(state);
    expect(cleanup.deletedCount).toBe(1);

    // Only sb-1 was purged; sb-2 survives
    expect(state.sandboxes.has('sb-1')).toBe(false);
    expect(state.sandboxes.has('sb-2')).toBe(true);
  });

  it('prohibits anonymous sessions from writing outside their own sandbox (Req 20.31, 23.43)', () => {
    // Anonymous session write to non-demo or showcase is forbidden
    expect(attemptWriteOutsideSandbox(true, 'none').success).toBe(false);
    expect(attemptWriteOutsideSandbox(true, 'showcase').success).toBe(false);
    expect(attemptWriteOutsideSandbox(true, 'template').success).toBe(false);

    // Anonymous session write to own sandbox is permitted
    expect(attemptWriteOutsideSandbox(true, 'sandbox').success).toBe(true);

    // Full user write outside sandbox is permitted subject to normal rules
    expect(attemptWriteOutsideSandbox(false, 'none').success).toBe(true);
  });

  it('rejects media uploads in sandbox with TT_DEMO_UPLOADS_DISABLED (Req 20.29)', () => {
    const state = createInitialSystemState();
    startSandbox(state, 'operator-1', 'sb-1');

    const uploadRes = addSandboxContribution(state, 'sb-1', 'operator-1', 'cap-0', 'Text with image', true);
    expect(uploadRes.success).toBe(false);
    expect(uploadRes.errorCode).toBe(DEMO_ERROR_CODES.UPLOADS_DISABLED);
  });

  it('reset retires the old sandbox, keeps createdAt/expiresAt, recreates the template clone and deletes nothing (Req 20.16, 20.25; KH-2, KH-3)', () => {
    const state = createInitialSystemState('2026-06-01T12:00:00Z');
    startSandbox(state, 'operator-1', 'sb-1');
    const old = state.sandboxes.get('sb-1')!;
    old.contributions.push({ id: 'c1', capsuleId: 'sb-1-cap-0', text: 'added later' });
    state.serverTime = '2026-06-01T20:00:00Z';

    const res = resetSandbox(state, 'sb-1', 'operator-1', 'sb-1b');
    expect(res).toMatchObject({ success: true, sandboxId: 'sb-1b', previousSandboxId: 'sb-1' });

    // nothing deleted by the user path; old row retired
    expect(state.sandboxes.has('sb-1')).toBe(true);
    expect(old.sandbox.retiredAt).toBe('2026-06-01T20:00:00Z');
    const fresh = state.sandboxes.get('sb-1b')!;
    expect(fresh.sandbox.expiresAt).toBe(old.sandbox.expiresAt);
    expect(fresh.sandbox.createdAt).toBe(old.sandbox.createdAt);
    expect(fresh.sandbox.clockAt).toBe(state.template.initialClockAt);
    expect(fresh.capsules.length).toBe(state.template.capsules.length);
    expect(fresh.contributions).toEqual([]);

    // the same operator now reuses the new sandbox, and a retired id is refused
    expect(startSandbox(state, 'operator-1', 'sb-other').sandboxId).toBe('sb-1b');
    expect(fastForwardSandbox(state, 'sb-1', 'operator-1', '2026-06-02T00:00:00Z').errorCode).toBe(DEMO_ERROR_CODES.NOT_OWNER);

    // only the trusted cleanup deletes the retired row
    expect(cleanupExpiredSandboxes(state).deletedCount).toBe(1);
    expect(state.sandboxes.has('sb-1')).toBe(false);
    expect(state.sandboxes.has('sb-1b')).toBe(true);
  });

  it('restart after expiry retires the old row, admits a new sandbox, and capacity ignores retired rows (Req 20.22, 20.23, 20.25; KH-4)', () => {
    const state = createInitialSystemState('2026-06-01T12:00:00Z');
    startSandbox(state, 'operator-1', 'sb-1');
    state.serverTime = '2026-06-02T13:00:00Z'; // 25 hours later: sb-1 expired

    const again = startSandbox(state, 'operator-1', 'sb-1-new');
    expect(again).toEqual({ success: true, sandboxId: 'sb-1-new' });
    expect(state.sandboxes.get('sb-1')!.sandbox.retiredAt).toBe('2026-06-02T13:00:00Z');
    expect(state.sandboxes.has('sb-1')).toBe(true); // deletion is left to the worker

    // 199 more active sandboxes fill capacity (200 active); retired/expired rows do not count
    for (let i = 2; i <= 200; i++) {
      expect(startSandbox(state, `operator-${i}`, `sb-${i}`).success).toBe(true);
    }
    expect(startSandbox(state, 'operator-201', 'sb-201').errorCode).toBe(DEMO_ERROR_CODES.CAPACITY);
  });
});
