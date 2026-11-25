// src/domain/ai/eligibility.property.test.ts
// Property 13: AI eligibility (consent and provider flag)
// Validates: Requirements 12.3, 12.9, 12.25, 12.28, 20.30, 27.18, 28.5, 28.6, 28.9, 28.11, 28.12, 23.26, 23.45

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  evaluateEligibility,
  filterConsentedContributions,
  type DemoScope,
  type TargetClass,
} from './eligibility';

describe('Property 13: AI eligibility (consent and provider flag)', () => {
  it('When provider.allowsPrivateContent is false, capsule content is NEVER eligible regardless of consent', () => {
    fc.assert(
      fc.property(
        fc.boolean(), // consent (true or false)
        fc.boolean(), // sealed
        fc.boolean(), // opened
        (consent, sealed, opened) => {
          const decision = evaluateEligibility(
            {
              targetClass: 'capsule_content',
              demoScope: 'none',
              aiProcessingConsent: consent,
              isEffectivelySealed: sealed,
              isOpened: opened,
            },
            {
              aiEnabled: true,
              providerConfigured: true,
              allowsPrivateContent: false, // Free tier default
            }
          );

          expect(decision.eligible).toBe(false);
          if (!decision.eligible) {
            expect(decision.status).toBe('not_requested');
            expect(decision.uiText).toBe('AI context not available for private content');
          }
        }
      ),
      { numRuns: 50 }
    );
  });

  it('Public event room material is eligible without per-record consent when AI is enabled', () => {
    fc.assert(
      fc.property(
        fc.boolean(), // allowsPrivateContent
        (allowsPrivateContent) => {
          const decision = evaluateEligibility(
            {
              targetClass: 'public_event',
              demoScope: 'none',
            },
            {
              aiEnabled: true,
              providerConfigured: true,
              allowsPrivateContent,
            }
          );

          expect(decision.eligible).toBe(true);
        }
      ),
      { numRuns: 50 }
    );
  });

  it('Demo scopes (showcase, template, sandbox) never trigger live provider calls', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<DemoScope>('showcase', 'template', 'sandbox'),
        fc.constantFrom<TargetClass>('public_event', 'capsule_content'),
        fc.boolean(), // consent
        (demoScope, targetClass, consent) => {
          const decision = evaluateEligibility(
            {
              targetClass,
              demoScope,
              aiProcessingConsent: consent,
            },
            {
              aiEnabled: true,
              providerConfigured: true,
              allowsPrivateContent: true,
            }
          );

          expect(decision.eligible).toBe(false);
          if (!decision.eligible) {
            expect(decision.status).toBe('unavailable');
          }
        }
      ),
      { numRuns: 50 }
    );
  });

  it('When allowsPrivateContent is true, capsule content requires consent', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        (consent) => {
          const decision = evaluateEligibility(
            {
              targetClass: 'capsule_content',
              demoScope: 'none',
              aiProcessingConsent: consent,
              isEffectivelySealed: false,
              isOpened: false,
            },
            {
              aiEnabled: true,
              providerConfigured: true,
              allowsPrivateContent: true,
            }
          );

          if (consent) {
            expect(decision.eligible).toBe(true);
          } else {
            expect(decision.eligible).toBe(false);
            if (!decision.eligible) {
              expect(decision.status).toBe('not_requested');
              expect(decision.uiText).toBe('AI context not requested');
            }
          }
        }
      ),
      { numRuns: 50 }
    );
  });

  it('Sealed capsule content with consent is deferred until open', () => {
    const decision = evaluateEligibility(
      {
        targetClass: 'capsule_content',
        demoScope: 'none',
        aiProcessingConsent: true,
        isEffectivelySealed: true,
        isOpened: false,
      },
      {
        aiEnabled: true,
        providerConfigured: true,
        allowsPrivateContent: true,
      }
    );

    expect(decision.eligible).toBe(false);
    if (!decision.eligible) {
      expect(decision.status).toBe('deferred');
      expect(decision.uiText).toBe('Context generated after opening');
    }
  });

  it('filterConsentedContributions drops all items if provider does not allow private content', () => {
    const items = [
      { id: '1', aiProcessingConsent: true },
      { id: '2', aiProcessingConsent: false },
    ];
    const filtered = filterConsentedContributions(items, false);
    expect(filtered).toHaveLength(0);

    const filteredAllowed = filterConsentedContributions(items, true);
    expect(filteredAllowed).toHaveLength(1);
    expect(filteredAllowed[0]?.id).toBe('1');
  });
});
