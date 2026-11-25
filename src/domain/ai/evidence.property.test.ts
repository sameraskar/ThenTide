// src/domain/ai/evidence.property.test.ts
// Property 15: Evidence label derivation
// Validates: Requirements 12.5, 12.6, 12.13

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { deriveEvidenceLabel } from './evidence';
import type { ClaimStance, Stance } from './types';

describe('Property 15: Evidence label derivation', () => {
  it('Empty stances always derive UNVERIFIED', () => {
    expect(deriveEvidenceLabel([])).toBe('UNVERIFIED');
  });

  it('Stances outside validSourceIds are ignored', () => {
    const validIds = new Set(['valid-1']);
    const stances: ClaimStance[] = [
      { sourceId: 'invalid-src', stance: 'supports' },
      { sourceId: 'invalid-src-2', stance: 'contradicts' },
    ];
    // With validIds provided, the invalid stances are filtered out -> UNVERIFIED
    expect(deriveEvidenceLabel(stances, validIds)).toBe('UNVERIFIED');
  });

  it('Exhaustive stance derivation matches Requirements 12.5 and 12.6 exactly', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record<ClaimStance>({
            sourceId: fc.constantFrom('s1', 's2', 's3', 's4'),
            stance: fc.constantFrom<Stance>('supports', 'contradicts', 'addresses_without_resolving'),
          }),
          { minLength: 1, maxLength: 10 }
        ),
        (stances) => {
          const label = deriveEvidenceLabel(stances);

          const hasSupports = stances.some((s) => s.stance === 'supports');
          const hasContradicts = stances.some((s) => s.stance === 'contradicts');
          const hasAddresses = stances.some((s) => s.stance === 'addresses_without_resolving');

          if (hasSupports && hasContradicts) {
            expect(label).toBe('DISPUTED_OR_CONTESTED');
          } else if (hasContradicts && !hasSupports) {
            expect(label).toBe('CONTRADICTED_BY_AVAILABLE_SOURCES');
          } else if (hasSupports && !hasContradicts) {
            expect(label).toBe('SUPPORTED_BY_AVAILABLE_SOURCES');
          } else if (hasAddresses && !hasSupports && !hasContradicts) {
            expect(label).toBe('INSUFFICIENT_EVIDENCE');
          } else {
            expect(label).toBe('UNVERIFIED');
          }
        }
      ),
      { numRuns: 50 }
    );
  });
});
