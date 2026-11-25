// Unit tests for group error messages and code mapping (Req 5.5, 5.12, 5.16, 5.17, 6.2, 6.7, 6.8).

import { describe, expect, it } from 'vitest';
import { GROUP_ERROR_MESSAGES, getGroupErrorMessage } from './errors';

describe('Group error message catalogue', () => {
  it('maps known error codes to informative user-facing strings', () => {
    expect(getGroupErrorMessage('TT_GROUP_MANUAL_SEAL')).toContain('cannot be manually sealed');
    expect(getGroupErrorMessage('TT_NOT_CREATOR')).toContain('Only the group creator');
    expect(getGroupErrorMessage('TT_NOT_MEMBER')).toContain('accepted member');
    expect(getGroupErrorMessage('TT_PROPOSAL_PENDING')).toContain('already pending');
    expect(getGroupErrorMessage('TT_DEADLINE_IMMUTABLE')).toContain('cannot be changed');
    expect(getGroupErrorMessage('TT_VERSION_NOT_PENDING')).toContain('not currently pending');
    expect(getGroupErrorMessage('TT_VERSION_STALE')).toContain('contract version has changed');
    expect(getGroupErrorMessage('TT_ALREADY_INVITED')).toContain('already an accepted member');
    expect(getGroupErrorMessage('TT_INVITATION_EXPIRED')).toContain('invitation has expired');
    expect(getGroupErrorMessage('TT_INVITATION_CLOSED')).toContain('no longer open');
    expect(getGroupErrorMessage('TT_USER_NOT_FOUND')).toContain('No user was found');
    expect(getGroupErrorMessage('TT_CANNOT_CANCEL')).toContain('no longer be cancelled');
    expect(getGroupErrorMessage('TT_CAPSULE_SEALED')).toContain('capsule is sealed');
    expect(getGroupErrorMessage('TT_STATE')).toContain('not in the required state');
  });

  it('uses fallback message if code is unknown', () => {
    expect(getGroupErrorMessage('UNKNOWN_CODE', 'Custom fallback')).toBe('Custom fallback');
  });

  it('uses default fallback if code is unknown and no custom fallback provided', () => {
    expect(getGroupErrorMessage('UNKNOWN_CODE')).toBe('An unexpected error occurred with the group capsule.');
  });
});
