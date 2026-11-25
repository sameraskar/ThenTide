// src/domain/ai/lifecycle.property.test.ts
// Property 16: AI job lifecycle
// Validates: Requirements 12.20, 12.22, 21.8

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { JobLifecycleManager, type JobKey, type AttemptOutcome } from './lifecycle';

const jobKeyArb = fc.record<JobKey>({
  targetType: fc.constantFrom('contribution', 'event_record', 'source_card'),
  targetId: fc.uuid(),
  jobType: fc.constantFrom('capture_snapshot', 'opening_presentation'),
  promptVersion: fc.constant('v1'),
});

const attemptOutcomeArb: fc.Arbitrary<AttemptOutcome> = fc.oneof(
  fc.constant<AttemptOutcome>({ success: true }),
  fc.record({
    success: fc.constant(false as const),
    category: fc.constantFrom<'unreachable' | 'rate_limited' | 'bad_output' | 'auth' | 'other'>(
      'unreachable',
      'rate_limited',
      'bad_output',
      'auth',
      'other'
    ),
  })
);

describe('Property 16: AI job lifecycle', () => {
  it('Duplicate enqueues are idempotent and never create multiple jobs', () => {
    fc.assert(
      fc.property(jobKeyArb, fc.integer({ min: 2, max: 10 }), (key, repeatCount) => {
        const mgr = new JobLifecycleManager();
        let enqueuedCount = 0;

        for (let i = 0; i < repeatCount; i++) {
          const res = mgr.enqueue(key, 1000 + i * 10);
          if (res.enqueued) enqueuedCount++;
        }

        expect(enqueuedCount).toBe(1);
      }),
      { numRuns: 50 }
    );
  });

  it('Target with ready snapshot causes no enqueue', () => {
    const mgr = new JobLifecycleManager();
    const key: JobKey = {
      targetType: 'contribution',
      targetId: 'target-123',
      jobType: 'capture_snapshot',
      promptVersion: 'v1',
    };

    mgr.markSnapshotReady(key);
    const res = mgr.enqueue(key, 1000);

    expect(res.enqueued).toBe(false);
    expect(res.job.status).toBe('ready');
  });

  it('Attempts strictly enforce min 60-second backoff', () => {
    const mgr = new JobLifecycleManager();
    const key: JobKey = {
      targetType: 'contribution',
      targetId: 'target-backoff',
      jobType: 'capture_snapshot',
      promptVersion: 'v1',
    };

    mgr.enqueue(key, 10_000);

    // Attempt 1 at t=10_000 fails
    const att1 = mgr.attempt(key, 10_000, { success: false, category: 'unreachable' });
    expect(att1.allowed).toBe(true);

    // Attempt 2 at t=40_000 (only 30s later) must be rejected
    const att2 = mgr.attempt(key, 40_000, { success: false, category: 'unreachable' });
    expect(att2.allowed).toBe(false);
    expect(att2.reason).toBe('backoff_violation_min_60s');

    // Attempt 2 at t=70_000 (60s later) is allowed
    const att3 = mgr.attempt(key, 70_000, { success: false, category: 'unreachable' });
    expect(att3.allowed).toBe(true);
  });

  it('At most 4 attempts occur (1 initial + 3 retries); job is failed iff all 4 fail', () => {
    fc.assert(
      fc.property(
        jobKeyArb,
        fc.array(attemptOutcomeArb, { minLength: 5, maxLength: 8 }),
        (key, outcomes) => {
          const mgr = new JobLifecycleManager();
          mgr.enqueue(key, 0);

          let attemptNumber = 0;
          let currentTime = 100_000;

          for (const outcome of outcomes) {
            const res = mgr.attempt(key, currentTime, outcome);
            if (res.allowed) {
              attemptNumber++;
              currentTime += 65_000; // respect backoff
            }
          }

          const job = mgr.getJob(key);
          expect(job).toBeDefined();

          if (job) {
            if (job.status === 'failed') {
              // Failed iff all 4 attempts failed
              expect(job.retryCount).toBe(4);
              expect(job.snapshotStatus).toBe('failed');
            } else if (job.status === 'ready') {
              expect(job.snapshotStatus).toBe('ready');
            } else {
              expect(job.retryCount).toBeLessThan(4);
            }
          }
        }
      ),
      { numRuns: 50 }
    );
  });
});
