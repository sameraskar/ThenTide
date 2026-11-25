// Pure TypeScript reference models for opening-date arithmetic and time-derived states.
// They mirror app.add_horizon, app.capsule_state, app.invitation_state and app.eor_state in
// supabase/migrations/0004_helpers_effective_status.sql (design.md: "Effective_Status derivation",
// "Date/time rules"). Framework independent: no React, Next.js, DOM or Supabase imports.
// This is a model, not a client-side authority: the database decides (Req 21.13).

export type OpeningHorizon = 'P30D' | 'P6M' | 'P1Y' | 'P3Y' | 'P5Y';
export type CapsuleKind = 'personal' | 'group' | 'annual';
export type CapsuleStatus = 'DRAFT' | 'FILLING' | 'SEALED' | 'OPENED' | 'CANCELLED';
export type DemoScope = 'none' | 'showcase' | 'template' | 'sandbox';
export type InvitationStatus = 'INVITED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';
export type EorStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

const HOUR_MS = 3_600_000;
const MONTHS_BY_HORIZON: Record<Exclude<OpeningHorizon, 'P30D'>, number> = {
  P6M: 6,
  P1Y: 12,
  P3Y: 36,
  P5Y: 60,
};

/** Last day of a UTC month (monthIndex 0 to 11), Gregorian leap-year rules. */
function lastDayOfMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * Opening_Timestamp for a sealing instant and a horizon (Req 25.9 to 25.12).
 * P30D is exactly 720 hours. Month and year horizons use UTC calendar arithmetic: the UTC time of
 * day is kept and the day is clamped to the last day of the target month.
 */
export function addHorizonReference(sealedAt: Date, horizon: OpeningHorizon): Date {
  const ms = sealedAt.getTime();
  if (horizon === 'P30D') {
    return new Date(ms + 720 * HOUR_MS);
  }
  const months = MONTHS_BY_HORIZON[horizon];
  const total = sealedAt.getUTCFullYear() * 12 + sealedAt.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const monthIndex = total - year * 12;
  const day = Math.min(sealedAt.getUTCDate(), lastDayOfMonth(year, monthIndex));
  const result = new Date(ms);
  result.setUTCFullYear(year, monthIndex, day);
  return result;
}

export interface CapsuleStateInput {
  kind: CapsuleKind;
  /** Persisted status. */
  status: CapsuleStatus;
  sealingDeadline: Date;
  sealedAt: Date | null;
  opensAt: Date | null;
  /** capsules.opening_horizon (mirror of the in-force version). */
  openingHorizon: OpeningHorizon;
  /** Horizon of the in-force contract version row, null when that row is missing (group only). */
  inForceHorizon: OpeningHorizon | null;
  /** Rows of capsule_members (frozen roster after the deadline). */
  memberCount: number;
  demoScope: DemoScope;
}

/** Clock sources. `sandboxClock` is the Demo_Clock of the row's sandbox; null when the sandbox row is missing. */
export interface Clocks {
  realNow: Date;
  sandboxClock: Date | null;
}

export interface CapsuleState {
  status: CapsuleStatus;
  sealedAt: Date | null;
  opensAt: Date | null;
  /** Clock used; null for showcase and template rows. */
  clock: Date | null;
}

const FIXED_SCOPES: readonly DemoScope[] = ['showcase', 'template'];

/** app.clock_for: the sandbox clock only for demo_scope = 'sandbox', otherwise the real clock. */
function resolveClock(scope: DemoScope, clocks: Clocks): Date | null {
  return scope === 'sandbox' ? clocks.sandboxClock : clocks.realNow;
}

/** Mirror of app.capsule_state (Req 3.6, 3.13, 5.9, 5.11, 25.9 to 25.12). Writes nothing. */
export function deriveCapsuleState(c: CapsuleStateInput, clocks: Clocks): CapsuleState {
  if (FIXED_SCOPES.includes(c.demoScope)) {
    return { status: c.status, sealedAt: c.sealedAt, opensAt: c.opensAt, clock: null };
  }

  const t = resolveClock(c.demoScope, clocks);
  const state: CapsuleState = { status: c.status, sealedAt: c.sealedAt, opensAt: c.opensAt, clock: t };
  if (t === null) {
    return state; // SQL comparisons against a null clock are never true
  }

  const tMs = t.getTime();
  if (c.status === 'FILLING' && tMs >= c.sealingDeadline.getTime()) {
    let horizon: OpeningHorizon;
    if (c.kind === 'group') {
      if (c.memberCount < 2) {
        return { status: 'CANCELLED', sealedAt: null, opensAt: null, clock: t };
      }
      horizon = c.inForceHorizon ?? c.openingHorizon;
    } else {
      horizon = c.openingHorizon;
    }
    const opensAt = addHorizonReference(c.sealingDeadline, horizon);
    return {
      status: tMs >= opensAt.getTime() ? 'OPENED' : 'SEALED',
      sealedAt: c.sealingDeadline,
      opensAt,
      clock: t,
    };
  }
  if (c.status === 'SEALED' && c.opensAt !== null && tMs >= c.opensAt.getTime()) {
    return { ...state, status: 'OPENED' };
  }
  return state;
}

export interface InvitationStateInput {
  status: InvitationStatus;
  expiresAt: Date;
  demoScope: DemoScope;
  /** The invitation's capsule; null when the row is missing. */
  capsule: CapsuleStateInput | null;
}

/** Mirror of app.invitation_state (Req 6.10): INVITED expires at expires_at or when the capsule is not effectively FILLING. */
export function deriveInvitationState(i: InvitationStateInput, clocks: Clocks): InvitationStatus {
  if (i.status !== 'INVITED' || FIXED_SCOPES.includes(i.demoScope)) {
    return i.status;
  }
  const t = resolveClock(i.demoScope, clocks);
  if (t !== null && t.getTime() >= i.expiresAt.getTime()) {
    return 'EXPIRED';
  }
  if (i.capsule === null) {
    return 'EXPIRED';
  }
  return deriveCapsuleState(i.capsule, clocks).status === 'FILLING' ? i.status : 'EXPIRED';
}

export interface EorStateInput {
  status: EorStatus;
  expiresAt: Date;
  demoScope: DemoScope;
}

/** Mirror of app.eor_state (Req 7.23): PENDING expires at expires_at. */
export function deriveEorState(r: EorStateInput, clocks: Clocks): EorStatus {
  if (r.status !== 'PENDING' || FIXED_SCOPES.includes(r.demoScope)) {
    return r.status;
  }
  const t = resolveClock(r.demoScope, clocks);
  return t !== null && t.getTime() >= r.expiresAt.getTime() ? 'EXPIRED' : r.status;
}
