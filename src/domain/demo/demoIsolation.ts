// src/domain/demo/demoIsolation.ts
// Pure model for Demo isolation, boundaries, multi-sandbox execution, and immutability invariants
// Requirements: 20.4, 20.9, 20.11, 20.12, 20.14, 20.16, 20.17, 20.18, 20.19, 20.20, 20.21, 20.22, 20.23, 20.24, 20.25, 20.26, 20.29, 20.31, 23.14, 23.36-23.43

import {
  DEMO_CONSTANTS,
  DEMO_ERROR_CODES,
  type DemoActorKind,
  type DemoCapsuleState,
  type DemoEventState,
  type DemoSandboxRecord,
  type DemoScope,
  type FastForwardEvaluation,
  type SimulatedAcceptEvaluation,
  type SimulatedVoteEvaluation,
} from './types';
import { calculateFastForwardLimit, validateFastForwardTarget, materializeSandboxTransitions } from './fastForward';

export interface SandboxData {
  sandbox: DemoSandboxRecord;
  capsules: DemoCapsuleState[];
  events: DemoEventState[];
  simulatedAccepts: Array<{ invitationId: string; personaId: string; simulated: boolean }>;
  simulatedVotes: Array<{ requestId: string; personaId: string; decision: 'accept' | 'reject'; simulated: boolean }>;
  contributions: Array<{ id: string; capsuleId: string; text: string }>;
}

export interface DemoSystemState {
  serverTime: string; // ISO 8601 string
  showcase: {
    capsules: DemoCapsuleState[];
    events: DemoEventState[];
  };
  nonDemo: {
    capsules: DemoCapsuleState[];
    events: DemoEventState[];
  };
  template: {
    initialClockAt: string;
    capsules: DemoCapsuleState[];
    events: DemoEventState[];
  };
  sandboxes: Map<string, SandboxData>;
}

export function createInitialSystemState(serverTime: string = '2026-06-01T12:00:00Z'): DemoSystemState {
  return {
    serverTime,
    showcase: {
      capsules: [
        {
          id: 'showcase-cap-before',
          sandboxId: null,
          demoScope: 'showcase',
          status: 'SEALED',
          opensAt: '2026-07-01T12:00:00Z',
          snapshotLabel: 'Before opening',
        },
        {
          id: 'showcase-cap-after',
          sandboxId: null,
          demoScope: 'showcase',
          status: 'OPENED',
          opensAt: '2026-05-01T12:00:00Z',
          snapshotLabel: 'After opening',
        },
      ],
      events: [
        {
          id: 'showcase-evt-1',
          slug: 'demo-launch-showcase',
          sandboxId: null,
          demoScope: 'showcase',
          startsAt: '2026-05-10T12:00:00Z',
          endsAt: '2026-05-20T12:00:00Z',
          phase: 'AFTER',
          snapshotLabel: 'After opening',
        },
      ],
    },
    nonDemo: {
      capsules: [
        {
          id: 'prod-cap-1',
          sandboxId: null,
          demoScope: 'none',
          status: 'SEALED',
          opensAt: '2027-01-01T00:00:00Z',
        },
        {
          id: 'prod-cap-2',
          sandboxId: null,
          demoScope: 'none',
          status: 'FILLING',
          sealingDeadline: '2026-08-01T00:00:00Z',
        },
      ],
      events: [
        {
          id: 'prod-evt-1',
          slug: 'real-community-event',
          sandboxId: null,
          demoScope: 'none',
          startsAt: '2026-09-01T00:00:00Z',
          endsAt: '2026-09-05T00:00:00Z',
          phase: 'BEFORE',
        },
      ],
    },
    template: {
      initialClockAt: '2026-06-01T12:00:00Z',
      capsules: [
        {
          id: 'tpl-cap-filling',
          sandboxId: null,
          demoScope: 'template',
          status: 'FILLING',
          sealingDeadline: '2026-06-05T12:00:00Z',
        },
        {
          id: 'tpl-cap-sealed',
          sandboxId: null,
          demoScope: 'template',
          status: 'SEALED',
          opensAt: '2026-06-10T12:00:00Z',
        },
      ],
      events: [
        {
          id: 'tpl-evt-1',
          slug: 'demo-festival',
          sandboxId: null,
          demoScope: 'template',
          startsAt: '2026-06-02T12:00:00Z',
          endsAt: '2026-06-04T12:00:00Z',
          phase: 'BEFORE',
        },
      ],
    },
    sandboxes: new Map(),
  };
}

/**
 * Starts a new sandbox or returns existing active sandbox for the operator.
 * Enforces 200 active sandbox cap (Req 20.22, 20.23, 20.24).
 */
export function startSandbox(
  state: DemoSystemState,
  operatorId: string,
  sandboxIdToCreate: string = `sb-${Math.random().toString(36).slice(2, 9)}`
): { success: boolean; sandboxId?: string; errorCode?: string } {
  const nowMs = new Date(state.serverTime).getTime();

  // Check if caller already owns an active sandbox
  for (const [sId, sData] of state.sandboxes.entries()) {
    if (sData.sandbox.ownerId === operatorId) {
      const expMs = new Date(sData.sandbox.expiresAt).getTime();
      if (expMs > nowMs && !sData.sandbox.retiredAt) {
        return { success: true, sandboxId: sId };
      }
    }
  }

  // Count active sandboxes
  let activeCount = 0;
  for (const sData of state.sandboxes.values()) {
    const expMs = new Date(sData.sandbox.expiresAt).getTime();
    if (expMs > nowMs && !sData.sandbox.retiredAt) {
      activeCount++;
    }
  }

  if (activeCount >= DEMO_CONSTANTS.MAX_ACTIVE_SANDBOXES) {
    return { success: false, errorCode: DEMO_ERROR_CODES.CAPACITY };
  }

  // Retire (never delete) the caller's own expired sandbox so a new one is admitted; the worker deletes it later
  for (const sData of state.sandboxes.values()) {
    if (sData.sandbox.ownerId === operatorId && !sData.sandbox.retiredAt) {
      sData.sandbox.retiredAt = state.serverTime;
    }
  }

  // Clone from template
  const createdAt = state.serverTime;
  const expiresAt = new Date(nowMs + DEMO_CONSTANTS.SANDBOX_EXPIRY_HOURS * 3600 * 1000).toISOString();

  const clonedCapsules: DemoCapsuleState[] = state.template.capsules.map((c, i) => ({
    ...c,
    id: `${sandboxIdToCreate}-cap-${i}`,
    sandboxId: sandboxIdToCreate,
    demoScope: 'sandbox',
  }));

  const clonedEvents: DemoEventState[] = state.template.events.map((e, i) => ({
    ...e,
    id: `${sandboxIdToCreate}-evt-${i}`,
    sandboxId: sandboxIdToCreate,
    demoScope: 'sandbox',
  }));

  const newSandbox: DemoSandboxRecord = {
    id: sandboxIdToCreate,
    ownerId: operatorId,
    clockAt: state.template.initialClockAt,
    createdAt,
    expiresAt,
  };

  state.sandboxes.set(sandboxIdToCreate, {
    sandbox: newSandbox,
    capsules: clonedCapsules,
    events: clonedEvents,
    simulatedAccepts: [],
    simulatedVotes: [],
    contributions: [],
  });

  return { success: true, sandboxId: sandboxIdToCreate };
}

/**
 * Advances the Demo_Clock of caller's own sandbox.
 * Rejects non-owners, expired sandboxes, and targets outside bounds (Req 20.12, 20.13, 20.14, 20.25).
 */
export function fastForwardSandbox(
  state: DemoSystemState,
  sandboxId: string,
  callerId: string,
  targetTime: string | Date
): FastForwardEvaluation {
  const sData = state.sandboxes.get(sandboxId);
  if (!sData) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.NOT_OWNER };
  }

  if (sData.sandbox.ownerId !== callerId || sData.sandbox.retiredAt) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.NOT_OWNER };
  }

  const nowMs = new Date(state.serverTime).getTime();
  const expMs = new Date(sData.sandbox.expiresAt).getTime();
  if (nowMs >= expMs) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.EXPIRED };
  }

  const limit = calculateFastForwardLimit(sData.capsules, sData.events);
  const validation = validateFastForwardTarget(sData.sandbox.clockAt, targetTime, limit);

  if (!validation.valid || !validation.newClock) {
    return validation;
  }

  // Advance clock and materialize transitions synchronously
  sData.sandbox.clockAt = validation.newClock;
  const transitioned = materializeSandboxTransitions(validation.newClock, sData.capsules, sData.events);
  sData.capsules = transitioned.capsules;
  sData.events = transitioned.events;

  return { valid: true, newClock: validation.newClock };
}

/**
 * Resets caller's own sandbox (Req 20.16). Mirrors public.demo_reset after remediation KH-1..KH-4: the old sandbox is RETIRED (never deleted
 * here), a NEW sandbox for the same owner is created with the same createdAt and expiresAt (no expiry extension) and the template clock, and the
 * template is cloned into it. The caller must switch to the returned sandboxId. Only cleanupExpiredSandboxes (the trusted worker) deletes rows.
 */
export function resetSandbox(
  state: DemoSystemState,
  sandboxId: string,
  callerId: string,
  newSandboxId: string = `${sandboxId}-r${state.sandboxes.size}`
): { success: boolean; errorCode?: string; sandboxId?: string; previousSandboxId?: string } {
  const sData = state.sandboxes.get(sandboxId);
  if (!sData || sData.sandbox.ownerId !== callerId || sData.sandbox.retiredAt) {
    return { success: false, errorCode: DEMO_ERROR_CODES.NOT_OWNER };
  }

  const nowMs = new Date(state.serverTime).getTime();
  const expMs = new Date(sData.sandbox.expiresAt).getTime();
  if (nowMs >= expMs) {
    return { success: false, errorCode: DEMO_ERROR_CODES.EXPIRED };
  }

  sData.sandbox.retiredAt = state.serverTime;

  state.sandboxes.set(newSandboxId, {
    sandbox: {
      id: newSandboxId,
      ownerId: callerId,
      clockAt: state.template.initialClockAt,
      createdAt: sData.sandbox.createdAt,
      expiresAt: sData.sandbox.expiresAt,
      retiredAt: null,
    },
    capsules: state.template.capsules.map((c, i) => ({
      ...c,
      id: `${newSandboxId}-cap-${i}`,
      sandboxId: newSandboxId,
      demoScope: 'sandbox',
    })),
    events: state.template.events.map((e, i) => ({
      ...e,
      id: `${newSandboxId}-evt-${i}`,
      sandboxId: newSandboxId,
      demoScope: 'sandbox',
    })),
    simulatedAccepts: [],
    simulatedVotes: [],
    contributions: [],
  });

  return { success: true, sandboxId: newSandboxId, previousSandboxId: sandboxId };
}
/**
 * Simulates invitation acceptance for a Demo_Persona in the caller's sandbox (Req 20.17, 20.18, 20.19).
 */
export function simulateAccept(
  state: DemoSystemState,
  sandboxId: string,
  callerId: string,
  invitationId: string,
  personaId: string,
  isPersona: boolean
): SimulatedAcceptEvaluation {
  const sData = state.sandboxes.get(sandboxId);
  if (!sData || sData.sandbox.ownerId !== callerId || sData.sandbox.retiredAt) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.NOT_OWNER, simulated: false };
  }

  const nowMs = new Date(state.serverTime).getTime();
  const expMs = new Date(sData.sandbox.expiresAt).getTime();
  if (nowMs >= expMs) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.EXPIRED, simulated: false };
  }

  if (!isPersona) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.NOT_PERSONA, simulated: false };
  }

  sData.simulatedAccepts.push({
    invitationId,
    personaId,
    simulated: true,
  });

  return { valid: true, simulated: true };
}

/**
 * Simulates early-open vote for a Demo_Persona in the caller's sandbox (Req 20.17, 20.18, 20.19).
 */
export function simulateVote(
  state: DemoSystemState,
  sandboxId: string,
  callerId: string,
  requestId: string,
  personaId: string,
  decision: 'accept' | 'reject',
  isPersona: boolean
): SimulatedVoteEvaluation {
  const sData = state.sandboxes.get(sandboxId);
  if (!sData || sData.sandbox.ownerId !== callerId || sData.sandbox.retiredAt) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.NOT_OWNER, simulated: false };
  }

  const nowMs = new Date(state.serverTime).getTime();
  const expMs = new Date(sData.sandbox.expiresAt).getTime();
  if (nowMs >= expMs) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.EXPIRED, simulated: false };
  }

  if (!isPersona) {
    return { valid: false, errorCode: DEMO_ERROR_CODES.NOT_PERSONA, simulated: false };
  }

  sData.simulatedVotes.push({
    requestId,
    personaId,
    decision,
    simulated: true,
  });

  return { valid: true, simulated: true };
}

/**
 * Adds a contribution to a sandbox capsule, blocking media uploads (Req 20.29).
 */
export function addSandboxContribution(
  state: DemoSystemState,
  sandboxId: string,
  callerId: string,
  capsuleId: string,
  text: string,
  hasMediaUpload: boolean
): { success: boolean; errorCode?: string } {
  if (hasMediaUpload) {
    return { success: false, errorCode: DEMO_ERROR_CODES.UPLOADS_DISABLED };
  }

  const sData = state.sandboxes.get(sandboxId);
  if (!sData || sData.sandbox.ownerId !== callerId) {
    return { success: false, errorCode: DEMO_ERROR_CODES.NOT_OWNER };
  }

  sData.contributions.push({
    id: `contrib-${sData.contributions.length + 1}`,
    capsuleId,
    text,
  });

  return { success: true };
}

/**
 * Rejects write attempts on Showcase_Demo records for all 5 actor types (Req 20.4, 23.36).
 */
export function attemptWriteShowcase(
  _actorKind: DemoActorKind,
  _targetRecordId: string
): { success: boolean; errorCode: string } {
  return { success: false, errorCode: DEMO_ERROR_CODES.READ_ONLY };
}

/**
 * Rejects write attempts outside sandbox by anonymous operators (Req 20.31, 23.43).
 */
export function attemptWriteOutsideSandbox(
  isAnonymous: boolean,
  targetScope: DemoScope
): { success: boolean; errorCode?: string } {
  if (isAnonymous && targetScope !== 'sandbox') {
    return { success: false, errorCode: 'TT_FORBIDDEN' };
  }
  return { success: true };
}

/**
 * Trusted worker: deletes expired or retired sandboxes without touching other sandboxes, showcase, or non-demo rows (Req 20.26, 23.39).
 */
export function cleanupExpiredSandboxes(state: DemoSystemState): { deletedCount: number } {
  const nowMs = new Date(state.serverTime).getTime();
  let deletedCount = 0;

  for (const [id, sData] of Array.from(state.sandboxes.entries())) {
    const expMs = new Date(sData.sandbox.expiresAt).getTime();
    if (expMs <= nowMs || sData.sandbox.retiredAt) {
      state.sandboxes.delete(id);
      deletedCount++;
    }
  }

  return { deletedCount };
}
