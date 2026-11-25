// src/domain/moderation/adminInspection.ts
// Pure model for Admin Report-Review RPC authorization and sealed contribution access boundary (Task 27.2, 27.4; Property 43)
// Requirements: 3.20, 19.10, 19.14, 27.18, 27.36, 27.37, 27.43, 27.44, 27.45

import type { ReportStatus, TargetType } from './types';

export interface AdminInspectionInput {
  actor: {
    id: string;
    isAdmin: boolean;
    isAnonymous: boolean;
  };
  report?: {
    id: string;
    status: ReportStatus;
    targetType: TargetType;
    targetId: string;
    demoScope?: string;
  } | null;
  targetContribution: {
    id: string;
    capsuleId: string;
    demoScope?: string;
  };
  reason: string;
}

export interface AdminInspectionResult {
  authorized: boolean;
  errorCode?: 'TT_FORBIDDEN' | 'TT_VALIDATION' | 'TT_NOT_FOUND' | 'TT_REPORT_NOT_OPEN' | 'TT_REPORT_TARGET_MISMATCH';
  errorDetail?: Record<string, unknown>;
  auditAction?: 'admin_inspect_contribution';
  auditPayload?: {
    admin: string;
    report_id: string;
    contribution_id: string;
    reason: string;
  };
  hasWriteEffect: boolean;
}

/**
 * Validates whether an actor may inspect a reported Contribution through the dedicated report-review RPC.
 * Requirements: 3.20, 19.10, 19.14, 27.43, 27.44, 27.45.
 */
export function canAdminInspectContribution(input: AdminInspectionInput): AdminInspectionResult {
  // 1. Admin role required; anonymous sessions and non-admins denied (Req 27.43, 27.44)
  if (!input.actor.isAdmin || input.actor.isAnonymous) {
    return {
      authorized: false,
      errorCode: 'TT_FORBIDDEN',
      errorDetail: { reason: 'admin_required' },
      hasWriteEffect: false,
    };
  }

  // 2. Reason length between 1 and 500 trimmed characters (Req 27.43, 27.44)
  const trimmedReason = input.reason.trim();
  if (trimmedReason.length < 1 || input.reason.length > 500) {
    return {
      authorized: false,
      errorCode: 'TT_VALIDATION',
      errorDetail: { fields: { reason: 'length' } },
      hasWriteEffect: false,
    };
  }

  // 3. Report must exist
  if (!input.report) {
    return {
      authorized: false,
      errorCode: 'TT_NOT_FOUND',
      errorDetail: { reason: 'report_not_found' },
      hasWriteEffect: false,
    };
  }

  // 4. Report status must be OPEN (denied after RESOLVED or DISMISSED) (Req 27.44)
  if (input.report.status !== 'OPEN') {
    return {
      authorized: false,
      errorCode: 'TT_REPORT_NOT_OPEN',
      errorDetail: { reason: 'report_not_open' },
      hasWriteEffect: false,
    };
  }

  // 5. Target must be a contribution (Req 27.43, 27.44)
  if (input.report.targetType !== 'contribution') {
    return {
      authorized: false,
      errorCode: 'TT_REPORT_TARGET_MISMATCH',
      errorDetail: { reason: 'target_is_not_contribution' },
      hasWriteEffect: false,
    };
  }

  // 6. Report must target the exact Contribution requested (Req 27.43)
  if (input.report.targetId !== input.targetContribution.id) {
    return {
      authorized: false,
      errorCode: 'TT_REPORT_TARGET_MISMATCH',
      errorDetail: { reason: 'target_id_mismatch' },
      hasWriteEffect: false,
    };
  }

  // 7. Demo scope guard: sandbox/showcase/template rows refused (design line 652)
  if (input.report.demoScope && input.report.demoScope !== 'none') {
    return {
      authorized: false,
      errorCode: 'TT_FORBIDDEN',
      errorDetail: { reason: 'demo_scope_refused' },
      hasWriteEffect: false,
    };
  }

  // 8. Inspection succeeds, records audit action, and produces zero write effects (Req 27.43)
  return {
    authorized: true,
    auditAction: 'admin_inspect_contribution',
    auditPayload: {
      admin: input.actor.id,
      report_id: input.report.id,
      contribution_id: input.targetContribution.id,
      reason: input.reason,
    },
    hasWriteEffect: false,
  };
}

export interface SealedAccessInput {
  actorRole: 'owner' | 'group_creator' | 'accepted_member' | 'author' | 'admin' | 'anonymous' | 'non_member';
  capsuleStatus: 'DRAFT' | 'FILLING' | 'SEALED' | 'OPENED';
  viaDedicatedInspectRpc: boolean;
  inspectAuthorized?: boolean;
}

/**
 * Checks whether an actor can access sealed Contribution payloads through ordinary read paths.
 * Invariant (Req 27.18, 27.45):
 * WHILE a Capsule's Effective_Status is SEALED, EVERY actor (including owner, group creator,
 * authors, accepted members, and Admins via general read) is denied read access to sealed
 * Contribution payloads and media. The ONLY exception is an Admin via the dedicated inspect RPC.
 */
export function canReadSealedContributionPayload(input: SealedAccessInput): boolean {
  if (input.capsuleStatus === 'OPENED') {
    return input.actorRole === 'owner' || input.actorRole === 'group_creator' || input.actorRole === 'accepted_member' || input.actorRole === 'author';
  }

  if (input.capsuleStatus === 'SEALED') {
    // Only the dedicated report-review function can access a sealed contribution
    if (input.viaDedicatedInspectRpc && input.actorRole === 'admin') {
      return Boolean(input.inspectAuthorized);
    }
    // All other actors (owner, creator, author, member, non-member, anonymous, and admin via general select) denied
    return false;
  }

  // FILLING or DRAFT
  if (input.actorRole === 'owner' || input.actorRole === 'group_creator' || input.actorRole === 'accepted_member') {
    return true;
  }

  return false;
}
