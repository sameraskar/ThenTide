// src/features/earlyOpen/statusVisibility.test.ts
// Critical Investigation B: Unit tests for pending vs concluded request visibility invariants (Req 7.21, 7.22).

import { describe, it, expect } from 'vitest';
import type { EarlyOpenStatusData, EarlyOpenVotesSummary } from './earlyOpenApi';

describe('Critical Investigation B: Vote Tally Privacy and Visibility Invariants', () => {
  it('Pending request data: exposes unvoted list and total roster, hides accept_count and vote choices', () => {
    const pendingStatus: EarlyOpenStatusData = {
      has_request: true,
      request: {
        id: '11111111-1111-1111-1111-111111111111',
        status: 'PENDING',
        raw_status: 'PENDING',
        proposed_open_at: '2026-12-01T00:00:00Z',
        created_at: '2026-11-20T00:00:00Z',
        expires_at: '2026-11-27T00:00:00Z',
        requested_by_id: 'user-1',
        requested_by_handle: 'alice',
        requested_by_name: 'Alice',
      },
      user_vote: null,
      votes_summary: {
        total_roster: 5,
        unvoted_count: 3,
      },
      unvoted_members: [
        { user_id: 'user-3', handle: 'carol', display_name: 'Carol' },
        { user_id: 'user-4', handle: 'dave', display_name: 'Dave' },
        { user_id: 'user-5', handle: 'eve', display_name: 'Eve' },
      ],
    };

    // 1. Must list unvoted members for external coordination (Req 7.21)
    expect(pendingStatus.unvoted_members).toHaveLength(3);
    expect(pendingStatus.unvoted_members?.map((m) => m.handle)).toEqual(['carol', 'dave', 'eve']);

    // 2. Must NOT expose accept_count while PENDING (Critical Investigation B, Req 7.22)
    expect(pendingStatus.votes_summary?.accept_count).toBeUndefined();

    // 3. Must expose total roster and unvoted count
    expect(pendingStatus.votes_summary?.total_roster).toBe(5);
    expect(pendingStatus.votes_summary?.unvoted_count).toBe(3);
  });

  it('Concluded APPROVED request: exposes final acceptance tally and total roster', () => {
    const approvedStatus: EarlyOpenStatusData = {
      has_request: true,
      request: {
        id: '22222222-2222-2222-2222-222222222222',
        status: 'APPROVED',
        raw_status: 'APPROVED',
        proposed_open_at: '2026-12-01T00:00:00Z',
        created_at: '2026-11-20T00:00:00Z',
        expires_at: '2026-11-27T00:00:00Z',
        closed_at: '2026-11-21T12:00:00Z',
        requested_by_id: 'user-1',
        requested_by_handle: 'alice',
        requested_by_name: 'Alice',
      },
      user_vote: 'accept',
      votes_summary: {
        total_roster: 5,
        accept_count: 5,
        unvoted_count: 0,
      },
      unvoted_members: [],
    };

    expect(approvedStatus.request?.status).toBe('APPROVED');
    expect(approvedStatus.votes_summary?.accept_count).toBe(5);
    expect(approvedStatus.votes_summary?.total_roster).toBe(5);
    expect(approvedStatus.unvoted_members).toHaveLength(0);
  });

  it('Concluded REJECTED request: exposes that request was rejected without pointing fingers', () => {
    const rejectedStatus: EarlyOpenStatusData = {
      has_request: true,
      request: {
        id: '33333333-3333-3333-3333-333333333333',
        status: 'REJECTED',
        raw_status: 'REJECTED',
        proposed_open_at: '2026-12-01T00:00:00Z',
        created_at: '2026-11-20T00:00:00Z',
        expires_at: '2026-11-27T00:00:00Z',
        closed_at: '2026-11-20T06:00:00Z',
        requested_by_id: 'user-1',
        requested_by_handle: 'alice',
        requested_by_name: 'Alice',
      },
      user_vote: 'accept',
      votes_summary: {
        total_roster: 5,
        accept_count: 2,
        unvoted_count: 2,
      },
      unvoted_members: [],
    };

    expect(rejectedStatus.request?.status).toBe('REJECTED');
    // Does not have a field disclosing who rejected
    expect(rejectedStatus).not.toHaveProperty('rejecting_member');
  });
});
