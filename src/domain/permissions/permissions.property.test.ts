// Pure reference-model property tests. NOT a comparison with app.can_read_payload or the triggers; the SQL comparison is DEFERRED with the database tests (Req 23.50).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CapsuleStateInput, CapsuleStatus, Clocks, DemoScope } from '../dates';
import {
  applyWrite,
  canReadPayloadReference,
  isClosedForWrites,
  type Actor,
  type CapsuleStore,
  type GuardedTable,
  type ReadCapsule,
  type ReadContribution,
  type StoredRow,
  type WriteRequest,
} from './reference';
import { deriveCapsuleState } from '../dates';

const PARAMS = { numRuns: 200, seed: 20261204 } as const;
const DAY = 86_400_000;
const BASE = Date.UTC(2030, 0, 1);
const DEADLINE = new Date(BASE);
const OPENS = new Date(BASE + 30 * DAY);

// ---- Property 8 generators ------------------------------------------------------------------

const actorArb: fc.Arbitrary<Actor> = fc
  .record({
    authenticated: fc.boolean(),
    fullUser: fc.boolean(),
    isAdmin: fc.boolean(),
    isOwner: fc.boolean(),
    isMember: fc.boolean(),
    isAuthor: fc.boolean(),
    ownsActiveSandbox: fc.boolean(),
  })
  .map((a) =>
    a.authenticated
      ? a
      : { ...a, fullUser: false, isOwner: false, isMember: false, isAuthor: false },
  );

const scopeArb = fc.constantFrom<DemoScope>('none', 'showcase', 'template', 'sandbox');
const storedStatusArb = fc.constantFrom<CapsuleStatus>('DRAFT', 'FILLING', 'SEALED', 'OPENED', 'CANCELLED');

function capsuleInput(
  kind: CapsuleStateInput['kind'],
  status: CapsuleStatus,
  demoScope: DemoScope,
  memberCount: number,
): CapsuleStateInput {
  const sealed = status === 'SEALED' || status === 'OPENED';
  return {
    kind,
    status,
    sealingDeadline: DEADLINE,
    sealedAt: sealed ? DEADLINE : null,
    opensAt: sealed ? OPENS : null,
    openingHorizon: 'P30D',
    inForceHorizon: kind === 'group' ? 'P30D' : null,
    memberCount,
    demoScope,
  };
}

const readCapsuleArb: fc.Arbitrary<ReadCapsule> = fc
  .record({
    kind: fc.constantFrom<CapsuleStateInput['kind']>('personal', 'group', 'annual'),
    status: storedStatusArb,
    scope: scopeArb,
    members: fc.integer({ min: 0, max: 4 }),
    visibility: fc.constantFrom('PRIVATE', 'GROUP_PRIVATE', 'PUBLIC_ON_OPENING' as const),
    released: fc.boolean(),
  })
  .map((r) => ({
    state: capsuleInput(r.kind, r.status, r.scope, r.members),
    visibility: r.visibility,
    publicReleaseCheckedAt: r.released ? new Date(BASE - DAY) : null,
  }));

function contributionArb(scope: fc.Arbitrary<DemoScope>): fc.Arbitrary<ReadContribution> {
  return fc.record({
    demoScope: scope,
    moderationState: fc.constantFrom('visible', 'restricted', 'quarantined' as const),
    contentCheckStatus: fc.constantFrom('pending', 'passed', 'failed' as const),
    publishPublicly: fc.boolean(),
  });
}

const clocksArb: fc.Arbitrary<Clocks> = fc
  .record({
    offsetDays: fc.integer({ min: -40, max: 80 }),
    sandboxOffsetDays: fc.option(fc.integer({ min: -40, max: 80 }), { nil: null }),
  })
  .map((r) => ({
    realNow: new Date(BASE + r.offsetDays * DAY),
    sandboxClock: r.sandboxOffsetDays === null ? null : new Date(BASE + r.sandboxOffsetDays * DAY),
  }));

/** Contribution scope equal to the capsule scope most of the time, different sometimes. */
const scenarioArb = readCapsuleArb.chain((cap) =>
  fc.record({
    cap: fc.constant(cap),
    c: contributionArb(fc.oneof({ weight: 4, arbitrary: fc.constant(cap.state.demoScope) }, { weight: 1, arbitrary: scopeArb })),
    actor: actorArb,
    clocks: clocksArb,
  }),
);

const OUTSIDER = (a: Actor): Actor => ({ ...a, isOwner: false, isMember: false, isAuthor: false });

/** Independent restatement of Public_Output used only to check the outsider branch. */
function publicOutputFacts(cap: ReadCapsule, c: ReadContribution): boolean {
  return (
    cap.visibility === 'PUBLIC_ON_OPENING' &&
    cap.publicReleaseCheckedAt !== null &&
    (cap.state.demoScope === 'none' || cap.state.demoScope === 'showcase') &&
    c.demoScope === cap.state.demoScope &&
    (cap.state.kind !== 'group' || c.publishPublicly) &&
    c.contentCheckStatus === 'passed' &&
    c.moderationState === 'visible'
  );
}

describe('Property 8: Read permission decision and the sealed barrier (reference model)', () => {
  /**
   * **Validates: Requirements 3.20, 13.17, 14.11, 19.14, 27.17, 27.18, 27.19, 27.20, 27.21, 27.22**
   */
  it('is false for every actor whenever the derived status is SEALED', () => {
    fc.assert(
      fc.property(scenarioArb, ({ cap, c, actor, clocks }) => {
        fc.pre(deriveCapsuleState(cap.state, clocks).status === 'SEALED');
        expect(canReadPayloadReference(cap, c, actor, clocks)).toBe(false);
      }),
      PARAMS,
    );
  });

  it('has no Admin clause: the Admin flag never changes the decision', () => {
    fc.assert(
      fc.property(scenarioArb, ({ cap, c, actor, clocks }) => {
        const a = canReadPayloadReference(cap, c, { ...actor, isAdmin: true }, clocks);
        const b = canReadPayloadReference(cap, c, { ...actor, isAdmin: false }, clocks);
        expect(a).toBe(b);
      }),
      PARAMS,
    );
  });

  it('reads nothing of template rows, quarantined content, or a scope mismatch', () => {
    fc.assert(
      fc.property(scenarioArb, ({ cap, c, actor, clocks }) => {
        fc.pre(
          c.moderationState === 'quarantined' ||
            c.demoScope === 'template' ||
            cap.state.demoScope === 'template' ||
            c.demoScope !== cap.state.demoScope,
        );
        expect(canReadPayloadReference(cap, c, actor, clocks)).toBe(false);
      }),
      PARAMS,
    );
  });

  it('restricted content is readable only by its author and never while SEALED', () => {
    fc.assert(
      fc.property(scenarioArb, ({ cap, c, actor, clocks }) => {
        fc.pre(c.moderationState === 'restricted');
        if (canReadPayloadReference(cap, c, actor, clocks)) {
          expect(actor.isAuthor && actor.authenticated).toBe(true);
          expect(deriveCapsuleState(cap.state, clocks).status).not.toBe('SEALED');
        }
      }),
      PARAMS,
    );
  });

  it('a non-audience non-author reads only OPENED Public_Output (Req 27.19, 27.20)', () => {
    fc.assert(
      fc.property(scenarioArb, ({ cap, c, actor, clocks }) => {
        const outsider = OUTSIDER(actor);
        if (canReadPayloadReference(cap, c, outsider, clocks)) {
          expect(deriveCapsuleState(cap.state, clocks).status).toBe('OPENED');
          expect(publicOutputFacts(cap, c)).toBe(true);
          expect(c.demoScope === 'sandbox' ? outsider.ownsActiveSandbox : true).toBe(true);
        }
      }),
      PARAMS,
    );
  });

  it('an anonymous visitor reads exactly what any outsider reads in scope none and showcase', () => {
    fc.assert(
      fc.property(scenarioArb, ({ cap, c, actor, clocks }) => {
        fc.pre(cap.state.demoScope === 'none' || cap.state.demoScope === 'showcase');
        const anon: Actor = {
          authenticated: false, fullUser: false, isAdmin: false,
          isOwner: false, isMember: false, isAuthor: false, ownsActiveSandbox: false,
        };
        expect(canReadPayloadReference(cap, c, anon, clocks)).toBe(
          canReadPayloadReference(cap, c, OUTSIDER(actor), clocks),
        );
      }),
      PARAMS,
    );
  });

  it('access across the progression: outsider never gains before opening; audience loses it only while SEALED', () => {
    const progression = fc.record({
      kind: fc.constantFrom<CapsuleStateInput['kind']>('personal', 'group'),
      visibility: fc.constantFrom('PRIVATE', 'GROUP_PRIVATE', 'PUBLIC_ON_OPENING' as const),
      released: fc.boolean(),
      c: contributionArb(fc.constant<DemoScope>('none')),
    });
    fc.assert(
      fc.property(progression, ({ kind, visibility, released, c }) => {
        const cap: ReadCapsule = {
          state: capsuleInput(kind, 'FILLING', 'none', 3),
          visibility,
          publicReleaseCheckedAt: released ? new Date(BASE - DAY) : null,
        };
        const at = (days: number): Clocks => ({ realNow: new Date(BASE + days * DAY), sandboxClock: null });
        const clocks = [at(-5), at(10), at(40)]; // FILLING, SEALED, OPENED
        const statuses = clocks.map((k) => deriveCapsuleState(cap.state, k).status);
        expect(statuses).toEqual(['FILLING', 'SEALED', 'OPENED']);

        const base: Actor = {
          authenticated: true, fullUser: true, isAdmin: false,
          isOwner: false, isMember: false, isAuthor: false, ownsActiveSandbox: false,
        };
        const outsider = clocks.map((k) => canReadPayloadReference(cap, c, base, k));
        expect(outsider[0]).toBe(false);
        expect(outsider[1]).toBe(false);
        expect(outsider[2]).toBe(publicOutputFacts(cap, c));

        // Non-author audience of a visible contribution: true, false (SEALED), true.
        const audience: Actor = { ...base, isOwner: kind === 'personal', isMember: kind === 'group' };
        const visible: ReadContribution = { ...c, moderationState: 'visible' };
        expect(clocks.map((k) => canReadPayloadReference(cap, visible, audience, k))).toEqual([true, false, true]);
      }),
      PARAMS,
    );
  });

  it('examples: Admin who is neither member nor author reads nothing sealed or private; own author reads while FILLING', () => {
    const cap: ReadCapsule = { state: capsuleInput('group', 'FILLING', 'none', 3), visibility: 'GROUP_PRIVATE', publicReleaseCheckedAt: null };
    const c: ReadContribution = { demoScope: 'none', moderationState: 'visible', contentCheckStatus: 'passed', publishPublicly: false };
    const admin: Actor = { authenticated: true, fullUser: true, isAdmin: true, isOwner: false, isMember: false, isAuthor: false, ownsActiveSandbox: false };
    const member: Actor = { ...admin, isAdmin: false, isMember: true, isAuthor: true };
    const filling: Clocks = { realNow: new Date(BASE - DAY), sandboxClock: null };
    const sealed: Clocks = { realNow: new Date(BASE + DAY), sandboxClock: null };
    expect(canReadPayloadReference(cap, c, admin, filling)).toBe(false);
    expect(canReadPayloadReference(cap, c, member, filling)).toBe(true);
    expect(canReadPayloadReference(cap, c, member, sealed)).toBe(false);
    // An Admin who is also a member is treated only as that member.
    expect(canReadPayloadReference(cap, c, { ...member, isAdmin: true }, filling)).toBe(true);
  });

  it('a group deadline with fewer than 2 members derives CANCELLED: only the author reads', () => {
    const cap: ReadCapsule = { state: capsuleInput('group', 'FILLING', 'none', 1), visibility: 'GROUP_PRIVATE', publicReleaseCheckedAt: null };
    const c: ReadContribution = { demoScope: 'none', moderationState: 'visible', contentCheckStatus: 'passed', publishPublicly: false };
    const clocks: Clocks = { realNow: new Date(BASE + DAY), sandboxClock: null };
    const base: Actor = { authenticated: true, fullUser: true, isAdmin: false, isOwner: false, isMember: true, isAuthor: false, ownsActiveSandbox: false };
    expect(canReadPayloadReference(cap, c, base, clocks)).toBe(false);
    expect(canReadPayloadReference(cap, c, { ...base, isAuthor: true }, clocks)).toBe(true);
  });
});

// ---- Property 9 generators ------------------------------------------------------------------

const TABLES: GuardedTable[] = [
  'capsule_contributions',
  'contribution_payloads',
  'media_assets',
  'capsule_members',
  'invitations',
  'contract_acceptances',
  'capsule_contract_versions',
];

const rowArb = (idx: number): fc.Arbitrary<StoredRow> =>
  fc.constantFrom(...TABLES).map((table) =>
    Object.freeze({
      table,
      id: `r${idx}`,
      data: Object.freeze({
        body_text: 'a',
        status: 'INVITED',
        publish_publicly: true,
        moderation_state: 'visible',
        content_check_status: 'pending',
        ai_status: 'pending',
      }),
    }),
  );

const rowsArb: fc.Arbitrary<readonly StoredRow[]> = fc
  .integer({ min: 1, max: 4 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => rowArb(i))));

type Closed = 'sealed' | 'opened' | 'past-deadline';

/** Capsules whose barrier is closed, built by construction. */
const closedCapsuleArb: fc.Arbitrary<{ cap: CapsuleStateInput; clocks: Clocks }> = fc
  .record({
    mode: fc.constantFrom<Closed>('sealed', 'opened', 'past-deadline'),
    kind: fc.constantFrom<CapsuleStateInput['kind']>('personal', 'group'),
    members: fc.integer({ min: 0, max: 4 }),
    scope: fc.constantFrom<DemoScope>('none', 'sandbox'),
    days: fc.integer({ min: 0, max: 40 }),
  })
  .map(({ mode, kind, members, scope, days }) => {
    const status: CapsuleStatus = mode === 'past-deadline' ? 'FILLING' : mode === 'sealed' ? 'SEALED' : 'OPENED';
    // sealed: before OPENS; opened: at or after OPENS; past-deadline: at or after DEADLINE.
    const offset = mode === 'sealed' ? days % 30 : mode === 'opened' ? 30 + days : days;
    const t = new Date(BASE + offset * DAY);
    return {
      cap: capsuleInput(kind, status, scope, members),
      clocks: { realNow: t, sandboxClock: t },
    };
  });

const openCapsuleArb: fc.Arbitrary<{ cap: CapsuleStateInput; clocks: Clocks }> = fc
  .record({
    kind: fc.constantFrom<CapsuleStateInput['kind']>('personal', 'group'),
    members: fc.integer({ min: 0, max: 4 }),
    scope: fc.constantFrom<DemoScope>('none', 'sandbox'),
    days: fc.integer({ min: 1, max: 40 }),
  })
  .map(({ kind, members, scope, days }) => {
    const t = new Date(BASE - days * DAY);
    return { cap: capsuleInput(kind, 'FILLING', scope, members), clocks: { realNow: t, sandboxClock: t } };
  });

/** Ordinary write: changes a non-exempt column, or inserts or deletes a row. */
function ordinaryWriteArb(rows: readonly StoredRow[]): fc.Arbitrary<WriteRequest> {
  const guardedRows = rows.filter((r) => r.table !== 'capsule_contract_versions');
  const ops: Array<fc.Arbitrary<WriteRequest>> = [
    fc.constantFrom(...TABLES).map((table): WriteRequest => ({ op: 'INSERT', table, rowId: 'new', values: { body_text: 'n' } })),
  ];
  if (guardedRows.length > 0) {
    ops.push(
      fc.constantFrom(...guardedRows).map((r): WriteRequest => ({ op: 'UPDATE', table: r.table, rowId: r.id, values: { body_text: 'changed' } })),
      fc.constantFrom(...guardedRows).map((r): WriteRequest => ({ op: 'DELETE', table: r.table, rowId: r.id })),
    );
  }
  return fc.oneof(...ops);
}

const scenario9 = (capsules: fc.Arbitrary<{ cap: CapsuleStateInput; clocks: Clocks }>) =>
  fc
    .tuple(capsules, rowsArb)
    .chain(([{ cap, clocks }, rows]) =>
      ordinaryWriteArb(rows).map((req) => ({ store: { capsule: cap, rows } as CapsuleStore, clocks, req })),
    );

describe('Property 9: Writes are rejected once a capsule is sealed or past its deadline (reference model)', () => {
  /**
   * **Validates: Requirements 3.11, 4.3, 4.5, 5.20, 6.15, 27.22**
   */
  it('rejects every ordinary write on a SEALED, OPENED or past-deadline capsule and leaves the rows unchanged', () => {
    fc.assert(
      fc.property(scenario9(closedCapsuleArb), ({ store, clocks, req }) => {
        expect(isClosedForWrites(store.capsule, clocks)).toBe(true);
        const snapshot = structuredClone(store.rows);
        const result = applyWrite(store, req, clocks);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('TT_CAPSULE_SEALED');
        expect(result.store.rows).toEqual(snapshot);
        expect(store.rows).toEqual(snapshot);
        expect(result.store).toBe(store);
      }),
      PARAMS,
    );
  });

  it('accepts ordinary writes before the deadline (barrier-wise) and applies them to a new store', () => {
    fc.assert(
      fc.property(scenario9(openCapsuleArb), ({ store, clocks, req }) => {
        expect(isClosedForWrites(store.capsule, clocks)).toBe(false);
        const snapshot = structuredClone(store.rows);
        const result = applyWrite(store, req, clocks);
        expect(result.ok).toBe(true);
        expect(store.rows).toEqual(snapshot); // input store is never mutated
        if (req.op === 'INSERT') expect(result.store.rows).toHaveLength(store.rows.length + 1);
        if (req.op === 'DELETE') expect(result.store.rows).toHaveLength(store.rows.length - 1);
      }),
      PARAMS,
    );
  });

  it('allows only the documented column exceptions on a closed capsule', () => {
    const clocks: Clocks = { realNow: new Date(BASE + DAY), sandboxClock: null };
    const mk = (kind: CapsuleStateInput['kind'], table: GuardedTable, data: Record<string, unknown>): CapsuleStore => ({
      capsule: capsuleInput(kind, 'FILLING', 'none', 3),
      rows: [Object.freeze({ table, id: 'x', data: Object.freeze(data) })],
    });
    const contribution = { body_text: 'a', publish_publicly: true, moderation_state: 'visible', content_check_status: 'pending', ai_status: 'pending' };
    const upd = (table: GuardedTable, values: Record<string, unknown>): WriteRequest => ({ op: 'UPDATE', table, rowId: 'x', values });

    const g = mk('group', 'capsule_contributions', contribution);
    for (const patch of [{ moderation_state: 'restricted' }, { content_check_status: 'passed' }, { ai_status: 'ready' }, { publish_publicly: false }]) {
      expect(applyWrite(g, upd('capsule_contributions', patch), clocks).ok).toBe(true);
    }
    // publish_publicly false to true, and a non-exempt change, stay rejected.
    expect(applyWrite(g, upd('capsule_contributions', { body_text: 'b' }), clocks).ok).toBe(false);
    expect(applyWrite(g, upd('capsule_contributions', { moderation_state: 'restricted', body_text: 'b' }), clocks).ok).toBe(false);
    const withdrawn = mk('group', 'capsule_contributions', { ...contribution, publish_publicly: false });
    expect(applyWrite(withdrawn, upd('capsule_contributions', { publish_publicly: true }), clocks).ok).toBe(false);
    // publish_publicly true to false only on group capsules.
    const personal = mk('personal', 'capsule_contributions', contribution);
    expect(applyWrite(personal, upd('capsule_contributions', { publish_publicly: false }), clocks).ok).toBe(false);

    const inv = mk('group', 'invitations', { status: 'INVITED', email: 'a' });
    expect(applyWrite(inv, upd('invitations', { status: 'EXPIRED' }), clocks).ok).toBe(true);
    expect(applyWrite(inv, upd('invitations', { status: 'ACCEPTED' }), clocks).ok).toBe(false);
    expect(applyWrite(inv, { op: 'DELETE', table: 'invitations', rowId: 'x' }, clocks).ok).toBe(false);

    // capsule_contract_versions: only INSERT is guarded.
    const ver = mk('group', 'capsule_contract_versions', { v: 1 });
    expect(applyWrite(ver, { op: 'INSERT', table: 'capsule_contract_versions', rowId: 'n', values: { v: 2 } }, clocks).ok).toBe(false);
    expect(applyWrite(ver, upd('capsule_contract_versions', { v: 3 }), clocks).ok).toBe(true);
  });

  it('does not evaluate stored DRAFT or CANCELLED capsules, nor showcase or template capsules', () => {
    const clocks: Clocks = { realNow: new Date(BASE + 100 * DAY), sandboxClock: null };
    const req: WriteRequest = { op: 'INSERT', table: 'capsule_members', rowId: 'n', values: {} };
    for (const [status, scope] of [['DRAFT', 'none'], ['CANCELLED', 'none'], ['SEALED', 'showcase'], ['OPENED', 'template']] as const) {
      const store: CapsuleStore = { capsule: capsuleInput('group', status, scope, 3), rows: [] };
      expect(applyWrite(store, req, clocks).ok).toBe(true);
    }
  });
});
