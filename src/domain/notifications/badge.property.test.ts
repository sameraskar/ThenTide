// src/domain/notifications/badge.property.test.ts
// Property 23: Unread badge formatting (Task 21.5)
// Validates: Requirement 16.12

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { formatUnreadBadge } from './formatUnreadBadge';

describe('Property 23: Unread badge formatting', () => {
  it('returns null for count 0 or non-positive counts (Req 16.12)', () => {
    expect(formatUnreadBadge(0)).toBeNull();
    fc.assert(
      fc.property(fc.integer({ max: 0 }), (count) => {
        expect(formatUnreadBadge(count)).toBeNull();
      }),
      { numRuns: 100 }
    );
  });

  it('returns exact decimal string for 1 to 99 (Req 16.12)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 99 }), (count) => {
        expect(formatUnreadBadge(count)).toBe(String(count));
      }),
      { numRuns: 100 }
    );
  });

  it('returns "99+" for counts of 100 or more (Req 16.12)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 10_000_000 }), (count) => {
        expect(formatUnreadBadge(count)).toBe('99+');
      }),
      { numRuns: 100 }
    );
  });

  it('handles fractional numbers by flooring (e.g. 1.5 -> "1", 99.9 -> "99", 100.1 -> "99+")' , () => {
    expect(formatUnreadBadge(1.5)).toBe('1');
    expect(formatUnreadBadge(99.9)).toBe('99');
    expect(formatUnreadBadge(100.1)).toBe('99+');
    expect(formatUnreadBadge(0.9)).toBeNull();
  });
});
