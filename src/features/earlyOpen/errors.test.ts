// Unit tests for early-open error message catalogue (Req 7.2, 7.3, 7.4, 7.5, 7.10, 7.11, 7.12).

import { describe, expect, it } from 'vitest';
import { EARLY_OPEN_ERROR_MESSAGES, getEarlyOpenErrorMessage } from './errors';

describe('Early open error message catalogue', () => {
  it('maps known error codes to informative user-facing strings', () => {
    expect(getEarlyOpenErrorMessage('TT_DATE_PAST')).toContain('must be in the future');
    expect(getEarlyOpenErrorMessage('TT_DATE_NOT_EARLIER')).toContain('must be earlier than the current scheduled');
    expect(getEarlyOpenErrorMessage('TT_REQUEST_PENDING')).toContain('already pending');
    expect(getEarlyOpenErrorMessage('TT_REQUEST_CLOSED')).toContain('is closed or has reached');
    expect(getEarlyOpenErrorMessage('TT_DUPLICATE_VOTE')).toContain('already submitted a vote');
    expect(getEarlyOpenErrorMessage('TT_NOT_MEMBER')).toContain('frozen roster');
    expect(getEarlyOpenErrorMessage('TT_STATE')).toContain('not sealed');
    expect(getEarlyOpenErrorMessage('TT_NOT_FOUND')).toContain('not found');
  });

  it('uses fallback message if code is unknown', () => {
    expect(getEarlyOpenErrorMessage('UNKNOWN_CODE', 'Custom message')).toBe('Custom message');
  });

  it('uses default fallback if code is unknown and no custom message provided', () => {
    expect(getEarlyOpenErrorMessage('UNKNOWN_CODE')).toBe('An unexpected error occurred with the early-opening request.');
  });
});
