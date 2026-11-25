// src/domain/demo/types.ts
// Pure types for Showcase_Demo and Demo_Sandbox (Task 29)
// Requirements: 20.1-20.34, 23.14, 23.36-23.43

export type DemoScope = 'none' | 'showcase' | 'template' | 'sandbox';

export type DemoActorKind =
  | 'anonymous'
  | 'user'
  | 'demo_operator'
  | 'demo_persona'
  | 'admin'
  | 'service_role';

export interface DemoSandboxRecord {
  id: string;
  ownerId: string;
  clockAt: string; // ISO 8601 string
  createdAt: string; // ISO 8601 string
  expiresAt: string; // ISO 8601 string
  /** Set by reset or by a restart after expiry (demo_sandboxes.retired_at); a retired sandbox is never usable and only the worker deletes it. */
  retiredAt?: string | null;
}

export interface DemoCapsuleState {
  id: string;
  sandboxId: string | null;
  demoScope: DemoScope;
  status: 'FILLING' | 'SEALED' | 'OPENED' | 'CANCELLED';
  sealingDeadline?: string | null;
  opensAt?: string | null;
  effectiveOpensAt?: string | null;
  snapshotLabel?: string | null;
}

export interface DemoEventState {
  id: string;
  slug: string;
  sandboxId: string | null;
  demoScope: DemoScope;
  startsAt: string;
  endsAt: string;
  phase: 'BEFORE' | 'DURING' | 'AFTER';
  snapshotLabel?: string | null;
}

export interface FastForwardEvaluation {
  valid: boolean;
  errorCode?: 'TT_DEMO_TARGET_INVALID' | 'TT_DEMO_NOT_OWNER' | 'TT_DEMO_READ_ONLY' | 'TT_DEMO_EXPIRED';
  message?: string;
  newClock?: string;
}

export interface SimulatedAcceptEvaluation {
  valid: boolean;
  errorCode?: 'TT_DEMO_NOT_PERSONA' | 'TT_DEMO_NOT_OWNER' | 'TT_DEMO_READ_ONLY' | 'TT_DEMO_EXPIRED';
  message?: string;
  simulated: boolean;
}

export interface SimulatedVoteEvaluation {
  valid: boolean;
  errorCode?: 'TT_DEMO_NOT_PERSONA' | 'TT_DEMO_NOT_OWNER' | 'TT_DEMO_READ_ONLY' | 'TT_DEMO_EXPIRED';
  message?: string;
  simulated: boolean;
}

export const DEMO_ERROR_CODES = {
  CAPACITY: 'TT_DEMO_CAPACITY',
  TARGET_INVALID: 'TT_DEMO_TARGET_INVALID',
  NOT_OWNER: 'TT_DEMO_NOT_OWNER',
  READ_ONLY: 'TT_DEMO_READ_ONLY',
  NOT_PERSONA: 'TT_DEMO_NOT_PERSONA',
  UPLOADS_DISABLED: 'TT_DEMO_UPLOADS_DISABLED',
  EXPIRED: 'TT_DEMO_EXPIRED',
  ACTIVE_EXISTS: 'TT_DEMO_ACTIVE_EXISTS',
} as const;

export const DEMO_CONSTANTS = {
  MAX_ACTIVE_SANDBOXES: 200,
  SANDBOX_EXPIRY_HOURS: 24,
  FAST_FORWARD_EVENT_PADDING_HOURS: 24,
} as const;
