// Property 37: Image rescale bounds
// Validates: Requirements 4.8, design section "Property 37"
//
// For any image dimensions from 1 × 1 to 20,000 × 20,000, computeTargetSize returns
// dimensions whose longest side is at most 2,048 px, never upscales, and preserves
// the aspect ratio within one pixel of rounding.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeTargetSize, MAX_IMAGE_SIDE } from './computeTargetSize';

const PARAMS = { numRuns: 500, seed: 20261120 } as const;

describe('Property 37: Image rescale bounds', () => {
  it('satisfies bounds, no upscaling, and aspect ratio preservation for any 1x1 to 20,000x20,000 dimensions', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20000 }),
        fc.integer({ min: 1, max: 20000 }),
        (width, height) => {
          const result = computeTargetSize(width, height);

          // 1. Longest side is at most 2,048 px
          const longestResult = Math.max(result.width, result.height);
          expect(longestResult).toBeLessThanOrEqual(MAX_IMAGE_SIDE);

          // 2. Never upscales: result dimensions are <= original dimensions
          expect(result.width).toBeLessThanOrEqual(width);
          expect(result.height).toBeLessThanOrEqual(height);

          // 3. Output dimensions are positive integers
          expect(Number.isInteger(result.width)).toBe(true);
          expect(Number.isInteger(result.height)).toBe(true);
          expect(result.width).toBeGreaterThanOrEqual(1);
          expect(result.height).toBeGreaterThanOrEqual(1);

          // 4. Output pixel budget never exceeds 4,194,304 (2048 * 2048)
          expect(result.width * result.height).toBeLessThanOrEqual(4194304);

          // 5. If original longest side was <= 2048, result is exactly unchanged
          if (Math.max(width, height) <= MAX_IMAGE_SIDE) {
            expect(result.width).toBe(width);
            expect(result.height).toBe(height);
          } else {
            // Longest dimension in result must be exactly MAX_IMAGE_SIDE
            expect(longestResult).toBe(MAX_IMAGE_SIDE);

            // 6. Aspect ratio preservation within 1 pixel of rounding
            const scale = MAX_IMAGE_SIDE / Math.max(width, height);
            const idealWidth = width * scale;
            const idealHeight = height * scale;

            expect(Math.abs(result.width - idealWidth)).toBeLessThanOrEqual(1.0);
            expect(Math.abs(result.height - idealHeight)).toBeLessThanOrEqual(1.0);
          }
        }
      ),
      PARAMS
    );
  });
});
