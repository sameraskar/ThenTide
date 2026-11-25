// Harness smoke property for the Vitest `domain` project and fast-check (task 3.9); also the
// fixture that proves the `test:property` filename filter (*.property.test.ts) selects files.
// Not one of the numbered design properties.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { breakpointFor, type Breakpoint } from './breakpoints';

const ORDER: Record<Breakpoint, number> = { sm: 0, md: 1, lg: 2 };

describe('breakpointFor (property)', () => {
  it('returns one of sm, md, lg and never decreases as the width grows', () => {
    const width = fc.double({ min: 0, max: 10_000, noNaN: true });
    fc.assert(
      fc.property(width, width, (a, b) => {
        const lo = breakpointFor(Math.min(a, b));
        const hi = breakpointFor(Math.max(a, b));
        expect(['sm', 'md', 'lg']).toContain(lo);
        expect(['sm', 'md', 'lg']).toContain(hi);
        expect(ORDER[lo]).toBeLessThanOrEqual(ORDER[hi]);
      }),
      { numRuns: 200 },
    );
  });
});
