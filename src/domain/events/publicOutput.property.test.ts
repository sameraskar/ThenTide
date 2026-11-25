// src/domain/events/publicOutput.property.test.ts
// Property 10: Public_Output contains only consented, opened, public content
// Validates: Requirements 8.16, 14.4, 14.6, 14.7, 14.16, 20.32, 22.4, 22.5, 22.6, 27.23, 23.10, 23.24

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  isCapsuleInPublicOutput,
  isContributionInPublicOutput,
  type PublicOutputCapsule,
  type PublicOutputContribution,
  type Visibility,
  type ModerationState,
  type ContentCheck,
  type DemoScope,
  type CapsuleKind,
} from './publicOutput';

const visibilityArb = fc.constantFrom<Visibility>('PRIVATE', 'GROUP_PRIVATE', 'PUBLIC_ON_OPENING');
const effectiveStatusArb = fc.constantFrom<'DRAFT' | 'FILLING' | 'SEALED' | 'OPENED' | 'CANCELLED'>(
  'DRAFT', 'FILLING', 'SEALED', 'OPENED', 'CANCELLED'
);
const moderationStateArb = fc.constantFrom<ModerationState>('visible', 'restricted', 'quarantined');
const contentCheckArb = fc.constantFrom<ContentCheck>('pending', 'passed', 'failed');
const demoScopeArb = fc.constantFrom<DemoScope>('none', 'showcase', 'template', 'sandbox');
const capsuleKindArb = fc.constantFrom<CapsuleKind>('personal', 'group', 'annual');

const capsuleArb: fc.Arbitrary<PublicOutputCapsule> = fc.record({
  id: fc.uuid(),
  kind: capsuleKindArb,
  visibility: visibilityArb,
  effectiveStatus: effectiveStatusArb,
  moderationState: moderationStateArb,
  demoScope: demoScopeArb,
  opensAt: fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') }),
});

const contributionArb = (capsuleId: string): fc.Arbitrary<PublicOutputContribution> =>
  fc.record({
    id: fc.uuid(),
    capsuleId: fc.constant(capsuleId),
    publishPublicly: fc.boolean(),
    contentCheckStatus: contentCheckArb,
    moderationState: moderationStateArb,
    demoScope: demoScopeArb,
  });

describe('Property 10: Public_Output contains only consented, opened, public content', () => {
  it('Capsule in Public_Output matches reference predicate exactly', () => {
    const validClockArb = fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') }).filter((d) => !Number.isNaN(d.getTime()));
    fc.assert(
      fc.property(capsuleArb, validClockArb, (capsule, clock) => {
        const result = isCapsuleInPublicOutput(capsule, clock);

        const expected =
          capsule.visibility === 'PUBLIC_ON_OPENING' &&
          capsule.effectiveStatus === 'OPENED' &&
          capsule.moderationState === 'visible' &&
          (capsule.demoScope === 'none' || capsule.demoScope === 'showcase') &&
          clock.getTime() >= capsule.opensAt.getTime();

        expect(result).toBe(expected);
      }),
      { numRuns: 200 }
    );
  });

  it('Private personal capsules never appear in Public_Output (Req 14.4)', () => {
    fc.assert(
      fc.property(
        capsuleArb.filter((c) => c.visibility === 'PRIVATE'),
        fc.date(),
        (capsule, clock) => {
          expect(isCapsuleInPublicOutput(capsule, clock)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Group-private capsules never appear in Public_Output (Req 14.4)', () => {
    fc.assert(
      fc.property(
        capsuleArb.filter((c) => c.visibility === 'GROUP_PRIVATE'),
        fc.date(),
        (capsule, clock) => {
          expect(isCapsuleInPublicOutput(capsule, clock)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Sealed or filling capsules never appear in Public_Output (Req 14.4, 27.23)', () => {
    fc.assert(
      fc.property(
        capsuleArb.filter((c) => c.effectiveStatus !== 'OPENED'),
        fc.date(),
        (capsule, clock) => {
          expect(isCapsuleInPublicOutput(capsule, clock)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Group contributions appear in Public_Output if and only if publishPublicly is true (Req 8.16, 14.7)', () => {
    fc.assert(
      fc.property(
        capsuleArb.filter((c) => c.kind === 'group'),
        fc.boolean(),
        contentCheckArb,
        moderationStateArb,
        demoScopeArb,
        fc.date(),
        (capsule, publishPublicly, contentCheck, moderation, demoScope, clock) => {
          const contrib: PublicOutputContribution = {
            id: 'test-contrib',
            capsuleId: capsule.id,
            publishPublicly,
            contentCheckStatus: contentCheck,
            moderationState: moderation,
            demoScope,
          };

          const result = isContributionInPublicOutput(capsule, contrib, clock);

          if (!publishPublicly) {
            expect(result).toBe(false);
          } else {
            const capsuleEligible = isCapsuleInPublicOutput(capsule, clock);
            const contribEligible =
              contentCheck === 'passed' &&
              moderation === 'visible' &&
              (demoScope === 'none' || demoScope === 'showcase');
            expect(result).toBe(capsuleEligible && contribEligible);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it('Contributions with failed or pending content checks never appear in Public_Output (Req 19.16)', () => {
    fc.assert(
      fc.property(
        capsuleArb,
        fc.constantFrom<ContentCheck>('pending', 'failed'),
        fc.date(),
        (capsule, contentCheck, clock) => {
          const contrib: PublicOutputContribution = {
            id: 'test-contrib',
            capsuleId: capsule.id,
            publishPublicly: true,
            contentCheckStatus: contentCheck,
            moderationState: 'visible',
            demoScope: 'none',
          };

          expect(isContributionInPublicOutput(capsule, contrib, clock)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Quarantined or restricted contributions never appear in Public_Output (Req 19.10)', () => {
    fc.assert(
      fc.property(
        capsuleArb,
        fc.constantFrom<ModerationState>('restricted', 'quarantined'),
        fc.date(),
        (capsule, moderation, clock) => {
          const contrib: PublicOutputContribution = {
            id: 'test-contrib',
            capsuleId: capsule.id,
            publishPublicly: true,
            contentCheckStatus: 'passed',
            moderationState: moderation,
            demoScope: 'none',
          };

          expect(isContributionInPublicOutput(capsule, contrib, clock)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Template and sandbox scoped contributions never appear in Public_Output (Req 20.32)', () => {
    fc.assert(
      fc.property(
        capsuleArb,
        fc.constantFrom<DemoScope>('template', 'sandbox'),
        fc.date(),
        (capsule, demoScope, clock) => {
          const contrib: PublicOutputContribution = {
            id: 'test-contrib',
            capsuleId: capsule.id,
            publishPublicly: true,
            contentCheckStatus: 'passed',
            moderationState: 'visible',
            demoScope,
          };

          expect(isContributionInPublicOutput(capsule, contrib, clock)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });
});
