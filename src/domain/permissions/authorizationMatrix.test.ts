// src/domain/permissions/authorizationMatrix.test.ts
// Unit and table-driven authorization matrix tests validating the 7 canonical actors
// against the RLS matrix and storage lifecycle rules (Task 35.1; Req 23.16, 23.23, 27.1, 27.2, 27.17-27.22).

import { describe, expect, it } from 'vitest';
import type { CapsuleStateInput, Clocks } from '../dates';
import {
  canReadPayloadReference,
  isAudienceReference,
  type Actor,
  type ReadCapsule,
  type ReadContribution,
} from './reference';

describe('Task 35.1: Authorization matrix across 7 canonical actors (Req 23.16, 23.23, 27.17-27.22)', () => {
  const BASE = Date.UTC(2030, 0, 1);
  const DEADLINE = new Date(BASE);
  const OPENS = new Date(BASE + 30 * 86_400_000);

  function createTestCapsule(
    kind: 'personal' | 'group',
    status: 'DRAFT' | 'FILLING' | 'SEALED' | 'OPENED' | 'CANCELLED',
    visibility: 'PRIVATE' | 'GROUP_PRIVATE' | 'PUBLIC_ON_OPENING' = 'GROUP_PRIVATE',
  ): ReadCapsule {
    const isSealedOrOpened = status === 'SEALED' || status === 'OPENED';
    const state: CapsuleStateInput = {
      kind,
      status,
      sealingDeadline: DEADLINE,
      sealedAt: isSealedOrOpened ? DEADLINE : null,
      opensAt: isSealedOrOpened ? OPENS : null,
      openingHorizon: 'P30D',
      inForceHorizon: kind === 'group' ? 'P30D' : null,
      memberCount: kind === 'group' ? 3 : 1,
      demoScope: 'none',
    };
    return {
      state,
      visibility,
      publicReleaseCheckedAt: visibility === 'PUBLIC_ON_OPENING' ? new Date(BASE - 86_400_000) : null,
    };
  }

  function createTestContribution(
    moderationState: 'visible' | 'restricted' | 'quarantined' = 'visible',
    publishPublicly: boolean = false,
  ): ReadContribution {
    return {
      demoScope: 'none',
      moderationState,
      contentCheckStatus: 'passed',
      publishPublicly,
    };
  }

  // The 7 canonical actors from Req 23.23 and design.md lines 1864-1895:
  // 1. PO: Personal Capsule owner
  // 2. AM: Accepted Member (with contributions)
  // 3. AM0: Accepted Member with zero contributions (identical rights to AM, Req 6.12)
  // 4. INV: Invitee (authenticated, full user, but not member or owner)
  // 5. NM: Authenticated Non-Member
  // 6. AV: Anonymous Visitor (unauthenticated)
  // 7. ADM: Admin (authenticated full user with admin flag)

  const actors: Record<string, Actor> = {
    PO: {
      authenticated: true,
      fullUser: true,
      isAdmin: false,
      isOwner: true,
      isMember: false,
      isAuthor: true,
      ownsActiveSandbox: false,
    },
    AM: {
      authenticated: true,
      fullUser: true,
      isAdmin: false,
      isOwner: false,
      isMember: true,
      isAuthor: true,
      ownsActiveSandbox: false,
    },
    AM0: {
      authenticated: true,
      fullUser: true,
      isAdmin: false,
      isOwner: false,
      isMember: true,
      isAuthor: false, // zero contributions
      ownsActiveSandbox: false,
    },
    INV: {
      authenticated: true,
      fullUser: true,
      isAdmin: false,
      isOwner: false,
      isMember: false,
      isAuthor: false,
      ownsActiveSandbox: false,
    },
    NM: {
      authenticated: true,
      fullUser: true,
      isAdmin: false,
      isOwner: false,
      isMember: false,
      isAuthor: false,
      ownsActiveSandbox: false,
    },
    AV: {
      authenticated: false,
      fullUser: false,
      isAdmin: false,
      isOwner: false,
      isMember: false,
      isAuthor: false,
      ownsActiveSandbox: false,
    },
    ADM: {
      authenticated: true,
      fullUser: true,
      isAdmin: true,
      isOwner: false,
      isMember: false,
      isAuthor: false,
      ownsActiveSandbox: false,
    },
  };

  const clocks: Clocks = {
    realNow: new Date(BASE - 5 * 86_400_000), // before deadline
    sandboxClock: null,
  };

  it('1. Personal Capsule in FILLING: only PO is in audience; AM, INV, NM, AV, ADM are not', () => {
    const cap = createTestCapsule('personal', 'FILLING');
    expect(isAudienceReference(cap.state, actors.PO!)).toBe(true);
    expect(isAudienceReference(cap.state, actors.AM!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.AM0!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.INV!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.NM!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.AV!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.ADM!)).toBe(false);
  });

  it('2. Group Capsule in FILLING: AM and AM0 have identical audience access (Req 6.12)', () => {
    const cap = createTestCapsule('group', 'FILLING');
    expect(isAudienceReference(cap.state, actors.AM!)).toBe(true);
    expect(isAudienceReference(cap.state, actors.AM0!)).toBe(true); // AM0 has identical rights
    expect(isAudienceReference(cap.state, actors.PO!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.INV!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.NM!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.AV!)).toBe(false);
    expect(isAudienceReference(cap.state, actors.ADM!)).toBe(false);
  });

  it('3. SEALED barrier: every actor (including PO, AM, AM0, and ADM) is denied payload access (Req 27.18)', () => {
    const cap = createTestCapsule('group', 'SEALED');
    const c = createTestContribution();
    const sealedClocks: Clocks = {
      realNow: new Date(BASE + 10 * 86_400_000), // between deadline and opening
      sandboxClock: null,
    };

    for (const [name, actor] of Object.entries(actors)) {
      expect(canReadPayloadReference(cap, c, actor, sealedClocks)).toBe(false);
    }
  });

  it('4. OPENED private capsule: only audience (AM, AM0) can read; outsiders and ADM are denied (Req 27.20)', () => {
    const cap = createTestCapsule('group', 'OPENED', 'GROUP_PRIVATE');
    const c = createTestContribution('visible', false);
    const openedClocks: Clocks = {
      realNow: new Date(BASE + 40 * 86_400_000), // past opening
      sandboxClock: null,
    };

    expect(canReadPayloadReference(cap, c, actors.AM!, openedClocks)).toBe(true);
    expect(canReadPayloadReference(cap, c, actors.AM0!, openedClocks)).toBe(true);
    expect(canReadPayloadReference(cap, c, actors.INV!, openedClocks)).toBe(false);
    expect(canReadPayloadReference(cap, c, actors.NM!, openedClocks)).toBe(false);
    expect(canReadPayloadReference(cap, c, actors.AV!, openedClocks)).toBe(false);
    expect(canReadPayloadReference(cap, c, actors.ADM!, openedClocks)).toBe(false); // Admin has no general read
  });

  it('5. OPENED public capsule with publishPublicly=true: all actors can read Public_Output (Req 27.20)', () => {
    const cap = createTestCapsule('group', 'OPENED', 'PUBLIC_ON_OPENING');
    const c = createTestContribution('visible', true);
    const openedClocks: Clocks = {
      realNow: new Date(BASE + 40 * 86_400_000),
      sandboxClock: null,
    };

    for (const [name, actor] of Object.entries(actors)) {
      expect(canReadPayloadReference(cap, c, actor, openedClocks)).toBe(true);
    }
  });

  it('6. Admin status grants no payload bypass without report inspection (Req 27.37, 27.45)', () => {
    const cap = createTestCapsule('group', 'FILLING', 'GROUP_PRIVATE');
    const c = createTestContribution();
    // Admin who is not a member cannot read
    expect(canReadPayloadReference(cap, c, actors.ADM!, clocks)).toBe(false);

    // Admin even after sealing cannot read
    const sealedCap = createTestCapsule('group', 'SEALED');
    const sealedClocks: Clocks = {
      realNow: new Date(BASE + 10 * 86_400_000),
      sandboxClock: null,
    };
    expect(canReadPayloadReference(sealedCap, c, actors.ADM!, sealedClocks)).toBe(false);
  });

  it('7. Quarantined content is completely unreadable by all actors including author and audience (Req 19.12)', () => {
    const cap = createTestCapsule('group', 'FILLING');
    const c = createTestContribution('quarantined');

    for (const [name, actor] of Object.entries(actors)) {
      expect(canReadPayloadReference(cap, c, actor, clocks)).toBe(false);
    }
  });
});
