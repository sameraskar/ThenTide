// src/domain/ai/perspectives.property.test.ts
// Property 40: Different perspectives are limited to readable sources
// Validates: Requirement 13.19

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { filterReadablePerspectives } from './perspectives';
import type { PerspectiveInput } from './types';

describe('Property 40: Different perspectives are limited to readable sources', () => {
  it('Only perspectives whose reference and citations are readable by caller are returned', () => {
    fc.assert(
      fc.property(
        fc.array(fc.uuid(), { minLength: 1, maxLength: 6 }), // readable IDs
        fc.array(
          fc.record<PerspectiveInput>({
            sourceRef: fc.record({
              type: fc.constantFrom<'contribution' | 'event_record' | 'source'>('contribution', 'event_record', 'source'),
              id: fc.uuid(),
            }),
            text: fc.string({ minLength: 1, maxLength: 50 }),
            citationIds: fc.array(fc.uuid(), { minLength: 0, maxLength: 3 }),
          }),
          { minLength: 1, maxLength: 10 }
        ),
        (readableIdList, perspectives) => {
          const readableSet = new Set(readableIdList);
          const filtered = filterReadablePerspectives(perspectives, readableSet);

          for (const p of filtered) {
            // Target item must be readable
            expect(readableSet.has(p.sourceRef.id)).toBe(true);
            // If citations were present, at least one must be readable
            if (p.citationIds.length > 0) {
              const hasReadableCitation = p.citationIds.some((cid) => readableSet.has(cid));
              expect(hasReadableCitation).toBe(true);
            }
          }
        }
      ),
      { numRuns: 50 }
    );
  });
});
