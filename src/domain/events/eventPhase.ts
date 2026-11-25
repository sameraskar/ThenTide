// Pure reference implementation for Event phases, predictions freezing, and record kind rules (Task 19.11, Property 11)
// Requirements: 9.1, 9.2, 9.4, 9.5, 9.6, 9.7, 9.9, 9.11, 9.12, 9.13, 9.14, 10.6

import type { DemoScope, EventPhase, EventRecordKind } from './types';

export interface EventPhaseInput {
  startsAt: Date;
  endsAt: Date;
  predictionCutoffAt: Date;
  demoScope?: DemoScope;
  snapshotPhase?: EventPhase | null;
}

/**
 * Derives the active phase of an event given the clock time.
 * Req 9.1, 9.22, 9.23.
 */
export function deriveEventPhase(event: EventPhaseInput, clock: Date): EventPhase {
  if (event.demoScope === 'showcase' && event.snapshotPhase) {
    return event.snapshotPhase;
  }

  const clockTime = clock.getTime();
  const startTime = event.startsAt.getTime();
  const endTime = event.endsAt.getTime();

  if (clockTime < startTime) {
    return 'BEFORE';
  } else if (clockTime <= endTime) {
    return 'DURING';
  } else {
    return 'AFTER';
  }
}

/**
 * Derives whether predictions for the event are frozen at the given clock time.
 * Req 9.2, 9.5.
 */
export function isPredictionsFrozen(event: EventPhaseInput, clock: Date): boolean {
  if (event.demoScope === 'showcase' && event.snapshotPhase) {
    return event.snapshotPhase === 'DURING' || event.snapshotPhase === 'AFTER';
  }

  return clock.getTime() >= event.predictionCutoffAt.getTime();
}

/**
 * Derives which Event_Record kind is allowed at the given clock time.
 * Returns null if no record kind is permitted (e.g. frozen Before window).
 * Req 9.14.
 */
export function deriveAllowedRecordKind(event: EventPhaseInput, clock: Date): EventRecordKind | null {
  if (event.demoScope === 'showcase' && event.snapshotPhase) {
    switch (event.snapshotPhase) {
      case 'BEFORE':
        return 'prediction';
      case 'DURING':
        return 'live_experience';
      case 'AFTER':
        return 'event_reflection';
    }
  }

  const clockTime = clock.getTime();
  const cutoffTime = event.predictionCutoffAt.getTime();
  const startTime = event.startsAt.getTime();
  const endTime = event.endsAt.getTime();

  if (clockTime < cutoffTime) {
    return 'prediction';
  } else if (clockTime >= startTime && clockTime <= endTime) {
    return 'live_experience';
  } else if (clockTime > endTime) {
    return 'event_reflection';
  } else {
    // Sub-state of Before: predictions are frozen, live experience not yet open
    return null;
  }
}

/**
 * Validates whether an existing prediction can be edited or deleted.
 * Succeeds only before prediction cutoff.
 * Req 9.4, 9.7, 27.40.
 */
export function canModifyPrediction(event: EventPhaseInput, clock: Date): boolean {
  if (event.demoScope === 'showcase') {
    return false; // Showcase is read-only
  }
  return clock.getTime() < event.predictionCutoffAt.getTime();
}
