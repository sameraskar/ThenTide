// Pure TypeScript property & unit tests for consent setters (Property 12).
// Validates Requirements 14.8, 14.9, 14.10, 14.17, 28.2, 28.3, 28.4, 28.8.
// Framework independent: no React, Next.js, DOM, or Supabase imports.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CapsuleKind, CapsuleStatus } from '../dates';
import {
  setPublishPubliclyReference,
  setAiProcessingConsentReference,
  isContributionEditable,
  type ConsentActor,
  type ConsentCapsuleContext,
  type ContributionConsentState,
} from './consent';

const PARAMS = { numRuns: 200, seed: 20261119 } as const;

const CAPSULE_STATUSES: CapsuleStatus[] = ['DRAFT', 'FILLING', 'SEALED', 'OPENED', 'CANCELLED'];
const CAPSULE_KINDS: CapsuleKind[] = ['personal', 'group', 'annual'];

const statusArb = fc.constantFrom<CapsuleStatus>(...CAPSULE_STATUSES);
const kindArb = fc.constantFrom<CapsuleKind>(...CAPSULE_KINDS);

const capsuleContextArb: fc.Arbitrary<ConsentCapsuleContext> = fc
  .record({
    status: statusArb,
    kind: kindArb,
    deadlineMs: fc.integer({ min: 1_000_000, max: 2_000_000 }),
    timeOffsetMs: fc.integer({ min: -500_000, max: 500_000 }),
  })
  .map(({ status, kind, deadlineMs, timeOffsetMs }) => ({
    status,
    kind,
    sealingDeadline: new Date(deadlineMs),
    serverTime: new Date(deadlineMs + timeOffsetMs),
  }));

const contributionArb: fc.Arbitrary<ContributionConsentState> = fc.record({
  authorId: fc.uuid(),
  publishPublicly: fc.boolean(),
  aiProcessingConsent: fc.boolean(),
});

describe('Task 9.10: Property 12: Consent setters follow ownership and editability rules', () => {
  describe('Author Ownership Guard (Req 14.8, 28.3)', () => {
    it('strictly rejects any consent change by a non-author, even if Admin or Group Creator', () => {
      fc.assert(
        fc.property(
          contributionArb,
          capsuleContextArb,
          fc.uuid(), // nonAuthorId
          fc.boolean(), // isAdmin
          fc.boolean(), // isGroupCreator
          fc.boolean(), // targetValue
          fc.constantFrom<'publish' | 'ai'>('publish', 'ai'),
          (contrib, capsule, nonAuthorId, isAdmin, isGroupCreator, targetValue, action) => {
            fc.pre(nonAuthorId !== contrib.authorId);

            const nonAuthorActor: ConsentActor = {
              userId: nonAuthorId,
              isAdmin,
              isGroupCreator,
            };

            const result =
              action === 'publish'
                ? setPublishPubliclyReference(contrib, capsule, nonAuthorActor, targetValue)
                : setAiProcessingConsentReference(contrib, capsule, nonAuthorActor, targetValue);

            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(result.code).toBe('TT_NOT_AUTHOR');
              // State must remain strictly unchanged
              expect(result.state).toEqual(contrib);
            }
          }
        ),
        PARAMS
      );
    });

    it('rejects unauthenticated requests with TT_NOT_AUTHOR (matching SQL author_id distinct from auth.uid())', () => {
      fc.assert(
        fc.property(
          contributionArb,
          capsuleContextArb,
          fc.boolean(),
          (contrib, capsule, targetValue) => {
            const anonActor: ConsentActor = { userId: null };

            const pubResult = setPublishPubliclyReference(contrib, capsule, anonActor, targetValue);
            expect(pubResult.ok).toBe(false);
            if (!pubResult.ok) expect(pubResult.code).toBe('TT_NOT_AUTHOR');

            const aiResult = setAiProcessingConsentReference(contrib, capsule, anonActor, targetValue);
            expect(aiResult.ok).toBe(false);
            if (!aiResult.ok) expect(aiResult.code).toBe('TT_NOT_AUTHOR');
          }
        ),
        PARAMS
      );
    });
  });

  describe('Editability Boundaries for AI Consent (Req 28.2, 28.4)', () => {
    it('accepts AI consent change if and only if capsule is FILLING before sealing deadline', () => {
      fc.assert(
        fc.property(
          contributionArb,
          capsuleContextArb,
          fc.boolean(),
          (contrib, capsule, targetValue) => {
            const authorActor: ConsentActor = { userId: contrib.authorId };
            const editable = isContributionEditable(capsule);

            const result = setAiProcessingConsentReference(contrib, capsule, authorActor, targetValue);

            if (editable) {
              expect(result.ok).toBe(true);
              if (result.ok) {
                expect(result.state.aiProcessingConsent).toBe(targetValue);
                // Independence (Req 28.8): publishPublicly must be untouched
                expect(result.state.publishPublicly).toBe(contrib.publishPublicly);
              }
            } else {
              expect(result.ok).toBe(false);
              if (!result.ok) {
                expect(result.code).toBe('TT_CONSENT_LOCKED');
                expect(result.state).toEqual(contrib);
              }
            }
          }
        ),
        PARAMS
      );
    });
  });

  describe('Editability Boundaries for Public Publication (Req 14.9, 14.10, 14.17)', () => {
    it('accepts setting publish_publicly = true only while editable before sealing deadline', () => {
      fc.assert(
        fc.property(
          contributionArb,
          capsuleContextArb,
          (contrib, capsule) => {
            const authorActor: ConsentActor = { userId: contrib.authorId };
            const editable = isContributionEditable(capsule);

            const result = setPublishPubliclyReference(contrib, capsule, authorActor, true);

            if (editable) {
              expect(result.ok).toBe(true);
              if (result.ok) {
                expect(result.state.publishPublicly).toBe(true);
                // Independence (Req 28.8)
                expect(result.state.aiProcessingConsent).toBe(contrib.aiProcessingConsent);
              }
            } else {
              expect(result.ok).toBe(false);
              if (!result.ok) {
                expect(result.code).toBe('TT_CONSENT_LOCKED');
                expect(result.state).toEqual(contrib);
              }
            }
          }
        ),
        PARAMS
      );
    });

    it('always accepts setting publish_publicly = false (consent withdrawal) even after sealing', () => {
      fc.assert(
        fc.property(
          contributionArb,
          capsuleContextArb,
          (contrib, capsule) => {
            const authorActor: ConsentActor = { userId: contrib.authorId };

            const result = setPublishPubliclyReference(contrib, capsule, authorActor, false);

            expect(result.ok).toBe(true);
            if (result.ok) {
              expect(result.state.publishPublicly).toBe(false);
              // Independence (Req 28.8)
              expect(result.state.aiProcessingConsent).toBe(contrib.aiProcessingConsent);
            }
          }
        ),
        PARAMS
      );
    });
  });

  describe('Independence of Consents (Req 28.8)', () => {
    it('guarantees mutating publish_publicly never alters ai_processing_consent and vice-versa', () => {
      fc.assert(
        fc.property(
          contributionArb,
          fc.boolean(),
          (contrib, newValue) => {
            // Under fully editable conditions
            const editableCapsule: ConsentCapsuleContext = {
              status: 'FILLING',
              kind: 'group',
              sealingDeadline: new Date(10_000_000),
              serverTime: new Date(5_000_000),
            };
            const authorActor: ConsentActor = { userId: contrib.authorId };

            // 1. Mutate publish_publicly
            const pubRes = setPublishPubliclyReference(contrib, editableCapsule, authorActor, newValue);
            expect(pubRes.ok).toBe(true);
            if (pubRes.ok) {
              expect(pubRes.state.aiProcessingConsent).toBe(contrib.aiProcessingConsent);
            }

            // 2. Mutate ai_processing_consent
            const aiRes = setAiProcessingConsentReference(contrib, editableCapsule, authorActor, newValue);
            expect(aiRes.ok).toBe(true);
            if (aiRes.ok) {
              expect(aiRes.state.publishPublicly).toBe(contrib.publishPublicly);
            }
          }
        ),
        PARAMS
      );
    });
  });
});
