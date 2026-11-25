// Pure reference-model property tests. NOT a comparison with app.add_horizon / app.capsule_state;
// that SQL comparison is DEFERRED with the database tests (Req 23.50).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addHorizonReference,
  deriveCapsuleState,
  deriveEorState,
  deriveInvitationState,
  type CapsuleStateInput,
  type CapsuleStatus,
  type Clocks,
  type OpeningHorizon,
} from './reference';

const PARAMS = { numRuns: 200, seed: 20261204 } as const;
const HORIZONS: OpeningHorizon[] = ['P30D', 'P6M', 'P1Y', 'P3Y', 'P5Y'];
const MONTH_HORIZONS: Array<[OpeningHorizon, number]> = [
  ['P6M', 6],
  ['P1Y', 12],
  ['P3Y', 36],
  ['P5Y', 60],
];
const DAY = 86_400_000;
const MIN_MS = Date.UTC(1970, 0, 1);
const MAX_MS = Date.UTC(2400, 0, 1);

const horizonArb = fc.constantFrom(...HORIZONS);

// Instants between 1970 and 2400, biased towards month ends, 29 February and year boundaries.
const biasedInstant = fc
  .record({
    year: fc.integer({ min: 1970, max: 2399 }),
    month: fc.oneof(fc.integer({ min: 0, max: 11 }), fc.constantFrom(0, 1, 11)),
    day: fc.oneof(fc.integer({ min: 1, max: 31 }), fc.constantFrom(28, 29, 30, 31)),
    ms: fc.integer({ min: 0, max: DAY - 1 }),
  })
  .map(({ year, month, day, ms }) => new Date(Date.UTC(year, month, day) + ms));
const instantArb = fc.oneof(
  biasedInstant,
  fc.integer({ min: MIN_MS, max: MAX_MS }).map((ms) => new Date(ms)),
);

// Independent model: step the calendar one month at a time with an explicit days-in-month table.
function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}
function daysIn(y: number, m: number): number {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m]!;
}
function stepMonths(d: Date, n: number): { y: number; m: number; day: number } {
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth();
  for (let i = 0; i < n; i += 1) {
    m += 1;
    if (m === 12) {
      m = 0;
      y += 1;
    }
  }
  return { y, m, day: Math.min(d.getUTCDate(), daysIn(y, m)) };
}
function timeOfDay(d: Date): number {
  return d.getTime() - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

describe('Property 2: Opening date arithmetic (pure reference model)', () => {
  it('is strictly after the input for every horizon', () => {
    fc.assert(
      fc.property(instantArb, horizonArb, (ts, h) => {
        expect(addHorizonReference(ts, h).getTime()).toBeGreaterThan(ts.getTime());
      }),
      PARAMS,
    );
  });

  it('P30D equals exactly +720 hours in UTC', () => {
    fc.assert(
      fc.property(instantArb, (ts) => {
        expect(addHorizonReference(ts, 'P30D').getTime() - ts.getTime()).toBe(720 * 3_600_000);
      }),
      PARAMS,
    );
  });

  it('P6M, P1Y, P3Y, P5Y keep the UTC time of day and clamp the day to the target month', () => {
    fc.assert(
      fc.property(instantArb, fc.constantFrom(...MONTH_HORIZONS), (ts, [h, n]) => {
        const out = addHorizonReference(ts, h);
        const expected = stepMonths(ts, n);
        expect(timeOfDay(out)).toBe(timeOfDay(ts));
        expect(out.getUTCFullYear()).toBe(expected.y);
        expect(out.getUTCMonth()).toBe(expected.m);
        expect(out.getUTCDate()).toBe(expected.day);
      }),
      PARAMS,
    );
  });

  it('is monotonic (non-decreasing) in the input', () => {
    fc.assert(
      fc.property(instantArb, instantArb, horizonArb, (a, b, h) => {
        const [lo, hi] = a.getTime() <= b.getTime() ? [a, b] : [b, a];
        expect(addHorizonReference(lo, h).getTime()).toBeLessThanOrEqual(addHorizonReference(hi, h).getTime());
      }),
      PARAMS,
    );
  });

  it('clamps month ends and leap days (examples)', () => {
    const at = (iso: string) => new Date(iso);
    expect(addHorizonReference(at('2027-08-31T10:20:30.123Z'), 'P6M').toISOString()).toBe('2028-02-29T10:20:30.123Z');
    expect(addHorizonReference(at('2028-02-29T23:59:59.999Z'), 'P1Y').toISOString()).toBe('2029-02-28T23:59:59.999Z');
    expect(addHorizonReference(at('2028-02-29T00:00:00.000Z'), 'P5Y').toISOString()).toBe('2033-02-28T00:00:00.000Z');
    expect(addHorizonReference(at('2026-12-31T00:00:00.000Z'), 'P30D').toISOString()).toBe('2027-01-30T00:00:00.000Z');
  });
});

describe('Property 6: Time-derived states are correct and monotonic (pure reference model)', () => {
  const T0 = Date.UTC(2030, 0, 1);
  const RANK: Record<CapsuleStatus, number> = { DRAFT: -1, FILLING: 0, SEALED: 1, OPENED: 2, CANCELLED: 3 };

  const capsuleArb = fc.record({
    kind: fc.constantFrom('personal', 'group') as fc.Arbitrary<'personal' | 'group'>,
    deadlineMs: fc.integer({ min: T0, max: T0 + 400 * DAY }),
    horizon: horizonArb,
    inForce: fc.option(horizonArb, { nil: null }),
    memberCount: fc.integer({ min: 0, max: 6 }),
    persistSealed: fc.boolean(),
  });

  type Gen = typeof capsuleArb extends fc.Arbitrary<infer T> ? T : never;

  function build(g: Gen, scope: CapsuleStateInput['demoScope'] = 'none'): CapsuleStateInput {
    const deadline = new Date(g.deadlineMs);
    const horizon = g.kind === 'group' && g.inForce !== null ? g.inForce : g.horizon;
    return {
      kind: g.kind,
      status: 'FILLING',
      sealingDeadline: deadline,
      sealedAt: null,
      opensAt: null,
      openingHorizon: horizon,
      inForceHorizon: g.kind === 'group' ? g.inForce : null,
      memberCount: g.memberCount,
      demoScope: scope,
    };
  }

  // Strictly increasing clock sequence spanning before the deadline to well after a 5-year horizon.
  const clockSeqArb = fc
    .array(fc.integer({ min: 0, max: 400 * DAY }), { minLength: 2, maxLength: 12 })
    .map((steps) => {
      let t = T0 - 30 * DAY;
      return steps.map((s) => (t += s + 1));
    })
    .chain((seq) =>
      fc.constant([...seq, ...[1, 2, 3, 6].map((y) => seq[seq.length - 1]! + y * 366 * DAY)]),
    );

  const clocksAt = (ms: number): Clocks => ({ realNow: new Date(ms), sandboxClock: new Date(ms) });

  it('seals at the deadline, opens at opens_at, cancels groups under 2 members', () => {
    fc.assert(
      fc.property(capsuleArb, fc.integer({ min: T0 - 30 * DAY, max: T0 + 7 * 366 * DAY }), (g, nowMs) => {
        const c = build(g);
        const s = deriveCapsuleState(c, clocksAt(nowMs));
        const deadline = c.sealingDeadline.getTime();
        if (nowMs < deadline) {
          expect(s.status).toBe('FILLING');
          expect(s.sealedAt).toBeNull();
          return;
        }
        if (c.kind === 'group' && c.memberCount < 2) {
          expect(s).toMatchObject({ status: 'CANCELLED', sealedAt: null, opensAt: null });
          return;
        }
        const h = c.kind === 'group' ? (c.inForceHorizon ?? c.openingHorizon) : c.openingHorizon;
        const opensAt = addHorizonReference(c.sealingDeadline, h);
        expect(s.sealedAt?.getTime()).toBe(deadline);
        expect(s.opensAt?.getTime()).toBe(opensAt.getTime());
        expect(s.status).toBe(nowMs >= opensAt.getTime() ? 'OPENED' : 'SEALED');
      }),
      PARAMS,
    );
  });

  it('never moves backwards over increasing clocks; CANCELLED is terminal', () => {
    fc.assert(
      fc.property(capsuleArb, clockSeqArb, (g, seq) => {
        const c = build(g);
        let prev: CapsuleStatus = 'FILLING';
        let cancelled = false;
        for (const ms of seq) {
          const s = deriveCapsuleState(c, clocksAt(ms));
          if (cancelled) expect(s.status).toBe('CANCELLED');
          if (s.status === 'CANCELLED') {
            cancelled = true;
            expect(prev === 'FILLING' || prev === 'CANCELLED').toBe(true);
          } else {
            expect(RANK[s.status]).toBeGreaterThanOrEqual(RANK[prev]);
          }
          prev = s.status;
        }
      }),
      PARAMS,
    );
  });

  it('derived values are identical whether or not the Due_Worker persisted SEALED', () => {
    fc.assert(
      fc.property(capsuleArb, fc.integer({ min: T0 - 30 * DAY, max: T0 + 7 * 366 * DAY }), (g, nowMs) => {
        const c = build(g);
        const derived = deriveCapsuleState(c, clocksAt(nowMs));
        if (derived.status !== 'SEALED' && derived.status !== 'OPENED') return;
        const persisted: CapsuleStateInput = {
          ...c,
          status: 'SEALED',
          sealedAt: derived.sealedAt,
          opensAt: derived.opensAt,
        };
        const again = deriveCapsuleState(persisted, clocksAt(nowMs));
        expect(again.status).toBe(derived.status);
        expect(again.sealedAt?.getTime()).toBe(derived.sealedAt?.getTime());
        expect(again.opensAt?.getTime()).toBe(derived.opensAt?.getTime());
      }),
      PARAMS,
    );
  });

  it('uses the sandbox clock only for sandbox rows; showcase and template rows are fixed', () => {
    fc.assert(
      fc.property(capsuleArb, (g) => {
        const farFuture = T0 + 20 * 366 * DAY;
        const clocks: Clocks = { realNow: new Date(farFuture), sandboxClock: new Date(T0 - 30 * DAY) };
        expect(deriveCapsuleState(build(g, 'sandbox'), clocks).status).toBe('FILLING');
        expect(deriveCapsuleState(build(g, 'showcase'), clocks)).toMatchObject({ status: 'FILLING', clock: null });
        expect(deriveCapsuleState(build(g, 'template'), clocks)).toMatchObject({ status: 'FILLING', clock: null });
        const real = deriveCapsuleState(build(g, 'none'), clocks);
        expect(real.status).not.toBe('FILLING');
      }),
      PARAMS,
    );
  });

  it('invitation expires at min(created_at + 14 days, deadline); request expires at its expiry; both monotonic', () => {
    fc.assert(
      fc.property(
        capsuleArb.filter((g) => g.kind === 'personal' || g.memberCount >= 2),
        fc.integer({ min: 0, max: 40 * DAY }),
        clockSeqArb,
        (g, createdOffset, seq) => {
          const capsule = build(g);
          const createdAt = capsule.sealingDeadline.getTime() - createdOffset - 1;
          const expiresAt = new Date(Math.min(createdAt + 14 * DAY, capsule.sealingDeadline.getTime()));
          let invExpired = false;
          let eorExpired = false;
          for (const ms of seq) {
            const clocks = clocksAt(ms);
            const inv = deriveInvitationState({ status: 'INVITED', expiresAt, demoScope: 'none', capsule }, clocks);
            expect(inv).toBe(ms >= expiresAt.getTime() ? 'EXPIRED' : 'INVITED');
            const eor = deriveEorState({ status: 'PENDING', expiresAt, demoScope: 'none' }, clocks);
            expect(eor).toBe(ms >= expiresAt.getTime() ? 'EXPIRED' : 'PENDING');
            if (invExpired) expect(inv).toBe('EXPIRED');
            if (eorExpired) expect(eor).toBe('EXPIRED');
            invExpired = inv === 'EXPIRED';
            eorExpired = eor === 'EXPIRED';
          }
        },
      ),
      PARAMS,
    );
  });

  it('non-INVITED invitations and non-PENDING requests keep their stored status', () => {
    const clocks = clocksAt(T0 + 10 * 366 * DAY);
    const expiresAt = new Date(T0);
    for (const status of ['ACCEPTED', 'DECLINED', 'EXPIRED'] as const) {
      expect(deriveInvitationState({ status, expiresAt, demoScope: 'none', capsule: null }, clocks)).toBe(status);
    }
    for (const status of ['APPROVED', 'REJECTED', 'EXPIRED'] as const) {
      expect(deriveEorState({ status, expiresAt, demoScope: 'none' }, clocks)).toBe(status);
    }
  });
});
