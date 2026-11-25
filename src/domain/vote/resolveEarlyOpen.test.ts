// Unit tests for early-opening vote resolution reference model (Req 7.13, 7.14, 7.16, 7.17; design.md lines 451-452).

import { describe, expect, it } from 'vitest';
import { resolveEarlyOpen } from './resolveEarlyOpen';
import type { Decision } from './types';

describe('resolveEarlyOpen reference model', () => {
  const roster = ['user-1', 'user-2', 'user-3'];
  const expiresAt = 1000;

  it('returns PENDING when no votes have been cast before expiry', () => {
    const votes = new Map<string, Decision>();
    expect(resolveEarlyOpen(roster, votes, 500, expiresAt)).toBe('PENDING');
  });

  it('returns PENDING when some members have accepted before expiry', () => {
    const votes = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'ACCEPT'],
    ]);
    expect(resolveEarlyOpen(roster, votes, 500, expiresAt)).toBe('PENDING');
  });

  it('returns APPROVED when all members on roster vote ACCEPT before expiry', () => {
    const votes = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'ACCEPT'],
      ['user-3', 'ACCEPT'],
    ]);
    expect(resolveEarlyOpen(roster, votes, 500, expiresAt)).toBe('APPROVED');
  });

  it('returns REJECTED immediately if any member on roster votes REJECT', () => {
    const votes = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'REJECT'],
    ]);
    expect(resolveEarlyOpen(roster, votes, 500, expiresAt)).toBe('REJECTED');
  });

  it('returns REJECTED even if another member voted ACCEPT after REJECT', () => {
    const votes = new Map<string, Decision>([
      ['user-1', 'REJECT'],
      ['user-2', 'ACCEPT'],
      ['user-3', 'ACCEPT'],
    ]);
    expect(resolveEarlyOpen(roster, votes, 500, expiresAt)).toBe('REJECTED');
  });

  it('returns EXPIRED when now >= expiresAt without unanimous ACCEPT or REJECT', () => {
    const votes = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'ACCEPT'],
    ]);
    expect(resolveEarlyOpen(roster, votes, 1000, expiresAt)).toBe('EXPIRED');
    expect(resolveEarlyOpen(roster, votes, 1001, expiresAt)).toBe('EXPIRED');
  });

  it('prioritizes REJECTED over EXPIRED if a rejection occurred before or at expiry', () => {
    const votes = new Map<string, Decision>([
      ['user-1', 'REJECT'],
    ]);
    expect(resolveEarlyOpen(roster, votes, 1200, expiresAt)).toBe('REJECTED');
  });

  it('prioritizes APPROVED over EXPIRED if unanimous accept occurred before or at expiry', () => {
    const votes = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'ACCEPT'],
      ['user-3', 'ACCEPT'],
    ]);
    expect(resolveEarlyOpen(roster, votes, 1000, expiresAt)).toBe('APPROVED');
  });

  it('ignores votes from non-roster users', () => {
    const votes = new Map<string, Decision>([
      ['user-1', 'ACCEPT'],
      ['user-2', 'ACCEPT'],
      ['stranger', 'REJECT'], // non-roster
    ]);
    // Since stranger is not in roster, the vote is not counted
    expect(resolveEarlyOpen(roster, votes, 500, expiresAt)).toBe('PENDING');

    votes.set('user-3', 'ACCEPT');
    expect(resolveEarlyOpen(roster, votes, 500, expiresAt)).toBe('APPROVED');
  });
});
