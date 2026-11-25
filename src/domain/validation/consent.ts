// Pure TypeScript reference model for consent setters (Req 14.8, 14.9, 14.10, 14.17, 28.2, 28.3, 28.4, 28.8).
// Mirrors public.set_publish_publicly and public.set_ai_processing_consent in 0010_contribution_reflection_rpcs.sql.
// Framework independent: no React, Next.js, DOM, or Supabase imports.

import type { CapsuleKind, CapsuleStatus } from '../dates';

export interface ConsentCapsuleContext {
  status: CapsuleStatus;
  kind: CapsuleKind;
  sealingDeadline: Date;
  serverTime: Date;
}

export interface ContributionConsentState {
  authorId: string;
  publishPublicly: boolean;
  aiProcessingConsent: boolean;
}

export interface ConsentActor {
  userId: string | null; // null if anonymous
  isAdmin?: boolean;
  isGroupCreator?: boolean;
}

export type ConsentErrorCode = 'TT_NOT_AUTHOR' | 'TT_CONSENT_LOCKED';

export type ConsentMutationResult =
  | { ok: true; state: ContributionConsentState }
  | { ok: false; code: ConsentErrorCode; state: ContributionConsentState };

/**
 * Checks whether a contribution is currently editable under Requirement 4.
 * Editable strictly while status is FILLING and serverTime < sealingDeadline.
 */
export function isContributionEditable(ctx: ConsentCapsuleContext): boolean {
  return ctx.status === 'FILLING' && ctx.serverTime.getTime() < ctx.sealingDeadline.getTime();
}

/**
 * Pure reference implementation of public.set_publish_publicly (Req 14.8, 14.9, 14.10, 14.17).
 * Mirrors public.set_publish_publicly in 0010_contribution_reflection_rpcs.sql.
 */
export function setPublishPubliclyReference(
  current: ContributionConsentState,
  capsule: ConsentCapsuleContext,
  actor: ConsentActor,
  newValue: boolean
): ConsentMutationResult {
  // Req 14.8: Only author can set consent (not admin, not group creator, not unauthenticated).
  // Matches SQL: if v_contrib.author_id is distinct from auth.uid() then fail('TT_NOT_AUTHOR')
  if (!actor.userId || actor.userId !== current.authorId) {
    return { ok: false, code: 'TT_NOT_AUTHOR', state: current };
  }

  // Req 14.9 & 14.17: Setting to true is allowed only while editable before sealing deadline
  if (newValue === true) {
    if (!isContributionEditable(capsule)) {
      return { ok: false, code: 'TT_CONSENT_LOCKED', state: current };
    }
  }

  // Req 14.10: Setting to false is permitted even after sealing for withdrawal of public consent
  return {
    ok: true,
    state: {
      ...current,
      publishPublicly: newValue, // aiProcessingConsent remains untouched (Req 28.8)
    },
  };
}

/**
 * Pure reference implementation of public.set_ai_processing_consent (Req 28.1, 28.2, 28.3, 28.4, 28.8).
 * Mirrors public.set_ai_processing_consent in 0010_contribution_reflection_rpcs.sql.
 */
export function setAiProcessingConsentReference(
  current: ContributionConsentState,
  capsule: ConsentCapsuleContext,
  actor: ConsentActor,
  newValue: boolean
): ConsentMutationResult {
  // Req 28.3: Only author can set consent (not admin, not group creator, not unauthenticated).
  // Matches SQL: if v_contrib.author_id is distinct from auth.uid() then fail('TT_NOT_AUTHOR')
  if (!actor.userId || actor.userId !== current.authorId) {
    return { ok: false, code: 'TT_NOT_AUTHOR', state: current };
  }

  // Req 28.2 & 28.4: AI consent changes are allowed strictly while editable before sealing deadline
  if (!isContributionEditable(capsule)) {
    return { ok: false, code: 'TT_CONSENT_LOCKED', state: current };
  }

  return {
    ok: true,
    state: {
      ...current,
      aiProcessingConsent: newValue, // publishPublicly remains untouched (Req 28.8)
    },
  };
}
