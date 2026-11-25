// Pure reference implementation for Public_Output selection (Task 19.9, Property 10)
// Requirements: 8.16, 14.4, 14.6, 14.7, 14.16, 20.32, 22.4, 22.5, 22.6, 27.23

import type { DemoScope } from './types';
export type { DemoScope };

export type Visibility = 'PRIVATE' | 'GROUP_PRIVATE' | 'PUBLIC_ON_OPENING';
export type ModerationState = 'visible' | 'restricted' | 'quarantined';
export type ContentCheck = 'pending' | 'passed' | 'failed';
export type CapsuleKind = 'personal' | 'group' | 'annual';

export interface PublicOutputCapsule {
  id: string;
  kind: CapsuleKind;
  visibility: Visibility;
  effectiveStatus: 'DRAFT' | 'FILLING' | 'SEALED' | 'OPENED' | 'CANCELLED';
  moderationState: ModerationState;
  demoScope: DemoScope;
  opensAt: Date;
}

export interface PublicOutputContribution {
  id: string;
  capsuleId: string;
  publishPublicly: boolean;
  contentCheckStatus: ContentCheck;
  moderationState: ModerationState;
  demoScope: DemoScope;
}

/**
 * Decides whether a capsule is eligible to appear in Public_Output (Explore, Home, public profiles).
 * Reference predicate:
 * - visibility is PUBLIC_ON_OPENING
 * - effective status is OPENED
 * - moderationState is 'visible'
 * - demoScope is 'none' or 'showcase' (template and sandbox rows never appear)
 */
export function isCapsuleInPublicOutput(capsule: PublicOutputCapsule, clock: Date): boolean {
  if (capsule.visibility !== 'PUBLIC_ON_OPENING') return false;
  if (capsule.effectiveStatus !== 'OPENED') return false;
  if (capsule.moderationState !== 'visible') return false;
  if (capsule.demoScope !== 'none' && capsule.demoScope !== 'showcase') return false;
  if (Number.isNaN(clock.getTime()) || Number.isNaN(capsule.opensAt.getTime())) return false;
  if (clock.getTime() < capsule.opensAt.getTime()) return false;
  return true;
}

/**
 * Decides whether an individual contribution is eligible to appear in Public_Output.
 * Reference predicate:
 * - parent capsule is in Public_Output
 * - if capsule is group: contribution.publishPublicly must be true
 * - contentCheckStatus is 'passed'
 * - moderationState is 'visible'
 * - demoScope is 'none' or 'showcase'
 */
export function isContributionInPublicOutput(
  capsule: PublicOutputCapsule,
  contribution: PublicOutputContribution,
  clock: Date
): boolean {
  if (!isCapsuleInPublicOutput(capsule, clock)) return false;
  if (capsule.kind === 'group' && !contribution.publishPublicly) return false;
  if (contribution.contentCheckStatus !== 'passed') return false;
  if (contribution.moderationState !== 'visible') return false;
  if (contribution.demoScope !== 'none' && contribution.demoScope !== 'showcase') return false;
  return true;
}
