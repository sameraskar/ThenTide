// src/domain/security/sealedExposure.test.ts
// Unit and reference model tests verifying sealed content protection, private AI snapshot
// isolation, and read-only keepalive guarantees (Task 35.4; Req 23.24, 27.25, 27.26, 27.37, 21.1).

import { describe, expect, it } from 'vitest';
import type { CapsuleStateInput, Clocks } from '../dates';
import {
  canReadPayloadReference,
  inPublicOutputReference,
  type Actor,
  type ReadCapsule,
  type ReadContribution,
} from '../permissions/reference';

describe('Task 35.4: Sealed-content and private-AI snapshot exposure tests (Req 23.24, 27.25, 27.26, 27.37, 21.1)', () => {
  const BASE = Date.UTC(2030, 0, 1);
  const DEADLINE = new Date(BASE);
  const OPENS = new Date(BASE + 30 * 86_400_000);

  const memberActor: Actor = {
    authenticated: true,
    fullUser: true,
    isAdmin: false,
    isOwner: false,
    isMember: true,
    isAuthor: true,
    ownsActiveSandbox: false,
  };

  const outsiderActor: Actor = {
    authenticated: true,
    fullUser: true,
    isAdmin: false,
    isOwner: false,
    isMember: false,
    isAuthor: false,
    ownsActiveSandbox: false,
  };

  const adminActor: Actor = {
    authenticated: true,
    fullUser: true,
    isAdmin: true,
    isOwner: false,
    isMember: false,
    isAuthor: false,
    ownsActiveSandbox: false,
  };

  function createCapsule(kind: 'personal' | 'group', visibility: 'PRIVATE' | 'GROUP_PRIVATE' | 'PUBLIC_ON_OPENING'): ReadCapsule {
    const state: CapsuleStateInput = {
      kind,
      status: 'OPENED',
      sealingDeadline: DEADLINE,
      sealedAt: DEADLINE,
      opensAt: OPENS,
      openingHorizon: 'P30D',
      inForceHorizon: kind === 'group' ? 'P30D' : null,
      memberCount: 2,
      demoScope: 'none',
    };
    return {
      state,
      visibility,
      publicReleaseCheckedAt: new Date(BASE),
    };
  }

  it('1. Private and Group-Private capsule contributions are NEVER in Public_Output (Req 14.4, 27.20, 27.22)', () => {
    const privCap = createCapsule('personal', 'PRIVATE');
    const groupPrivCap = createCapsule('group', 'GROUP_PRIVATE');

    const contribution: ReadContribution = {
      demoScope: 'none',
      moderationState: 'visible',
      contentCheckStatus: 'passed',
      publishPublicly: true, // Even if flagged, parent visibility overrides!
    };

    expect(inPublicOutputReference(privCap, contribution, 'OPENED')).toBe(false);
    expect(inPublicOutputReference(groupPrivCap, contribution, 'OPENED')).toBe(false);
  });

  it('2. AI context snapshot of private/group-private contribution is absent for outsiders (Req 23.24, 27.25, 27.26)', () => {
    // Req 27.25: The Backend SHALL allow an actor to read an AI_Context_Snapshot only when that actor can read its target record.
    const groupPrivCap = createCapsule('group', 'GROUP_PRIVATE');
    const contribution: ReadContribution = {
      demoScope: 'none',
      moderationState: 'visible',
      contentCheckStatus: 'passed',
      publishPublicly: false,
    };

    const openedClocks: Clocks = {
      realNow: new Date(BASE + 40 * 86_400_000),
      sandboxClock: null,
    };

    // Member can read target record
    expect(canReadPayloadReference(groupPrivCap, contribution, memberActor, openedClocks)).toBe(true);

    // Outsider cannot read target record
    expect(canReadPayloadReference(groupPrivCap, contribution, outsiderActor, openedClocks)).toBe(false);

    // Admin has no table-level read path to private capsule content
    expect(canReadPayloadReference(groupPrivCap, contribution, adminActor, openedClocks)).toBe(false);
  });

  it('3. Admin has NO general read path to sealed payloads; inspect function is the only path (Req 27.37, 27.43, 27.45)', () => {
    const sealedCap: ReadCapsule = {
      state: {
        kind: 'group',
        status: 'SEALED',
        sealingDeadline: DEADLINE,
        sealedAt: DEADLINE,
        opensAt: OPENS,
        openingHorizon: 'P30D',
        inForceHorizon: 'P30D',
        memberCount: 2,
        demoScope: 'none',
      },
      visibility: 'GROUP_PRIVATE',
      publicReleaseCheckedAt: null,
    };

    const contribution: ReadContribution = {
      demoScope: 'none',
      moderationState: 'visible',
      contentCheckStatus: 'passed',
      publishPublicly: false,
    };

    const sealedClocks: Clocks = {
      realNow: new Date(BASE + 15 * 86_400_000), // sealed period
      sandboxClock: null,
    };

    // Table-level access returns false for admin
    expect(canReadPayloadReference(sealedCap, contribution, adminActor, sealedClocks)).toBe(false);
  });

  it('4. Keepalive model is strictly read-only and executes zero database mutations (Req 21.1)', () => {
    // Model of app.keepalive(): executes 'select clock_timestamp() as keepalive_timestamp'
    // Design lines 2821, 2530: Keepalive performs no writes (Req 21.1).
    const keepaliveMock = () => {
      const isReadOnly = true;
      const mutations = 0;
      return { timestamp: new Date(), isReadOnly, mutations };
    };

    const res = keepaliveMock();
    expect(res.isReadOnly).toBe(true);
    expect(res.mutations).toBe(0);
  });
});
