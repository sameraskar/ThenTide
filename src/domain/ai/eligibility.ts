// src/domain/ai/eligibility.ts
// AI eligibility gate (Req 12.3, 12.9, 27.18, 28.5, 28.6, 28.9, 28.11, 28.12; Property 13)

export type DemoScope = 'none' | 'showcase' | 'template' | 'sandbox';
export type TargetClass = 'public_event' | 'capsule_content';

export interface EligibilityInput {
  targetClass: TargetClass;
  demoScope: DemoScope;
  aiProcessingConsent?: boolean;
  isEffectivelySealed?: boolean;
  isOpened?: boolean;
}

export interface EligibilityConfig {
  aiEnabled: boolean;
  providerConfigured: boolean;
  allowsPrivateContent: boolean;
}

export type EligibilityDecision =
  | { eligible: true; targetClass: TargetClass }
  | {
      eligible: false;
      status: 'unavailable' | 'not_requested' | 'deferred';
      uiText: string;
      reason: string;
    };

/**
 * Evaluates whether an item is eligible for external AI processing.
 *
 * Evaluation order (Design section 7):
 * 1. Configuration: AI_ENABLED false or no provider -> unavailable
 * 2. Demo scope: showcase, template, or sandbox -> unavailable (no live provider call)
 * 3. Target class:
 *    - Public Event_Room material -> eligible under public notice
 *    - Capsule content:
 *      * IF provider.allowsPrivateContent is false -> not_requested ("AI context not available for private content")
 *      * IF provider.allowsPrivateContent is true AND consent is false -> not_requested ("AI context not requested")
 *      * IF provider.allowsPrivateContent is true AND consent is true:
 *          - IF sealed and not opened -> deferred ("Context generated after opening")
 *          - ELSE -> eligible
 */
export function evaluateEligibility(
  input: EligibilityInput,
  config: EligibilityConfig,
): EligibilityDecision {
  // 1. Configuration gate
  if (!config.aiEnabled || !config.providerConfigured) {
    return {
      eligible: false,
      status: 'unavailable',
      uiText: 'Context unavailable',
      reason: 'ai_disabled_or_unconfigured',
    };
  }

  // 2. Demo scope gate
  if (input.demoScope !== 'none') {
    return {
      eligible: false,
      status: 'unavailable',
      uiText: 'Context unavailable',
      reason: 'demo_scope_no_live_calls',
    };
  }

  // 3. Target class gate
  if (input.targetClass === 'public_event') {
    return { eligible: true, targetClass: 'public_event' };
  }

  // Capsule content
  if (!config.allowsPrivateContent) {
    // Provider does not allow private content (Free tier default)
    // NEVER send private capsule content regardless of user consent!
    return {
      eligible: false,
      status: 'not_requested',
      uiText: 'AI context not available for private content',
      reason: 'provider_refuses_private_content',
    };
  }

  // Future privacy-preserving provider with allowsPrivateContent = true
  if (input.aiProcessingConsent !== true) {
    return {
      eligible: false,
      status: 'not_requested',
      uiText: 'AI context not requested',
      reason: 'consent_not_granted',
    };
  }

  // Sealed barrier applies to server workers too (Req 27.18)
  if (input.isEffectivelySealed && !input.isOpened) {
    return {
      eligible: false,
      status: 'deferred',
      uiText: 'Context generated after opening',
      reason: 'sealed_barrier_deferred_until_open',
    };
  }

  return { eligible: true, targetClass: 'capsule_content' };
}

/**
 * Filters contributions for capsule-level Then-vs-Now synthesis.
 * Drops non-consented contributions and drops all contributions if provider does not allow private content.
 */
export function filterConsentedContributions<T extends { aiProcessingConsent?: boolean }>(
  contributions: T[],
  allowsPrivateContent: boolean,
): T[] {
  if (!allowsPrivateContent) {
    return [];
  }
  return contributions.filter((c) => c.aiProcessingConsent === true);
}
