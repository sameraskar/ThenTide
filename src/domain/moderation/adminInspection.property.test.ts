// src/domain/moderation/adminInspection.property.test.ts
// Property 43: Admin report-review function authorization
// Validates: Requirements 3.20, 19.10, 19.14, 27.18, 27.36, 27.37, 27.43, 27.44, 27.45, 23.44

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  canAdminInspectContribution,
  canReadSealedContributionPayload,
} from './adminInspection';
import type { ReportStatus, TargetType } from './types';

describe('Property 43: Admin report-review function authorization', () => {
  const validReasonArb = fc.string({ minLength: 1, maxLength: 500 }).filter((s) => s.trim().length > 0);

  it('inspect succeeds only when caller is Admin, report is OPEN on exact Contribution, and reason is valid', () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.uuid(),
        validReasonArb,
        (adminId, reportId, contributionId, reason) => {
          const result = canAdminInspectContribution({
            actor: { id: adminId, isAdmin: true, isAnonymous: false },
            report: {
              id: reportId,
              status: 'OPEN',
              targetType: 'contribution',
              targetId: contributionId,
              demoScope: 'none',
            },
            targetContribution: {
              id: contributionId,
              capsuleId: 'capsule-1',
              demoScope: 'none',
            },
            reason,
          });

          expect(result.authorized).toBe(true);
          expect(result.auditAction).toBe('admin_inspect_contribution');
          expect(result.auditPayload).toEqual({
            admin: adminId,
            report_id: reportId,
            contribution_id: contributionId,
            reason,
          });
          expect(result.hasWriteEffect).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('denies non-Admin and anonymous callers regardless of report state or reason', () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.uuid(),
        validReasonArb,
        fc.boolean(),
        (userId, reportId, contributionId, reason, isAnonymous) => {
          const result = canAdminInspectContribution({
            actor: { id: userId, isAdmin: false, isAnonymous },
            report: {
              id: reportId,
              status: 'OPEN',
              targetType: 'contribution',
              targetId: contributionId,
            },
            targetContribution: { id: contributionId, capsuleId: 'capsule-1' },
            reason,
          });

          expect(result.authorized).toBe(false);
          expect(result.errorCode).toBe('TT_FORBIDDEN');
          expect(result.hasWriteEffect).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('denies inspection when report status is RESOLVED or DISMISSED', () => {
    const closedStatusArb = fc.constantFrom<ReportStatus>('RESOLVED', 'DISMISSED');

    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.uuid(),
        closedStatusArb,
        validReasonArb,
        (adminId, reportId, contributionId, status, reason) => {
          const result = canAdminInspectContribution({
            actor: { id: adminId, isAdmin: true, isAnonymous: false },
            report: {
              id: reportId,
              status,
              targetType: 'contribution',
              targetId: contributionId,
            },
            targetContribution: { id: contributionId, capsuleId: 'capsule-1' },
            reason,
          });

          expect(result.authorized).toBe(false);
          expect(result.errorCode).toBe('TT_REPORT_NOT_OPEN');
          expect(result.hasWriteEffect).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('denies inspection when target type is not contribution or targets a different contribution', () => {
    const nonContributionTypeArb = fc.constantFrom<TargetType>(
      'event_record',
      'event_post',
      'source_card',
      'reflection',
      'profile'
    );

    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.uuid(),
        fc.uuid(),
        nonContributionTypeArb,
        validReasonArb,
        (adminId, reportId, targetId, actualContribId, targetType, reason) => {
          // Case 1: non-contribution target type
          const result1 = canAdminInspectContribution({
            actor: { id: adminId, isAdmin: true, isAnonymous: false },
            report: {
              id: reportId,
              status: 'OPEN',
              targetType,
              targetId,
            },
            targetContribution: { id: actualContribId, capsuleId: 'capsule-1' },
            reason,
          });
          expect(result1.authorized).toBe(false);
          expect(result1.errorCode).toBe('TT_REPORT_TARGET_MISMATCH');

          // Case 2: different contribution id
          if (targetId !== actualContribId) {
            const result2 = canAdminInspectContribution({
              actor: { id: adminId, isAdmin: true, isAnonymous: false },
              report: {
                id: reportId,
                status: 'OPEN',
                targetType: 'contribution',
                targetId,
              },
              targetContribution: { id: actualContribId, capsuleId: 'capsule-1' },
              reason,
            });
            expect(result2.authorized).toBe(false);
            expect(result2.errorCode).toBe('TT_REPORT_TARGET_MISMATCH');
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('rejects invalid review reason (empty, whitespace-only, or over 500 characters)', () => {
    const invalidReasonArb = fc.oneof(
      fc.constant(''),
      fc.constant('   '),
      fc.string({ minLength: 501, maxLength: 600 })
    );

    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.uuid(),
        invalidReasonArb,
        (adminId, reportId, contributionId, reason) => {
          const result = canAdminInspectContribution({
            actor: { id: adminId, isAdmin: true, isAnonymous: false },
            report: {
              id: reportId,
              status: 'OPEN',
              targetType: 'contribution',
              targetId: contributionId,
            },
            targetContribution: { id: contributionId, capsuleId: 'capsule-1' },
            reason,
          });

          expect(result.authorized).toBe(false);
          expect(result.errorCode).toBe('TT_VALIDATION');
        }
      ),
      { numRuns: 100 }
    );
  });

  it('enforces that sealed payloads are denied to all ordinary read paths (owner, creator, authors, members, and Admins via general select)', () => {
    const ordinaryRoleArb = fc.constantFrom<'owner' | 'group_creator' | 'accepted_member' | 'author' | 'admin' | 'anonymous' | 'non_member'>(
      'owner',
      'group_creator',
      'accepted_member',
      'author',
      'admin',
      'anonymous',
      'non_member'
    );

    fc.assert(
      fc.property(ordinaryRoleArb, (role) => {
        // While SEALED, general read is denied to every role without exception (Req 27.18, 27.45)
        const canReadOrdinary = canReadSealedContributionPayload({
          actorRole: role,
          capsuleStatus: 'SEALED',
          viaDedicatedInspectRpc: false,
        });
        expect(canReadOrdinary).toBe(false);

        // Even with inspect RPC, non-admins are denied
        if (role !== 'admin') {
          const canInspectNonAdmin = canReadSealedContributionPayload({
            actorRole: role,
            capsuleStatus: 'SEALED',
            viaDedicatedInspectRpc: true,
            inspectAuthorized: true,
          });
          expect(canInspectNonAdmin).toBe(false);
        }
      }),
      { numRuns: 100 }
    );
  });
});
