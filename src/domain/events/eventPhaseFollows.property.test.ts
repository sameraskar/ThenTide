// src/domain/events/eventPhaseFollows.property.test.ts
// Property 11: Event phase and record-kind rules
// Property 24: Follow and unfollow are idempotent
// Validates: Requirements 9.1, 9.2, 9.4, 9.5, 9.6, 9.7, 9.9, 9.11, 9.12, 9.13, 9.14, 10.6, 26.4, 26.5, 23.22

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  deriveEventPhase,
  isPredictionsFrozen,
  deriveAllowedRecordKind,
  canModifyPrediction,
  type EventPhaseInput,
} from './eventPhase';
import {
  createEmptyFollowState,
  followEvent,
  unfollowEvent,
  isFollowing,
} from './eventFollows';
import type { EventRecordKind } from './types';

// Arbitrary for valid Event timeline: cutoff <= startsAt < endsAt
const eventTimelineArb = fc
  .record({
    baseTime: fc.integer({ min: 1_000_000_000, max: 2_000_000_000 }),
    cutoffDelta: fc.integer({ min: 0, max: 100_000 }), // startsAt - cutoff
    duration: fc.integer({ min: 1, max: 500_000 }), // endsAt - startsAt
  })
  .map(({ baseTime, cutoffDelta, duration }) => {
    const startsAt = new Date(baseTime * 1000);
    const predictionCutoffAt = new Date((baseTime - cutoffDelta) * 1000);
    const endsAt = new Date((baseTime + duration) * 1000);
    return { startsAt, endsAt, predictionCutoffAt };
  });

describe('Property 11: Event phase and record-kind rules', () => {
  it('Phase partition is exhaustive and mutually exclusive across all clocks (Req 9.1)', () => {
    fc.assert(
      fc.property(eventTimelineArb, fc.date(), (timeline, clock) => {
        const phase = deriveEventPhase(timeline, clock);

        const clockTime = clock.getTime();
        const startTime = timeline.startsAt.getTime();
        const endTime = timeline.endsAt.getTime();

        if (clockTime < startTime) {
          expect(phase).toBe('BEFORE');
        } else if (clockTime <= endTime) {
          expect(phase).toBe('DURING');
        } else {
          expect(phase).toBe('AFTER');
        }
      }),
      { numRuns: 200 }
    );
  });

  it('Predictions frozen holds exactly when clock >= predictionCutoffAt (Req 9.2, 9.5)', () => {
    fc.assert(
      fc.property(eventTimelineArb, fc.date(), (timeline, clock) => {
        const frozen = isPredictionsFrozen(timeline, clock);
        expect(frozen).toBe(clock.getTime() >= timeline.predictionCutoffAt.getTime());
      }),
      { numRuns: 200 }
    );
  });

  it('Allowed record kind strictly matches phase rules (Req 9.4, 9.9, 9.12, 9.14)', () => {
    fc.assert(
      fc.property(
        eventTimelineArb,
        fc.constantFrom<EventRecordKind>('prediction', 'live_experience', 'event_reflection'),
        fc.date(),
        (timeline, requestedKind, clock) => {
          const allowedKind = deriveAllowedRecordKind(timeline, clock);

          const clockTime = clock.getTime();
          const cutoffTime = timeline.predictionCutoffAt.getTime();
          const startTime = timeline.startsAt.getTime();
          const endTime = timeline.endsAt.getTime();

          let expectedAllowed: EventRecordKind | null = null;
          if (clockTime < cutoffTime) {
            expectedAllowed = 'prediction';
          } else if (clockTime >= startTime && clockTime <= endTime) {
            expectedAllowed = 'live_experience';
          } else if (clockTime > endTime) {
            expectedAllowed = 'event_reflection';
          }

          expect(allowedKind).toBe(expectedAllowed);
          const accepted = requestedKind === allowedKind;

          if (requestedKind === 'prediction') {
            expect(accepted).toBe(clockTime < cutoffTime);
          } else if (requestedKind === 'live_experience') {
            expect(accepted).toBe(clockTime >= startTime && clockTime <= endTime);
          } else if (requestedKind === 'event_reflection') {
            expect(accepted).toBe(clockTime > endTime);
          }
        }
      ),
      { numRuns: 300 }
    );
  });

  it('Prediction edit and delete succeed if and only if clock < cutoff (Req 9.7, 27.40)', () => {
    fc.assert(
      fc.property(eventTimelineArb, fc.date(), (timeline, clock) => {
        const canModify = canModifyPrediction(timeline, clock);
        expect(canModify).toBe(clock.getTime() < timeline.predictionCutoffAt.getTime());
      }),
      { numRuns: 200 }
    );
  });
});

describe('Property 24: Follow and unfollow are idempotent', () => {
  it('Any sequence of follow and unfollow is idempotent and tracks the last action (Req 26.4, 26.5)', () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.array(fc.constantFrom<'follow' | 'unfollow'>('follow', 'unfollow'), { minLength: 1, maxLength: 20 }),
        (userId, eventId, operations) => {
          let state = createEmptyFollowState();

          for (const op of operations) {
            if (op === 'follow') {
              state = followEvent(state, userId, eventId);
            } else {
              state = unfollowEvent(state, userId, eventId);
            }
          }

          const lastOp = operations[operations.length - 1];
          const following = isFollowing(state, userId, eventId);

          if (lastOp === 'follow') {
            expect(following).toBe(true);
            expect(state.follows.size).toBe(1);
          } else {
            expect(following).toBe(false);
            expect(state.follows.size).toBe(0);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Repeating follow k times has the exact same effect as following once (Req 26.4)', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), fc.integer({ min: 1, max: 10 }), (userId, eventId, k) => {
        let state = createEmptyFollowState();
        for (let i = 0; i < k; i++) {
          state = followEvent(state, userId, eventId);
        }
        expect(isFollowing(state, userId, eventId)).toBe(true);
        expect(state.follows.size).toBe(1);
      }),
      { numRuns: 50 }
    );
  });

  it('Repeating unfollow k times has the exact same effect as unfollowing once (Req 26.5)', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), fc.integer({ min: 1, max: 10 }), (userId, eventId, k) => {
        let state = createEmptyFollowState();
        state = followEvent(state, userId, eventId);
        for (let i = 0; i < k; i++) {
          state = unfollowEvent(state, userId, eventId);
        }
        expect(isFollowing(state, userId, eventId)).toBe(false);
        expect(state.follows.size).toBe(0);
      }),
      { numRuns: 50 }
    );
  });
});
