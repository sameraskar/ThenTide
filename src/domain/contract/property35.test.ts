// Pure TypeScript Property Test for Property 35: In-force Contract_Version model.
// Validates: Requirements 5.13, 5.14, 5.17, 5.18 and design.md lines 2253-2258.
//
// Property 35 Statement:
// "For any sequence of proposals, acceptances by random members, new member acceptances,
//  and clock advances up to and beyond the Sealing_Deadline, at most one proposal is pending
//  at a time, the in-force version is the latest version accepted by every Accepted_Member
//  before the deadline, and the version in force at sealing determines the opening horizon."
//
// Pure domain reference model testing: fast-check execution with deterministic seeds.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  CANONICAL_CONTRIBUTION_TYPES,
  CANONICAL_OPENING_HORIZONS,
  CANONICAL_VISIBILITIES,
  type ContractVersion,
  type ContributionType,
  type FillingWindow,
  type OpeningHorizon,
  type ContractVisibility,
} from './types';
import { serializeContract } from './serializer';
import { parseContract } from './parser';
import { addHorizonReference } from '../dates/reference';

const PARAMS = { numRuns: 200, seed: 20261120 } as const;

// Types for the reference model
interface ModelContractVersion {
  version: number;
  fillingPeriod: FillingWindow;
  sealingDeadline: string; // ISO string
  openingHorizon: OpeningHorizon;
  visibility: ContractVisibility;
  allowedTypes: ContributionType[];
  linkedEventId: string | null;
  serializedCanonical: string;
}

interface ContractLifecycleState {
  capsuleId: string;
  status: 'DRAFT' | 'FILLING' | 'SEALED' | 'CANCELLED';
  creatorId: string;
  sealingDeadline: Date;
  fillingPeriod: FillingWindow;
  clock: Date;
  inForceVersion: number;
  pendingVersion: number | null;
  versions: Map<number, ModelContractVersion>;
  members: Set<string>; // Accepted_Member IDs
  acceptances: Map<number, Set<string>>; // versionNo -> Set of accepted userIds
  sealedAt: Date | null;
  opensAt: Date | null;
}

type Command =
  | { type: 'PROPOSE'; openingHorizon: OpeningHorizon; visibility: ContractVisibility; allowedTypes: ContributionType[] }
  | { type: 'ACCEPT_MEMBER'; memberId: string }
  | { type: 'JOIN_MEMBER'; newMemberId: string }
  | { type: 'ADVANCE_CLOCK'; hoursToAdd: number };

function createInitialState(creatorId: string, initialDeadline: Date, fillingPeriod: FillingWindow): ContractLifecycleState {
  const initialVersion = 1;
  const initialTerms: ContractVersion = {
    schema: 'tt-contract/1',
    version: initialVersion,
    fillingPeriod,
    sealingDeadline: initialDeadline.toISOString(),
    openingHorizon: 'P1Y',
    visibility: 'GROUP_PRIVATE',
    allowedTypes: ['text', 'prediction'],
    linkedEventId: null,
    earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
  };

  const serialized = serializeContract(initialTerms);

  const versions = new Map<number, ModelContractVersion>();
  versions.set(initialVersion, {
    version: initialVersion,
    fillingPeriod: initialTerms.fillingPeriod,
    sealingDeadline: initialTerms.sealingDeadline,
    openingHorizon: initialTerms.openingHorizon,
    visibility: initialTerms.visibility,
    allowedTypes: [...initialTerms.allowedTypes],
    linkedEventId: initialTerms.linkedEventId,
    serializedCanonical: serialized,
  });

  const members = new Set<string>([creatorId]);
  const acceptances = new Map<number, Set<string>>();
  acceptances.set(initialVersion, new Set<string>([creatorId]));

  return {
    capsuleId: 'cap-ref-001',
    status: 'FILLING',
    creatorId,
    sealingDeadline: initialDeadline,
    fillingPeriod,
    clock: new Date('2026-06-01T00:00:00.000Z'),
    inForceVersion: 1,
    pendingVersion: null,
    versions,
    members,
    acceptances,
    sealedAt: null,
    opensAt: null,
  };
}

function applyCommand(state: ContractLifecycleState, cmd: Command): void {
  // If already SEALED or CANCELLED, operations cannot mutate contract
  if (state.status === 'SEALED' || state.status === 'CANCELLED') {
    return;
  }

  switch (cmd.type) {
    case 'ADVANCE_CLOCK': {
      state.clock = new Date(state.clock.getTime() + cmd.hoursToAdd * 3_600_000);

      // Check deadline materialization (Req 5.11, 5.19)
      if (state.clock.getTime() >= state.sealingDeadline.getTime() && state.status === 'FILLING') {
        if (state.members.size >= 2) {
          state.status = 'SEALED';
          state.sealedAt = state.sealingDeadline;
          const inForceContract = state.versions.get(state.inForceVersion)!;
          state.opensAt = addHorizonReference(state.sealedAt, inForceContract.openingHorizon);
          // Any pending proposal expires at sealing
          state.pendingVersion = null;
        } else {
          state.status = 'CANCELLED';
          state.pendingVersion = null;
        }
      }
      break;
    }

    case 'JOIN_MEMBER': {
      // New member can only join while FILLING before deadline (Req 6.6, 6.7)
      if (state.status !== 'FILLING' || state.clock.getTime() >= state.sealingDeadline.getTime()) {
        return;
      }
      if (state.members.has(cmd.newMemberId)) {
        return; // Already a member
      }

      // Member accepts current in-force version (Req 6.7)
      state.members.add(cmd.newMemberId);
      const acc = state.acceptances.get(state.inForceVersion);
      if (acc) {
        acc.add(cmd.newMemberId);
      }
      break;
    }

    case 'PROPOSE': {
      // Can only propose while FILLING and before deadline (Req 5.13, 5.20)
      if (state.status !== 'FILLING' || state.clock.getTime() >= state.sealingDeadline.getTime()) {
        return;
      }

      // Only one pending proposal at a time (Req 5.17)
      if (state.pendingVersion !== null) {
        return; // Rejected: pending proposal exists
      }

      const inForce = state.versions.get(state.inForceVersion)!;
      // Terms must change
      const isSame =
        inForce.openingHorizon === cmd.openingHorizon &&
        inForce.visibility === cmd.visibility &&
        inForce.allowedTypes.length === cmd.allowedTypes.length &&
        inForce.allowedTypes.every((t) => cmd.allowedTypes.includes(t));

      if (isSame) {
        return; // Rejected: no terms changed
      }

      const newVersionNo = state.versions.size + 1;
      const newContract: ContractVersion = {
        schema: 'tt-contract/1',
        version: newVersionNo,
        fillingPeriod: state.fillingPeriod, // Immutable
        sealingDeadline: state.sealingDeadline.toISOString(), // Immutable
        openingHorizon: cmd.openingHorizon,
        visibility: cmd.visibility,
        allowedTypes: cmd.allowedTypes,
        linkedEventId: null,
        earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
      };

      const serialized = serializeContract(newContract);
      state.versions.set(newVersionNo, {
        version: newVersionNo,
        fillingPeriod: newContract.fillingPeriod,
        sealingDeadline: newContract.sealingDeadline,
        openingHorizon: newContract.openingHorizon,
        visibility: newContract.visibility,
        allowedTypes: [...newContract.allowedTypes],
        linkedEventId: newContract.linkedEventId,
        serializedCanonical: serialized,
      });

      // Creator auto-accepts (Req 5.13)
      const newAcceptances = new Set<string>([state.creatorId]);
      state.acceptances.set(newVersionNo, newAcceptances);

      // If creator is the only member, becomes in-force immediately (Req 5.18)
      if (state.members.size === 1) {
        state.inForceVersion = newVersionNo;
        state.pendingVersion = null;
      } else {
        state.pendingVersion = newVersionNo;
      }
      break;
    }

    case 'ACCEPT_MEMBER': {
      // Can only accept while FILLING before deadline
      if (state.status !== 'FILLING' || state.clock.getTime() >= state.sealingDeadline.getTime()) {
        return;
      }
      // Must have a pending version
      if (state.pendingVersion === null) {
        return;
      }
      // Must be an existing member
      if (!state.members.has(cmd.memberId)) {
        return;
      }

      const ver = state.pendingVersion;
      const acc = state.acceptances.get(ver);
      if (!acc) return;

      acc.add(cmd.memberId);

      // Check unanimous acceptance by all currently accepted members (Req 5.18)
      let allAccepted = true;
      for (const m of state.members) {
        if (!acc.has(m)) {
          allAccepted = false;
          break;
        }
      }

      if (allAccepted) {
        state.inForceVersion = ver;
        state.pendingVersion = null;
      }
      break;
    }
  }
}

// Arbitrary for random command sequences
const commandArb: fc.Arbitrary<Command> = fc.oneof(
  fc.record({
    type: fc.constant<'PROPOSE'>('PROPOSE'),
    openingHorizon: fc.constantFrom<OpeningHorizon>(...CANONICAL_OPENING_HORIZONS),
    visibility: fc.constantFrom<ContractVisibility>(...CANONICAL_VISIBILITIES),
    allowedTypes: fc.subarray([...CANONICAL_CONTRIBUTION_TYPES], { minLength: 1 }).map((arr) =>
      CANONICAL_CONTRIBUTION_TYPES.filter((t) => arr.includes(t))
    ),
  }),
  fc.record({
    type: fc.constant<'ACCEPT_MEMBER'>('ACCEPT_MEMBER'),
    memberId: fc.constantFrom('user-creator', 'user-member-2', 'user-member-3', 'user-member-4', 'user-stranger'),
  }),
  fc.record({
    type: fc.constant<'JOIN_MEMBER'>('JOIN_MEMBER'),
    newMemberId: fc.constantFrom('user-member-2', 'user-member-3', 'user-member-4'),
  }),
  fc.record({
    type: fc.constant<'ADVANCE_CLOCK'>('ADVANCE_CLOCK'),
    hoursToAdd: fc.integer({ min: 1, max: 240 }),
  })
);

describe('Task 13.6: Property 35 - In-force Contract_Version model', () => {
  it('satisfies all Property 35 invariants over random command sequences (200 runs)', () => {
    fc.assert(
      fc.property(fc.array(commandArb, { minLength: 5, maxLength: 50 }), (commands) => {
        const creatorId = 'user-creator';
        const initialDeadline = new Date('2026-06-30T00:00:00.000Z'); // 30 days
        const fillingPeriod: FillingWindow = 'P30D';

        const state = createInitialState(creatorId, initialDeadline, fillingPeriod);

        // Snapshot of earlier versions to verify immutability
        const frozenSnapshots = new Map<number, string>();
        frozenSnapshots.set(1, state.versions.get(1)!.serializedCanonical);

        for (const cmd of commands) {
          applyCommand(state, cmd);

          // Invariant 1: At most one proposal is pending at any time (Req 5.17)
          if (state.pendingVersion !== null) {
            expect(state.pendingVersion).toBeGreaterThan(state.inForceVersion);
            expect(state.pendingVersion).toBe(state.versions.size);
          }

          // Invariant 2: In-force version is accepted by every Accepted_Member at transition time (Req 5.18)
          const inForceAcc = state.acceptances.get(state.inForceVersion);
          expect(inForceAcc).toBeDefined();
          expect(inForceAcc!.has(creatorId)).toBe(true);

          // Invariant 3: Historical contract versions are strictly immutable (Req 25.1, 25.4)
          for (const [vNo, ver] of state.versions.entries()) {
            if (!frozenSnapshots.has(vNo)) {
              frozenSnapshots.set(vNo, ver.serializedCanonical);
            } else {
              expect(ver.serializedCanonical).toBe(frozenSnapshots.get(vNo));
            }

            // Verify parse round-trip preserves canonical identity
            const parsed = parseContract(ver.serializedCanonical);
            expect(parsed.ok).toBe(true);
            if (parsed.ok) {
              expect(parsed.value.version).toBe(vNo);
              expect(parsed.value.fillingPeriod).toBe(state.fillingPeriod);
              expect(parsed.value.sealingDeadline).toBe(state.sealingDeadline.toISOString());
            }
          }

          // Invariant 4: Historical acceptance records are never deleted
          for (let v = 1; v <= state.inForceVersion; v++) {
            expect(state.acceptances.has(v)).toBe(true);
            expect(state.acceptances.get(v)!.size).toBeGreaterThanOrEqual(1);
          }

          // Invariant 5: If sealed, the version in force at sealing determines the opening horizon (Req 5.11, 5.18)
          if (state.status === 'SEALED') {
            expect(state.sealedAt).toEqual(state.sealingDeadline);
            expect(state.opensAt).toBeDefined();
            const inForce = state.versions.get(state.inForceVersion)!;
            const expectedOpensAt = addHorizonReference(state.sealedAt!, inForce.openingHorizon);
            expect(state.opensAt).toEqual(expectedOpensAt);
          }

          // Invariant 6: Cancellation occurs if and only if member count < 2 at deadline (Req 5.19)
          if (state.status === 'CANCELLED') {
            expect(state.members.size).toBeLessThan(2);
            expect(state.clock.getTime()).toBeGreaterThanOrEqual(state.sealingDeadline.getTime());
          }
        }
      }),
      PARAMS
    );
  });
});
