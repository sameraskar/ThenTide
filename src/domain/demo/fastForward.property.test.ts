// src/domain/demo/fastForward.property.test.ts
// Property 26: Fast-forward bounds
// Validates: Requirements 20.12, 20.13

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  calculateFastForwardLimit,
  validateFastForwardTarget,
  materializeSandboxTransitions,
} from './fastForward';
import { DEMO_ERROR_CODES, type DemoCapsuleState, type DemoEventState } from './types';

describe('Property 26: Fast-forward bounds', () => {
  it('succeeds if and only if target is strictly later than current Demo_Clock and not later than the limit', () => {
    // Generate valid base time between 2026-01-01 and 2027-01-01
    const baseTimeArb = fc.date({
      min: new Date('2026-01-01T00:00:00Z'),
      max: new Date('2026-06-01T00:00:00Z'),
    });

    fc.assert(
      fc.property(
        baseTimeArb,
        fc.integer({ min: 1, max: 100 }), // offset to limit (hours)
        fc.integer({ min: -50, max: 150 }), // target offset relative to base (hours)
        (baseDate, limitOffsetHours, targetOffsetHours) => {
          const currentClock = baseDate;
          const limitDate = new Date(currentClock.getTime() + limitOffsetHours * 3600 * 1000);
          const targetDate = new Date(currentClock.getTime() + targetOffsetHours * 3600 * 1000);

          const result = validateFastForwardTarget(currentClock, targetDate, limitDate);

          const isStrictlyLater = targetDate.getTime() > currentClock.getTime();
          const isWithinLimit = targetDate.getTime() <= limitDate.getTime();
          const expectedSuccess = isStrictlyLater && isWithinLimit;

          if (expectedSuccess) {
            expect(result.valid).toBe(true);
            expect(result.newClock).toBe(targetDate.toISOString());
            expect(result.errorCode).toBeUndefined();
          } else {
            expect(result.valid).toBe(false);
            expect(result.errorCode).toBe(DEMO_ERROR_CODES.TARGET_INVALID);
            expect(result.newClock).toBeUndefined();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('rejects target time identical to or earlier than current clock with TT_DEMO_TARGET_INVALID', () => {
    const baseTimeArb = fc.date({
      min: new Date('2026-01-01T00:00:00Z'),
      max: new Date('2027-01-01T00:00:00Z'),
    });

    fc.assert(
      fc.property(
        baseTimeArb,
        fc.integer({ min: 0, max: 1000000 }), // past/same offset in ms
        (currentClock, pastMs) => {
          const targetTime = new Date(currentClock.getTime() - pastMs);
          const limit = new Date(currentClock.getTime() + 7 * 24 * 3600 * 1000);

          const result = validateFastForwardTarget(currentClock, targetTime, limit);
          expect(result.valid).toBe(false);
          expect(result.errorCode).toBe(DEMO_ERROR_CODES.TARGET_INVALID);
        }
      ),
      { numRuns: 50 }
    );
  });

  it('rejects target time strictly greater than the calculated sandbox limit with TT_DEMO_TARGET_INVALID', () => {
    const baseTimeArb = fc.date({
      min: new Date('2026-01-01T00:00:00Z'),
      max: new Date('2026-12-01T00:00:00Z'),
    });

    fc.assert(
      fc.property(
        baseTimeArb,
        fc.integer({ min: 1, max: 500 }), // hours to limit
        fc.integer({ min: 1, max: 100 }), // hours beyond limit
        (currentClock, limitHours, excessHours) => {
          const limit = new Date(currentClock.getTime() + limitHours * 3600 * 1000);
          const targetTime = new Date(limit.getTime() + excessHours * 3600 * 1000);

          const result = validateFastForwardTarget(currentClock, targetTime, limit);
          expect(result.valid).toBe(false);
          expect(result.errorCode).toBe(DEMO_ERROR_CODES.TARGET_INVALID);
        }
      ),
      { numRuns: 50 }
    );
  });

  it('calculates the fast-forward limit as greatest(max(opens_at), max(ends_at + 24h))', () => {
    const validDateArb = fc
      .date({ min: new Date('2026-02-01T00:00:00Z'), max: new Date('2026-12-01T00:00:00Z') })
      .filter((d) => !Number.isNaN(d.getTime()));

    const capsuleDatesArb = fc.array(validDateArb, { minLength: 1, maxLength: 5 });
    const eventDatesArb = fc.array(validDateArb, { minLength: 1, maxLength: 5 });

    fc.assert(
      fc.property(capsuleDatesArb, eventDatesArb, (capsuleDates, eventEndDates) => {
        const capsules = capsuleDates.map((d, i) => ({
          id: `cap-${i}`,
          opensAt: d.toISOString(),
        }));
        const events = eventEndDates.map((d, i) => ({
          endsAt: d.toISOString(),
        }));

        const limit = calculateFastForwardLimit(capsules, events);

        const maxCapsuleMs = Math.max(...capsuleDates.map((d) => d.getTime()));
        const maxEventLimitMs = Math.max(
          ...eventEndDates.map((d) => d.getTime() + 24 * 3600 * 1000)
        );
        const expectedMs = Math.max(maxCapsuleMs, maxEventLimitMs);

        expect(limit.getTime()).toBe(expectedMs);
      }),
      { numRuns: 50 }
    );
  });

  it('correctly materializes capsule opening and event phase transitions when clock advances', () => {
    const baseClock = new Date('2026-06-01T12:00:00Z');
    const targetClock = new Date('2026-06-15T12:00:00Z');

    const testCapsules: DemoCapsuleState[] = [
      {
        id: 'cap-1',
        sandboxId: 'sb-1',
        demoScope: 'sandbox',
        status: 'SEALED',
        opensAt: '2026-06-10T12:00:00Z', // before target -> should become OPENED
      },
      {
        id: 'cap-2',
        sandboxId: 'sb-1',
        demoScope: 'sandbox',
        status: 'SEALED',
        opensAt: '2026-06-20T12:00:00Z', // after target -> stays SEALED
      },
      {
        id: 'cap-3',
        sandboxId: 'sb-1',
        demoScope: 'sandbox',
        status: 'FILLING',
        sealingDeadline: '2026-06-05T12:00:00Z', // before target -> becomes SEALED
      },
    ];

    const testEvents: DemoEventState[] = [
      {
        id: 'evt-1',
        slug: 'demo-evt',
        sandboxId: 'sb-1',
        demoScope: 'sandbox',
        startsAt: '2026-06-02T12:00:00Z',
        endsAt: '2026-06-04T12:00:00Z',
        phase: 'BEFORE', // target is after endsAt -> should become AFTER
      },
      {
        id: 'evt-2',
        slug: 'demo-evt-during',
        sandboxId: 'sb-1',
        demoScope: 'sandbox',
        startsAt: '2026-06-14T00:00:00Z',
        endsAt: '2026-06-16T00:00:00Z',
        phase: 'BEFORE', // target is between startsAt and endsAt -> becomes DURING
      },
    ];

    const { capsules, events } = materializeSandboxTransitions(
      targetClock,
      testCapsules,
      testEvents
    );

    expect(capsules.find((c) => c.id === 'cap-1')?.status).toBe('OPENED');
    expect(capsules.find((c) => c.id === 'cap-2')?.status).toBe('SEALED');
    expect(capsules.find((c) => c.id === 'cap-3')?.status).toBe('SEALED');

    expect(events.find((e) => e.id === 'evt-1')?.phase).toBe('AFTER');
    expect(events.find((e) => e.id === 'evt-2')?.phase).toBe('DURING');
  });
});
