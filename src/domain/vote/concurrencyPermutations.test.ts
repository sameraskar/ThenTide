// src/domain/vote/concurrencyPermutations.test.ts
// Task 15.5: Domain-level order permutation tests for vote sequences.
// NOTE: These tests verify domain-level ordering logic in Vitest.
// They do NOT verify PostgreSQL transaction locking or row-lock behavior.

import { describe, it, expect } from 'vitest';
import { resolveEarlyOpen } from './resolveEarlyOpen';
import type { Decision, EarlyOpenStatus } from './types';

describe('Task 15.5 A: Domain-Level Order Permutations', () => {
  const roster = ['user-1', 'user-2', 'user-3'];
  const now = 1_000_000;
  const expiresAt = 2_000_000;

  it('Final required approval racing with a rejection: rejection arriving first yields REJECTED', () => {
    // Sequence 1: user-1 accept, user-2 reject, user-3 accept
    const votesSeq1 = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'REJECT'],
      ['user-3', 'ACCEPT'],
    ]);
    expect(resolveEarlyOpen(roster, votesSeq1, now, expiresAt)).toBe('REJECTED');
  });

  it('Final required approval racing with a rejection: rejection arriving last yields REJECTED', () => {
    // Sequence 2: user-1 accept, user-3 accept, user-2 reject
    const votesSeq2 = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-3', 'ACCEPT'],
      ['user-2', 'REJECT'],
    ]);
    expect(resolveEarlyOpen(roster, votesSeq2, now, expiresAt)).toBe('REJECTED');
  });

  it('All permutations of unanimous accepts always yield APPROVED', () => {
    const permutations = [
      ['user-1', 'user-2', 'user-3'],
      ['user-1', 'user-3', 'user-2'],
      ['user-2', 'user-1', 'user-3'],
      ['user-2', 'user-3', 'user-1'],
      ['user-3', 'user-1', 'user-2'],
      ['user-3', 'user-2', 'user-1'],
    ];

    for (const p of permutations) {
      const votes = new Map<string, Decision>();
      for (const uid of p) {
        votes.set(uid, 'ACCEPT');
      }
      expect(resolveEarlyOpen(roster, votes, now, expiresAt)).toBe('APPROVED');
    }
  });

  it('Two members voting simultaneously while 1 vote is missing leaves request PENDING', () => {
    // Both vote ACCEPT simultaneously, but user-3 has not voted
    const concurrentVotes = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'ACCEPT'],
    ]);
    expect(resolveEarlyOpen(roster, concurrentVotes, now, expiresAt)).toBe('PENDING');
  });

  it('Simulating vote arriving after expiry timestamp: resolves to EXPIRED even if all vote accept', () => {
    const expiredTime = 2_000_001;
    // Missing 1 vote when expiry is reached
    const partialVotes = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'ACCEPT'],
    ]);
    expect(resolveEarlyOpen(roster, partialVotes, expiredTime, expiresAt)).toBe('EXPIRED');
  });
});
