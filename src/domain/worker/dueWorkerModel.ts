// src/domain/worker/dueWorkerModel.ts
// Pure TypeScript reference model for Due_Worker transition evaluation (Req 3.6, 3.14, 21.5, 21.6, 21.9, 21.13; Property 27).
// Framework independent: no database, Deno, or network dependencies.

export interface CapsuleModel {
  id: string;
  kind: 'personal' | 'group' | 'annual';
  status: 'DRAFT' | 'FILLING' | 'SEALED' | 'OPENED' | 'CANCELLED';
  sealing_deadline: number;
  opens_at: number;
  member_count: number;
  sealed_at?: number | null;
  opened_at?: number | null;
  cancelled_at?: number | null;
}

export interface TransitionOutcome {
  capsule: CapsuleModel;
  transitionApplied: boolean;
  action?: 'SEAL' | 'CANCEL' | 'OPEN' | 'NONE';
}

/**
 * Pure transition function modeling Due_Worker lifecycle steps.
 * Evaluates whether a capsule transitions state at the given clock instant.
 */
export function evaluateDueTransition(c: CapsuleModel, clock: number): TransitionOutcome {
  const current = { ...c };

  // Step a & b: FILLING past deadline
  if (current.status === 'FILLING' && clock >= current.sealing_deadline) {
    if (current.kind === 'group' && current.member_count < 2) {
      current.status = 'CANCELLED';
      current.cancelled_at = current.sealing_deadline;
      return { capsule: current, transitionApplied: true, action: 'CANCEL' };
    }

    current.sealed_at = current.sealing_deadline;
    if (clock >= current.opens_at) {
      current.status = 'OPENED';
      current.opened_at = clock;
      return { capsule: current, transitionApplied: true, action: 'OPEN' };
    }

    current.status = 'SEALED';
    return { capsule: current, transitionApplied: true, action: 'SEAL' };
  }

  // Step e: SEALED past opens_at
  if (current.status === 'SEALED' && clock >= current.opens_at) {
    current.status = 'OPENED';
    current.opened_at = clock;
    return { capsule: current, transitionApplied: true, action: 'OPEN' };
  }

  return { capsule: current, transitionApplied: false, action: 'NONE' };
}
